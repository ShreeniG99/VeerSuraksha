import { RestrictionService, ContentMeta, MLResult } from './restriction.service';
import { WhitelistStore, GOV_SEEDS } from '../whitelist/whitelist';

let store: WhitelistStore;
let service: RestrictionService;

beforeEach(() => {
  store = new WhitelistStore();
  store.loadEntries(GOV_SEEDS);
  service = new RestrictionService(store);
});

// ── Test 1 — SOS always passes at FULL crisis ─────────────────────────────────
describe('Test 1 — SOS always passes at FULL crisis', () => {
  test('SOS content with pFake=0.99 and FULL crisis returns ALWAYS_PASS', () => {
    const meta: ContentMeta = { category: 'SOS' };
    const ml: MLResult = { pFake: 0.99, maxClassProb: 0.99, crisisLevel: 'FULL' };
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('ALWAYS_PASS');
    expect(decision.bypassedML).toBe(true);
    expect(decision.risk).toBe(0);
  });
});

// ── Test 2 — Whitelisted source passes ───────────────────────────────────────
describe('Test 2 — Whitelisted source passes', () => {
  test('sourceId=112 (in GOV_SEEDS) returns ALWAYS_PASS regardless of ML result', () => {
    const meta: ContentMeta = { category: 'UNKNOWN', sourceId: '112' };
    const ml: MLResult = { pFake: 0.95, maxClassProb: 0.95, crisisLevel: 'FULL' };
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('ALWAYS_PASS');
    expect(decision.bypassedML).toBe(true);
  });
});

// ── Test 3 — Social escalated at MODERATE crisis ─────────────────────────────
describe('Test 3 — Social blocked at MODERATE crisis', () => {
  test('pFake=0.3 at MODERATE for SOCIAL category escalates LOG to FLAG', () => {
    const meta: ContentMeta = { category: 'SOCIAL' };
    const ml: MLResult = { pFake: 0.3, maxClassProb: 0.8, crisisLevel: 'MODERATE' };
    // raw risk = 0.3 * 1.0 = 0.30 → LOG, then escalated to FLAG by MODERATE+SOCIAL rule
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('FLAG');
    expect(decision.bypassedML).toBe(false);
  });
});

// ── Test 4 — FULL crisis forces SOFT_BLOCK minimum ───────────────────────────
describe('Test 4 — FULL crisis escalation for non-SOS/non-GOV content', () => {
  test('pFake=0.1 at FULL crisis for SOCIAL is SOFT_BLOCK', () => {
    const meta: ContentMeta = { category: 'SOCIAL' };
    const ml: MLResult = { pFake: 0.1, maxClassProb: 0.9, crisisLevel: 'FULL' };
    // raw risk = 0.1 * 1.3 = 0.13 → LOG, but FULL crisis forces min SOFT_BLOCK
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('SOFT_BLOCK');
    expect(decision.bypassedML).toBe(false);
  });
});

// ── Test 5 — UNVERIFIED when confidence < 0.60 ───────────────────────────────
describe('Test 5 — UNVERIFIED when maxClassProb < 0.60', () => {
  test('maxClassProb=0.55 returns UNVERIFIED with pFake as risk', () => {
    const meta: ContentMeta = { category: 'SOCIAL' };
    const ml: MLResult = { pFake: 0.7, maxClassProb: 0.55, crisisLevel: 'SOFT' };
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('UNVERIFIED');
    expect(decision.risk).toBe(0.7);
    expect(decision.bypassedML).toBe(false);
  });
});

// ── Test 6 — Risk formula boundary: HARD_BLOCK ───────────────────────────────
describe('Test 6 — Risk formula boundary (HARD_BLOCK)', () => {
  test('pFake=0.99 at FULL crisis for NEWS yields HARD_BLOCK', () => {
    const meta: ContentMeta = { category: 'NEWS' };
    const ml: MLResult = { pFake: 0.99, maxClassProb: 0.99, crisisLevel: 'FULL' };
    // risk = clamp(0.99 * 1.3 * 1.0) = clamp(1.287) = 1.0 → HARD_BLOCK
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('HARD_BLOCK');
    expect(decision.risk).toBeCloseTo(1.0);
    expect(decision.bypassedML).toBe(false);
  });
});

// ── Test 7 — No ML result → UNVERIFIED ───────────────────────────────────────
describe('Test 7 — No ML result returns UNVERIFIED', () => {
  test('mlResult=null returns UNVERIFIED with risk=0', () => {
    const meta: ContentMeta = { category: 'SOCIAL' };
    const decision = service.decide(meta, null);
    expect(decision.action).toBe('UNVERIFIED');
    expect(decision.risk).toBe(0);
    expect(decision.bypassedML).toBe(false);
    expect(decision.reason).toBe('ML result not yet available');
  });
});

// ── Additional coverage ───────────────────────────────────────────────────────

describe('GOV_CHANNEL at FULL crisis passes without ML block', () => {
  test('GOV_CHANNEL short-circuits to ALWAYS_PASS before ML (Safety Principle 2)', () => {
    const meta: ContentMeta = { category: 'GOV_CHANNEL' };
    const ml: MLResult = { pFake: 0.99, maxClassProb: 0.99, crisisLevel: 'FULL' };
    // GOV_CHANNEL is short-circuited in Step 2a, same as SOS — ML is never consulted
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('ALWAYS_PASS');
    expect(decision.bypassedML).toBe(true);
  });
});

describe('SOFT crisis — high pFake → SOFT_BLOCK (not HARD_BLOCK)', () => {
  test('pFake=0.9, SOFT crisis: risk=0.72 → SOFT_BLOCK', () => {
    const meta: ContentMeta = { category: 'NEWS' };
    const ml: MLResult = { pFake: 0.9, maxClassProb: 0.95, crisisLevel: 'SOFT' };
    // risk = 0.9 * 0.8 = 0.72 → SOFT_BLOCK (0.72 < 0.85)
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('SOFT_BLOCK');
    expect(decision.risk).toBeCloseTo(0.72);
  });
});

describe('Exact boundary — risk=0.85 → HARD_BLOCK', () => {
  test('pFake at exactly 0.85/1.0 MODERATE gives HARD_BLOCK', () => {
    const meta: ContentMeta = { category: 'NEWS' };
    // 0.85 * 1.0 = 0.85 → HARD_BLOCK (>= 0.85)
    const ml: MLResult = { pFake: 0.85, maxClassProb: 0.9, crisisLevel: 'MODERATE' };
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('HARD_BLOCK');
    expect(decision.risk).toBeCloseTo(0.85);
  });
});

describe('MODERATE crisis — NEWS category not escalated (only SOCIAL is)', () => {
  test('NEWS at MODERATE crisis with low pFake stays LOG', () => {
    const meta: ContentMeta = { category: 'NEWS' };
    const ml: MLResult = { pFake: 0.2, maxClassProb: 0.85, crisisLevel: 'MODERATE' };
    // risk = 0.2 * 1.0 = 0.20 → LOG; NEWS not escalated by MODERATE rule
    const decision = service.decide(meta, ml);
    expect(decision.action).toBe('LOG');
  });
});
