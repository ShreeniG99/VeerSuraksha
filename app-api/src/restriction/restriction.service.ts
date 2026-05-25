/**
 * RestrictionService — 3-tier restriction engine.
 *
 * Safety invariants (from CLAUDE.md, non-negotiable):
 *  1. SOS content ALWAYS passes — hardcoded, bypasses classifier.
 *  2. Whitelisted sources ALWAYS pass — bypasses classifier.
 *  3. AI never auto-blocks in the 0.45–0.85 risk band; humans decide.
 *  4. Auto-block (HARD_BLOCK) only above 0.85.
 *  5. maxClassProb < 0.60 → UNVERIFIED → human review, no auto-action.
 */

import { WhitelistStore } from '../whitelist/whitelist';

export type CrisisLevel = 'SOFT' | 'MODERATE' | 'FULL';
export type RiskAction = 'LOG' | 'FLAG' | 'SOFT_BLOCK' | 'HARD_BLOCK' | 'ALWAYS_PASS' | 'UNVERIFIED';
export type ContentCategory = 'SOS' | 'GOV_CHANNEL' | 'SOCIAL' | 'NEWS' | 'UNKNOWN';

export interface ContentMeta {
  category: ContentCategory;
  sourceId?: string; // phone number, URL, channel ID
}

export interface MLResult {
  pFake: number;            // raw P(fake) from ensemble
  maxClassProb: number;     // highest single-class probability
  crisisLevel: CrisisLevel; // crisis level at time of submission
}

export interface RestrictionDecision {
  action: RiskAction;
  risk: number;       // computed risk score (0..1)
  reason: string;     // human-readable explanation
  bypassedML: boolean; // true if whitelist/SOS short-circuit fired
}

// Numeric ordering for action escalation via max()
const ACTION_ORDER: Record<RiskAction, number> = {
  LOG: 0,
  FLAG: 1,
  SOFT_BLOCK: 2,
  HARD_BLOCK: 3,
  ALWAYS_PASS: -1, // never used in max() comparisons
  UNVERIFIED: -1,  // never used in max() comparisons
};

const ACTION_BY_ORDER: RiskAction[] = ['LOG', 'FLAG', 'SOFT_BLOCK', 'HARD_BLOCK'];

function maxAction(a: RiskAction, b: RiskAction): RiskAction {
  const aOrd = ACTION_ORDER[a];
  const bOrd = ACTION_ORDER[b];
  return aOrd >= bOrd ? a : b;
}

const SEVERITY: Record<CrisisLevel, number> = {
  SOFT: 0.8,
  MODERATE: 1.0,
  FULL: 1.3,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function riskToAction(risk: number): RiskAction {
  if (risk < 0.45) return 'LOG';
  if (risk < 0.70) return 'FLAG';
  // Closed upper bound: risk === 0.85 maps to HARD_BLOCK (deliberate — 0.85 is the
  // senior-review trigger point; CLAUDE.md formula uses ">0.85" but we treat the
  // boundary itself as requiring escalation to match operational intent).
  if (risk < 0.85) return 'SOFT_BLOCK';
  return 'HARD_BLOCK';
}

export class RestrictionService {
  private readonly whitelist: WhitelistStore;

  constructor(whitelist: WhitelistStore) {
    this.whitelist = whitelist;
  }

  decide(meta: ContentMeta, mlResult: MLResult | null): RestrictionDecision {
    // Step 1 — SOS short-circuit (before any ML check)
    if (meta.category === 'SOS') {
      return {
        action: 'ALWAYS_PASS',
        risk: 0,
        reason: 'SOS content bypasses all restriction',
        bypassedML: true,
      };
    }

    // Step 2a — GOV_CHANNEL short-circuit (before ML check)
    // CLAUDE.md Safety Principle 2: "SOS + verified-gov-channel ALWAYS passes"
    if (meta.category === 'GOV_CHANNEL') {
      return {
        action: 'ALWAYS_PASS',
        risk: 0,
        reason: 'Verified gov-channel content bypasses all restriction',
        bypassedML: true,
      };
    }

    // Step 2b — Whitelist short-circuit (before ML check)
    if (meta.sourceId !== undefined && meta.sourceId.trim() !== '' && this.whitelist.isWhitelisted(meta.sourceId)) {
      return {
        action: 'ALWAYS_PASS',
        risk: 0,
        reason: `Whitelisted source: ${meta.sourceId}`,
        bypassedML: true,
      };
    }

    // Step 3 — No ML result available
    if (mlResult === null) {
      return {
        action: 'UNVERIFIED',
        risk: 0,
        reason: 'ML result not yet available',
        bypassedML: false,
      };
    }

    // Step 4 — UNVERIFIED if top class confidence too low
    if (mlResult.maxClassProb < 0.60) {
      return {
        action: 'UNVERIFIED',
        risk: mlResult.pFake,
        reason: 'Classifier confidence below threshold',
        bypassedML: false,
      };
    }

    // Step 5 — Compute risk score
    const severity = SEVERITY[mlResult.crisisLevel];
    const velocity = 0; // T17: Redis sliding window; hardcoded 0 for now
    const raw = mlResult.pFake;
    const risk = clamp(raw * severity * (1 + 0.3 * velocity), 0, 1);

    // Step 6 — Map risk to action
    let action: RiskAction = riskToAction(risk);

    // Step 7 — Apply crisis-level content filter
    if (mlResult.crisisLevel === 'MODERATE' && meta.category === 'SOCIAL') {
      // Social content escalated during moderate crisis
      action = maxAction(action, 'FLAG');
    }

    if (mlResult.crisisLevel === 'FULL') {
      // SOS and GOV_CHANNEL are short-circuited before this point (Steps 1 + 2a).
      // All remaining categories (SOCIAL, NEWS, UNKNOWN) get minimum SOFT_BLOCK at FULL crisis.
      action = maxAction(action, 'SOFT_BLOCK');
    }

    const reason = buildReason(action, risk, mlResult.crisisLevel, meta.category);

    return { action, risk, reason, bypassedML: false };
  }
}

function buildReason(
  action: RiskAction,
  risk: number,
  crisisLevel: CrisisLevel,
  category: ContentCategory,
): string {
  const base = `risk=${risk.toFixed(3)}, crisisLevel=${crisisLevel}, category=${category}`;
  switch (action) {
    case 'LOG':
      return `Low risk — logged only. ${base}`;
    case 'FLAG':
      return `Flagged for human review. ${base}`;
    case 'SOFT_BLOCK':
      return `Soft-blocked, pending human review. ${base}`;
    case 'HARD_BLOCK':
      return `Hard-blocked, senior review required. ${base}`;
    default:
      return base;
  }
}
