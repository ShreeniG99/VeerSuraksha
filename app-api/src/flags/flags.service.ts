/**
 * FlagsService — content submission, ML integration, review queue.
 *
 * Pipeline per CLAUDE.md:
 *   submit → whitelist check → create Flag(PENDING) → call ML service
 *     → poll result → RestrictionService.decide() → update Flag
 *     → broadcast FLAG_CREATED → write Cosmos audit
 *
 * Review:
 *   POST /v1/flags/:id/review → Review record → update Flag.status
 *     → broadcast FLAG_REVIEWED → Cosmos audit
 *
 * Priority formula (review queue sort, CLAUDE.md DSA table):
 *   priority = risk × severity(crisisLevel) × exp(−age_hours / 2)
 *   Velocity is factored into risk upstream by the ML pipeline; not re-applied here.
 */

import { createHash } from 'crypto';
import { RestrictionService, CrisisLevel, RiskAction } from '../restriction/restriction.service';
import { WhitelistStore } from '../whitelist/whitelist';
import { broadcast } from '../ws/broadcast';

// ── Injectable deps ─────────────────────────────────────────────────────────

export interface AuditClientLike {
  appendAudit: (entry: {
    eventType: string;
    actorId:   string;
    targetId:  string;
    payload:   Record<string, unknown>;
  }) => Promise<unknown>;
}

export interface PrismaLike {
  flag: {
    create:     (args: unknown) => Promise<unknown>;
    findUnique: (args: unknown) => Promise<unknown>;
    findMany:   (args: unknown) => Promise<unknown>;
    update:     (args: unknown) => Promise<unknown>;
  };
  review: {
    create: (args: unknown) => Promise<unknown>;
  };
  crisisState?: {
    findUnique: (args: unknown) => Promise<unknown>;
  };
}

export interface MlClient {
  analyse: (body: AnalyseRequest) => Promise<{ jobId: string }>;
  result:  (jobId: string) => Promise<MlResult | null>;
}

export interface AnalyseRequest {
  contentType: 'AUDIO' | 'TEXT';
  lang:        string;
  text?:       string;
  audioRef?:   string;
  crisisLevel: CrisisLevel;
}

export interface MlResult {
  transcript:     string;
  lang:           string;
  asrConfidence:  number;
  asrModel:       string;
  pFake:          number;
  maxClassProb:   number;
  risk:           number;
  action:         RiskAction;
  crisisLevel:    string;
  labels:         Array<{ label: string; prob: number }>;
  shapTokens:     Array<{ token: string; importance: number }>;
  matchedRumourId: string | null;
}

// ── Priority helpers ─────────────────────────────────────────────────────────

const SEVERITY: Record<CrisisLevel, number> = {
  SOFT: 0.8,
  MODERATE: 1.0,
  FULL: 1.3,
};

function computePriority(
  risk: number,
  crisisLevel: CrisisLevel,
  submittedAt: Date,
): number {
  const ageMs    = Date.now() - submittedAt.getTime();
  const ageHours = ageMs / (1000 * 60 * 60);
  const severity = SEVERITY[crisisLevel] ?? 1.0;
  return risk * severity * Math.exp(-ageHours / 2);
}

// ── Service class ────────────────────────────────────────────────────────────

export class FlagsService {
  private prisma:      PrismaLike;
  private mlClient:    MlClient;
  private restriction: RestrictionService;
  private audit:       AuditClientLike | null;

  constructor(
    prisma:    PrismaLike,
    mlClient:  MlClient,
    whitelist: WhitelistStore,
    audit:     AuditClientLike | null = null,
  ) {
    this.prisma      = prisma;
    this.mlClient    = mlClient;
    this.restriction = new RestrictionService(whitelist);
    this.audit       = audit;
  }

