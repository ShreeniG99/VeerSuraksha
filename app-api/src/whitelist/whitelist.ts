/**
 * WhitelistStore — in-memory lookup for SOS / verified-gov content.
 *
 * Two structures:
 *  - exactSet  : hash set for phone numbers, exact URLs, channel IDs  O(1) lookup
 *  - trieRoot  : trie for wildcard domain patterns (*.gov.in)         O(k) lookup
 *
 * Seeded from Prisma `whitelist` table at startup; all lookups are in-memory.
 */

interface TrieNode {
  children: Map<string, TrieNode>;
  isEnd: boolean;
}

function makeNode(): TrieNode {
  return { children: new Map(), isEnd: false };
}

export class WhitelistStore {
  private readonly exactSet: Set<string>;
  private readonly trieRoot: TrieNode;
  private _wildcardCount: number;

  constructor() {
    this.exactSet = new Set();
    this.trieRoot = makeNode();
    this._wildcardCount = 0;
  }

  /** Add an exact entry. O(1) amortised. */
  addExact(value: string): void {
    this.exactSet.add(value);
  }

  /**
   * Add a wildcard domain pattern like "*.gov.in".
   * The pattern MUST start with "*.".
   * Stores the domain part reversed by labels in the trie.
   *   "*.gov.in" → labels ["in", "gov"] → path in trie, terminal node marked isEnd=true
   */
  addWildcard(pattern: string): void {
    if (!pattern.startsWith('*.')) {
      throw new Error(`Wildcard pattern must start with "*.": got "${pattern}"`);
    }
    const domain = pattern.slice(2); // strip "*."
    const labels = domain.split('.').reverse(); // ["in", "gov"] for "gov.in"

    let node = this.trieRoot;
    for (const label of labels) {
      let child = node.children.get(label);
      if (child === undefined) {
        child = makeNode();
        node.children.set(label, child);
      }
      node = child;
    }

    if (!node.isEnd) {
      node.isEnd = true;
      this._wildcardCount++;
    }
  }

  /**
   * Check whether a value is whitelisted.
   * 1. Exact match — O(1)
   * 2. Domain suffix match via trie — O(k) where k = number of labels
   */
  isWhitelisted(value: string): boolean {
    // 1. Exact lookup
    if (this.exactSet.has(value)) return true;

    // 2. Trie wildcard lookup
    // Extract host from value. Caller must pass lowercase.
    // Handles: "https://health.gov.in/path", "health.gov.in", "health.gov.in:443"
    let host: string;
    if (value.includes('/')) {
      try {
        const url = new URL(value.includes('://') ? value : `https://${value}`);
        host = url.hostname;
      } catch {
        return false;
      }
    } else {
      // Plain hostname (possibly with port)
      host = value.split(':')[0] ?? value;
    }

    const labels = host.split('.').reverse(); // e.g. ["in","gov","health"]

    // Walk trie. If we hit a terminal node before exhausting all labels, it is a wildcard match.
    // We must consume at least one extra label beyond the terminal (i.e., it IS a subdomain).
    let node = this.trieRoot;
    for (let i = 0; i < labels.length; i++) {
      const label = labels[i];
      const child = node.children.get(label);
      if (child === undefined) {
        return false; // no path in trie
      }
      node = child;
      // If this node is terminal, we have consumed i+1 labels of the pattern.
      // A match requires at least one additional label (the subdomain part).
      if (node.isEnd && i + 1 < labels.length) {
        return true;
      }
    }

    return false;
  }

  /**
   * Load entries from a plain array (used by Prisma seed/sync at startup).
   * Each entry: { value: string; type: 'EXACT' | 'WILDCARD' }
   */
  loadEntries(entries: Array<{ value: string; type: 'EXACT' | 'WILDCARD' }>): void {
    for (const entry of entries) {
      if (entry.type === 'EXACT') {
        this.addExact(entry.value);
      } else {
        this.addWildcard(entry.value);
      }
    }
  }

  /** Number of exact entries. */
  get exactCount(): number {
    return this.exactSet.size;
  }

  /** Number of wildcard patterns (de-duplicated). */
  get wildcardCount(): number {
    return this._wildcardCount;
  }
}

/**
 * Bootstrap seeds — SOS numbers and verified-gov domains.
 * Loaded into a singleton WhitelistStore at server startup.
 */
export const GOV_SEEDS: Array<{ value: string; type: 'EXACT' | 'WILDCARD' }> = [
  { value: '*.gov.in', type: 'WILDCARD' },
  { value: '*.nic.in', type: 'WILDCARD' },
  { value: '*.ndma.gov.in', type: 'WILDCARD' },
  { value: '112', type: 'EXACT' }, // national emergency number
  { value: '1091', type: 'EXACT' }, // women helpline
  { value: '1078', type: 'EXACT' }, // flood helpline
];
