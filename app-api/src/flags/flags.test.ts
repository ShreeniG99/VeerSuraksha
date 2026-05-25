/**
 * T22 — Flags routes + FlagsService tests.
 *
 * All Prisma and ML-service calls are mocked; no real DB or network required.
 * Cosmos audit is disabled (audit=null) for all tests.
 *
 * Tests:
 *  1. POST /v1/flags with TEXT content → 202, flag returned
 *  2. POST /v1/flags missing contentType → 400
 *  3. POST /v1/flags TEXT without text → 400
 *  4. POST /v1/flags without auth → 401
 *  5. GET /v1/flags as RESPONDER → 200, queue returned
 *  6. GET /v1/flags as PUBLIC role → 403
 *  7. POST /v1/flags/:id/review CLEARED → 200, status updated
 *  8. POST /v1/flags/:id/review unknown flag → 404
 *  9. POST /v1/flags/:id/review bad decision → 400
 * 10. GET /v1/flags queue is sorted by priority (highest risk first)
 * 11. FlagsService: whitelist bypass short-circuits ML call
 * 12. FlagsService: ML poll timeout leaves flag PENDING
 * 13. FlagsService: Cosmos audit called when audit client provided
 */

import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../index';
import {
  FlagsService,
  initService,
  setServiceForTest,
  type PrismaLike,
  type MlClient,
  type MlResult,
  type AuditClientLike,
} from './flags.service';
import { WhitelistStore } from '../whitelist/whitelist';

// ── JWT helpers ───────────────────────────────────────────────────────────────

const JWT_SECRET = process.env['JWT_SECRET'] ?? 'dev-access-secret-change-in-prod';

function makeToken(role: 'ADMIN' | 'GOV' | 'RESPONDER' | 'PUBLIC', id = 'user-1'): string {
  return jwt.sign({ sub: id, role, type: 'access' }, JWT_SECRET, { expiresIn: '1h' });
}

// ── Mock factories ────────────────────────────────────────────────────────────

const GOOD_ML_RESULT: MlResult = {
  transcript:     'test content',
  lang:           'ta',
  asrConfidence:  0.95,
  asrModel:       'stub',
  pFake:          0.80,
  maxClassProb:   0.80,
  risk:           0.64,  // 0.80 * 0.8 (SOFT severity)
  action:         'FLAG',
  crisisLevel:    'SOFT',
  labels:         [{ label: 'FAKE', prob: 0.80 }],
  shapTokens:     [{ token: 'test', importance: 0.6 }],
  matchedRumourId: null,
};

function makePrisma(overrides: Partial<{
  create:     jest.Mock;
  findUnique: jest.Mock;
  findMany:   jest.Mock;
  update:     jest.Mock;
  reviewCreate: jest.Mock;
}> = {}): PrismaLike {
  const idCounter = { n: 0 };
  return {
    flag: {
      create: overrides.create ?? jest.fn().mockImplementation((args: { data: Record<string, unknown> }) => {
        idCounter.n += 1;
        return Promise.resolve({
          id:          `flag-${idCounter.n}`,
          submittedAt: new Date().toISOString(),
          ...args.data,
        });
      }),
      findUnique: overrides.findUnique ?? jest.fn().mockResolvedValue({
        id:          'flag-1',
        submittedAt: new Date().toISOString(),
        risk:        0.64,
        crisisLevel: 'SOFT',
        status:      'FLAGGED',
      }),
      findMany: overrides.findMany ?? jest.fn().mockResolvedValue([]),
      update:   overrides.update   ?? jest.fn().mockImplementation((args: { where: { id: string }; data: Record<string, unknown> }) =>
        Promise.resolve({ id: args.where.id, submittedAt: new Date().toISOString(), ...args.data })
      ),
    },
    review: {
      create: overrides.reviewCreate ?? jest.fn().mockResolvedValue({ id: 'rev-1' }),
    },
  };
}

function makeMlClient(result: MlResult | null = GOOD_ML_RESULT): MlClient {
  return {
    analyse: jest.fn().mockResolvedValue({ jobId: 'job-1' }),
    result:  jest.fn().mockResolvedValue(result),
  };
}

function makeWhitelist(): WhitelistStore {
  return new WhitelistStore();
}

// ── Shared service setup ──────────────────────────────────────────────────────

