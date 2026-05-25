/**
 * CrisisService — read and set the crisis level for a region.
 *
 * Backed by the CrisisState table (Prisma).
 * In production, changing the crisis level also propagates to the restriction
 * engine (loaded per-request from the DB); the ML service reads crisisLevel
 * from each submission request, so no cache invalidation is needed there.
 */

export type CrisisLevel = 'SOFT' | 'MODERATE' | 'FULL';

export interface CrisisStateRecord {
  id:       string;
  region:   string;
  level:    CrisisLevel;
  setBy:    string;
  setAt:    Date | string;
  updatedAt: Date | string;
}

export interface PrismaLike {
  crisisState: {
    findUnique: (args: unknown) => Promise<CrisisStateRecord | null>;
    upsert:     (args: unknown) => Promise<CrisisStateRecord>;
  };
}

export class CrisisService {
  private prisma: PrismaLike;

  constructor(prisma: PrismaLike) {
    this.prisma = prisma;
  }

  async getLevel(region: string): Promise<CrisisStateRecord | null> {
    return this.prisma.crisisState.findUnique({
      where: { region },
    });
  }

  async setLevel(
    region:  string,
    level:   CrisisLevel,
    setBy:   string,
  ): Promise<CrisisStateRecord> {
    return this.prisma.crisisState.upsert({
      where:  { region },
      update: { level, setBy },
      create: { region, level, setBy },
    });
  }
}

// ── Test injection ────────────────────────────────────────────────────────────

let _service: CrisisService | null = null;

export function setServiceForTest(s: CrisisService | null): void {
  _service = s;
}

export function getService(): CrisisService {
  if (_service) return _service;
  throw new Error('CrisisService not initialised — call initService() at startup');
}

export function initService(prisma: PrismaLike): CrisisService {
  _service = new CrisisService(prisma);
  return _service;
}
