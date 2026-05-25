import { WhitelistStore, GOV_SEEDS } from './whitelist';

// Fresh store for each test
let store: WhitelistStore;

beforeEach(() => {
  store = new WhitelistStore();
});

// ── Test 1 — Exact hit ────────────────────────────────────────────────────────
describe('Test 1 — Exact hit', () => {
  test('phone number added as exact entry is whitelisted', () => {
    store.addExact('+91-9876543210');
    expect(store.isWhitelisted('+91-9876543210')).toBe(true);
  });
});

// ── Test 2 — Exact miss ───────────────────────────────────────────────────────
describe('Test 2 — Exact miss', () => {
  test('unknown value not in store returns false', () => {
    store.addExact('+91-9876543210');
    expect(store.isWhitelisted('unknown')).toBe(false);
  });
});

// ── Test 3 — Wildcard subdomain match ────────────────────────────────────────
describe('Test 3 — Wildcard *.gov.in subdomain match', () => {
  test('health.gov.in matches *.gov.in', () => {
    store.addWildcard('*.gov.in');
    expect(store.isWhitelisted('health.gov.in')).toBe(true);
  });
});

// ── Test 4 — Wildcard miss ───────────────────────────────────────────────────
describe('Test 4 — Wildcard miss', () => {
  test('notgov.in does NOT match *.gov.in', () => {
    store.addWildcard('*.gov.in');
    expect(store.isWhitelisted('notgov.in')).toBe(false);
  });
});

// ── Test 5 — Deep subdomain match ────────────────────────────────────────────
describe('Test 5 — Deep subdomain match', () => {
  test('district.health.gov.in matches *.gov.in', () => {
    store.addWildcard('*.gov.in');
    expect(store.isWhitelisted('district.health.gov.in')).toBe(true);
  });
});

// ── Test 6 — loadEntries with GOV_SEEDS ──────────────────────────────────────
describe('Test 6 — loadEntries with GOV_SEEDS', () => {
  beforeEach(() => {
    store.loadEntries(GOV_SEEDS);
  });

  test('exactCount is 3 after loading GOV_SEEDS', () => {
    expect(store.exactCount).toBe(3);
  });

  test('wildcardCount is 3 after loading GOV_SEEDS', () => {
    expect(store.wildcardCount).toBe(3);
  });

  test('emergency number 112 is whitelisted', () => {
    expect(store.isWhitelisted('112')).toBe(true);
  });

  test('pib.gov.in is whitelisted via *.gov.in wildcard', () => {
    expect(store.isWhitelisted('pib.gov.in')).toBe(true);
  });
});

// ── Test 7 — No false cross-match (apex domain not matched) ──────────────────
describe('Test 7 — Apex domain not matched by wildcard', () => {
  test('gov.in itself does NOT match *.gov.in', () => {
    store.addWildcard('*.gov.in');
    expect(store.isWhitelisted('gov.in')).toBe(false);
  });
});