  /**
   * Submit content for analysis.
   * Returns the created flag record.
   */
  async submit(req: {
    contentType: 'AUDIO' | 'TEXT';
    lang:        string;
    text?:       string;
    audioRef?:   string;
    crisisLevel: CrisisLevel;
    submittedBy: string;     // user ID
    sourceId?:   string;     // phone / URL for whitelist check
  }): Promise<Record<string, unknown>> {
    const { contentType, lang, text, audioRef, crisisLevel, submittedBy, sourceId } = req;

    // Derive a stable content hash for dedup
    const rawContent = text ?? audioRef ?? 'unknown';
    const contentHash = createHash('sha256').update(rawContent).digest('hex');

    // ── Whitelist bypass ─────────────────────────────────────────────────────
    const meta = {
      category: 'UNKNOWN' as const,
      sourceId,
    };
    const bypassDecision = this.restriction.decide(meta, null);
    if (bypassDecision.action === 'ALWAYS_PASS') {
      const flag = await this.prisma.flag.create({
        data: {
          contentHash,
          contentType,
          lang,
          rawText:    text ?? null,
          status:     'PENDING',
          risk:       0,
          action:     'ALWAYS_PASS',
          crisisLevel,
          explanation: { reason: bypassDecision.reason },
          submittedBy,
        },
      }) as Record<string, unknown>;

      broadcast('FLAG_CREATED', toFlagItem(flag, null));
      return flag;
    }

    // ── Call ML service ──────────────────────────────────────────────────────
    const { jobId } = await this.mlClient.analyse({
      contentType,
      lang,
      text,
      audioRef,
      crisisLevel,
    });

    // Create flag immediately with PENDING status
    const flag = await this.prisma.flag.create({
      data: {
        contentHash,
        contentType,
        lang,
        rawText:    text ?? null,
        status:     'PENDING',
        jobId,
        crisisLevel,
        submittedBy,
      },
    }) as Record<string, unknown>;

    // ── Poll for ML result (up to 10 attempts, 500 ms apart) ─────────────────
    // In production this would be a background job; here we do inline for MVP.
    let mlResult: MlResult | null = null;
    for (let i = 0; i < 10; i++) {
      mlResult = await this.mlClient.result(jobId);
      if (mlResult) break;
      await sleep(500);
    }

    if (!mlResult) {
      // ML timed out — leave flag as PENDING and broadcast as-is
      broadcast('FLAG_CREATED', toFlagItem(flag, null));
      return flag;
    }

    // ── Apply restriction engine ──────────────────────────────────────────────
    const decision = this.restriction.decide(meta, {
      pFake:        mlResult.pFake,
      maxClassProb: mlResult.maxClassProb,
      crisisLevel,
    });

    const newStatus = actionToStatus(decision.action);

    const updated = await this.prisma.flag.update({
      where: { id: flag['id'] as string },
      data:  {
        status:      newStatus,
        risk:        decision.risk,
        action:      decision.action,
        explanation: {
          transcript: mlResult.transcript,
          shapTokens: mlResult.shapTokens,
          matchedRumourId: mlResult.matchedRumourId,
          reason:     decision.reason,
          labels:     mlResult.labels,
          asrModel:   mlResult.asrModel,
          asrConfidence: mlResult.asrConfidence,
        },
      },
    }) as Record<string, unknown>;

    const item = toFlagItem(updated, mlResult);
    broadcast('FLAG_CREATED', item);

    // Cosmos audit (non-fatal — write fails do not block the response)
    if (this.audit) {
      await this.audit.appendAudit({
        eventType: 'FLAG_CREATED',
        actorId:   submittedBy,
        targetId:  updated['id'] as string,
        payload:   { action: decision.action, risk: decision.risk },
      }).catch(() => { /* non-fatal */ });
    }

    return updated;
  }

  /**
   * Return all open flags sorted by priority (highest first).
   * Status filter: PENDING | FLAGGED | SOFT_BLOCKED
   */
  async getQueue(): Promise<Record<string, unknown>[]> {
    const flags = await this.prisma.flag.findMany({
      where: {
        status: { in: ['PENDING', 'FLAGGED', 'SOFT_BLOCKED'] },
      },
      orderBy: { risk: 'desc' },
    }) as Array<Record<string, unknown>>;

    // Apply recency decay client-side (Prisma doesn't support exp() in orderBy)
    return flags
      .map((f) => ({
        ...f,
        _priority: computePriority(
          (f['risk'] as number) ?? 0,
          (f['crisisLevel'] as CrisisLevel) ?? 'SOFT',
          new Date(f['submittedAt'] as string),
        ),
      }))
      .sort((a, b) => b._priority - a._priority)
      .map(({ _priority: _p, ...rest }) => rest);
  }