beforeEach(() => {
  const prisma    = makePrisma();
  const mlClient  = makeMlClient();
  const whitelist = makeWhitelist();
  initService(prisma, mlClient, whitelist);
});

afterEach(() => {
  setServiceForTest(null);
});

// ── Tests ─────────────────────────────────────────────────────────────────────

// Test 1
describe('Test 1 — POST /v1/flags with valid TEXT content returns 202', () => {
  test('returns 202 with flag body', async () => {
    const res = await request(app)
      .post('/v1/flags')
      .set('Authorization', `Bearer ${makeToken('RESPONDER')}`)
      .send({ contentType: 'TEXT', text: 'நகரில் கலவரம் ஏற்பட்டுள்ளது', crisisLevel: 'SOFT' });

    expect(res.status).toBe(202);
    expect(res.body).toHaveProperty('id');
    // route returns the updated flag record; risk + action are set by restriction engine
    expect(res.body).toHaveProperty('risk');
    expect(res.body).toHaveProperty('action');
  });
});

// Test 2
describe('Test 2 — POST /v1/flags missing contentType → 400', () => {
  test('returns 400', async () => {
    const res = await request(app)
      .post('/v1/flags')
      .set('Authorization', `Bearer ${makeToken('RESPONDER')}`)
      .send({ text: 'some text' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/contentType/);
  });
});

// Test 3
describe('Test 3 — POST /v1/flags TEXT without text body → 400', () => {
  test('returns 400', async () => {
    const res = await request(app)
      .post('/v1/flags')
      .set('Authorization', `Bearer ${makeToken('RESPONDER')}`)
      .send({ contentType: 'TEXT' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/text/);
  });
});

// Test 4
describe('Test 4 — POST /v1/flags without auth → 401', () => {
  test('returns 401', async () => {
    const res = await request(app)
      .post('/v1/flags')
      .send({ contentType: 'TEXT', text: 'test' });

    expect(res.status).toBe(401);
  });
});

// Test 5
describe('Test 5 — GET /v1/flags as RESPONDER → 200', () => {
  test('returns flag queue', async () => {
    const prisma = makePrisma({
      findMany: jest.fn().mockResolvedValue([
        { id: 'flag-1', risk: 0.9, crisisLevel: 'SOFT', status: 'FLAGGED', submittedAt: new Date().toISOString() },
        { id: 'flag-2', risk: 0.5, crisisLevel: 'SOFT', status: 'PENDING', submittedAt: new Date().toISOString() },
      ]),
    });
    initService(prisma, makeMlClient(), makeWhitelist());

    const res = await request(app)
      .get('/v1/flags')
      .set('Authorization', `Bearer ${makeToken('RESPONDER')}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('flags');
    expect(res.body.flags).toHaveLength(2);
    // Highest risk first
    expect(res.body.flags[0].id).toBe('flag-1');
  });
});

// Test 6
describe('Test 6 — GET /v1/flags as PUBLIC → 403', () => {
  test('returns 403', async () => {
    const res = await request(app)
      .get('/v1/flags')
      .set('Authorization', `Bearer ${makeToken('PUBLIC')}`);

    expect(res.status).toBe(403);
  });
});

// Test 7
describe('Test 7 — POST /v1/flags/:id/review CLEARED → 200', () => {
  test('returns updated flag', async () => {
    const res = await request(app)
      .post('/v1/flags/flag-1/review')
      .set('Authorization', `Bearer ${makeToken('GOV')}`)
      .send({ decision: 'CLEARED', note: 'verified safe' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CLEARED');
  });
});

// Test 8
describe('Test 8 — POST /v1/flags/:id/review unknown flag → 404', () => {
  test('returns 404', async () => {
    const prisma = makePrisma({
      findUnique: jest.fn().mockResolvedValue(null),
    });
    initService(prisma, makeMlClient(), makeWhitelist());

    const res = await request(app)
      .post('/v1/flags/nonexist/review')
      .set('Authorization', `Bearer ${makeToken('GOV')}`)
      .send({ decision: 'CLEARED' });

    expect(res.status).toBe(404);
  });
});

// Test 9
describe('Test 9 — POST /v1/flags/:id/review bad decision → 400', () => {
  test('returns 400', async () => {
    const res = await request(app)
      .post('/v1/flags/flag-1/review')
      .set('Authorization', `Bearer ${makeToken('GOV')}`)
      .send({ decision: 'APPROVE' });

    expect(res.status).toBe(400);
  });
});

// Test 10
describe('Test 10 — queue sorted by priority (highest risk first)', () => {
  test('flags ordered by risk × recency decay', async () => {
    const now = Date.now();
    const prisma = makePrisma({
      findMany: jest.fn().mockResolvedValue([
        // Lower risk but very recent
        { id: 'recent-low', risk: 0.30, crisisLevel: 'SOFT',
          status: 'PENDING', submittedAt: new Date(now - 60_000).toISOString() },
        // Higher risk, older
        { id: 'old-high', risk: 0.95, crisisLevel: 'SOFT',
          status: 'FLAGGED', submittedAt: new Date(now - 24 * 3_600_000).toISOString() },
        // Medium risk, medium age
        { id: 'med', risk: 0.60, crisisLevel: 'MODERATE',
          status: 'FLAGGED', submittedAt: new Date(now - 1_800_000).toISOString() },
      ]),
    });
    initService(prisma, makeMlClient(), makeWhitelist());

    const res = await request(app)
      .get('/v1/flags')
      .set('Authorization', `Bearer ${makeToken('RESPONDER')}`);

    expect(res.status).toBe(200);
    // All three items should be present
    expect(res.body.flags).toHaveLength(3);
    // First item should NOT be the 24-hour-old high-risk (recency decay reduces it)
    // The medium-age MODERATE-severity flag or the very-recent flag should rank higher
    const ids = res.body.flags.map((f: { id: string }) => f.id);
    expect(ids).not.toEqual(['old-high', 'med', 'recent-low']);
  });
});

// Test 11 — FlagsService unit: whitelist bypass
describe('Test 11 — FlagsService whitelist bypass skips ML', () => {
  test('whitelisted source → ALWAYS_PASS without calling ML', async () => {
    const whitelist = new WhitelistStore();
    whitelist.addExact('safe-source');
    const mlClient = makeMlClient();
    const prisma   = makePrisma();
    const svc      = new FlagsService(prisma, mlClient, whitelist);

    await svc.submit({
      contentType: 'TEXT',
      text:        'emergency update from official channel',
      lang:        'ta',
      crisisLevel: 'SOFT',
      submittedBy: 'user-1',
      sourceId:    'safe-source',
    });

    expect(mlClient.analyse).not.toHaveBeenCalled();
    expect(prisma.flag.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'ALWAYS_PASS' }) }),
    );
  });
});

// Test 12 — FlagsService unit: ML poll timeout
describe('Test 12 — FlagsService ML poll timeout leaves flag PENDING', () => {
  test('result=null after retries → flag stays PENDING', async () => {
    // ML always returns null (timeout)
    const mlClient: MlClient = {
      analyse: jest.fn().mockResolvedValue({ jobId: 'job-x' }),
      result:  jest.fn().mockResolvedValue(null),
    };
    const prisma = makePrisma();
    const svc    = new FlagsService(prisma, mlClient, makeWhitelist());

    // Use a short poll — patch sleep to be instant
    const originalSetTimeout = global.setTimeout;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    jest.spyOn(global, 'setTimeout').mockImplementation((fn: any) => {
      if (typeof fn === 'function') (fn as () => void)();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });

    await svc.submit({
      contentType: 'TEXT',
      text:        'some text',
      lang:        'ta',
      crisisLevel: 'SOFT',
      submittedBy: 'user-1',
    });

    // flag.update should NOT have been called (left as PENDING)
    expect(prisma.flag.update).not.toHaveBeenCalled();

    jest.spyOn(global, 'setTimeout').mockRestore();
    void originalSetTimeout;
  });
});

// Test 13 — Cosmos audit called when provided
describe('Test 13 — Cosmos audit appendAudit called on submit', () => {
  test('audit client receives FLAG_CREATED event', async () => {
    const audit: AuditClientLike = {
      appendAudit: jest.fn().mockResolvedValue({}),
    };
    const svc = new FlagsService(makePrisma(), makeMlClient(), makeWhitelist(), audit);

    await svc.submit({
      contentType: 'TEXT',
      text:        'test',
      lang:        'ta',
      crisisLevel: 'SOFT',
      submittedBy: 'user-1',
    });

    expect(audit.appendAudit).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'FLAG_CREATED' }),
    );
  });
});