  /**
   * Record an operator review decision and update flag status.
   */
  async review(req: {
    flagId:     string;
    reviewerId: string;
    decision:   'CONFIRMED_BLOCK' | 'CLEARED' | 'ESCALATED';
    note?:      string;
  }): Promise<Record<string, unknown>> {
    const { flagId, reviewerId, decision, note } = req;

    const flag = await this.prisma.flag.findUnique({
      where: { id: flagId },
    }) as Record<string, unknown> | null;

    if (!flag) throw new NotFoundError(`Flag ${flagId} not found`);

    // Create review record
    await this.prisma.review.create({
      data: { flagId, reviewerId, decision, note },
    });

    // Update flag status
    const newStatus = reviewDecisionToStatus(decision);
    const updated = await this.prisma.flag.update({
      where: { id: flagId },
      data:  { status: newStatus },
    }) as Record<string, unknown>;

    const item = toFlagItem(updated, null);
    item['reviewedBy'] = reviewerId;
    broadcast('FLAG_REVIEWED', item);

    // Cosmos audit (non-fatal)
    if (this.audit) {
      await this.audit.appendAudit({
        eventType: 'FLAG_REVIEWED',
        actorId:   reviewerId,
        targetId:  flagId,
        payload:   { decision, note },
      }).catch(() => { /* non-fatal */ });
    }

    return updated;
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

export class NotFoundError extends Error {}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function actionToStatus(action: RiskAction): string {
  switch (action) {
    case 'LOG':         return 'PENDING';
    case 'FLAG':        return 'FLAGGED';
    case 'SOFT_BLOCK':  return 'SOFT_BLOCKED';
    case 'HARD_BLOCK':  return 'HARD_BLOCKED';
    case 'ALWAYS_PASS': return 'PENDING';
    case 'UNVERIFIED':  return 'FLAGGED';
    default:            return 'PENDING';
  }
}

function reviewDecisionToStatus(decision: string): string {
  switch (decision) {
    case 'CONFIRMED_BLOCK': return 'HARD_BLOCKED';
    case 'CLEARED':         return 'CLEARED';
    case 'ESCALATED':       return 'SOFT_BLOCKED';
    default:                return 'PENDING';
  }
}

function toFlagItem(flag: Record<string, unknown>, ml: MlResult | null): Record<string, unknown> {
  const explanation = (flag['explanation'] as Record<string, unknown> | null) ?? {};
  return {
    jobId:           flag['jobId']      ?? flag['id'],
    flagId:          flag['id'],
    transcript:      (ml?.transcript)  ?? (explanation['transcript'] as string) ?? '',
    lang:            flag['lang']       ?? 'ta',
    risk:            flag['risk']       ?? 0,
    pFake:           ml?.pFake          ?? 0,
    maxClassProb:    ml?.maxClassProb   ?? 0,
    action:          flag['action']     ?? 'UNVERIFIED',
    crisisLevel:     flag['crisisLevel'] ?? 'SOFT',
    velocity:        0,
    asr_confidence:  ml?.asrConfidence  ?? (explanation['asrConfidence'] as number) ?? 0,
    asr_model:       ml?.asrModel       ?? (explanation['asrModel'] as string) ?? 'stub',
    labels:          ml?.labels         ?? (explanation['labels'] as unknown[]) ?? [],
    shapTokens:      ml?.shapTokens     ?? (explanation['shapTokens'] as unknown[]) ?? [],
    matchedRumourId: ml?.matchedRumourId ?? (explanation['matchedRumourId'] as string | null) ?? null,
    timestamp:       (flag['submittedAt'] as string | Date)?.toString() ?? new Date().toISOString(),
  };
}

// ── Test injection ────────────────────────────────────────────────────────────

let _service: FlagsService | null = null;

export function setServiceForTest(s: FlagsService | null): void {
  _service = s;
}

export function getService(): FlagsService {
  if (_service) return _service;
  throw new Error('FlagsService not initialised — call initService() at startup');
}

export function initService(
  prisma:    PrismaLike,
  mlClient:  MlClient,
  whitelist: WhitelistStore,
  audit:     AuditClientLike | null = null,
): FlagsService {
  _service = new FlagsService(prisma, mlClient, whitelist, audit);
  return _service;
}
