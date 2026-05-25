/**
 * T22 — Crisis routes + CrisisService tests.
 *
 * Tests:
 *  1. GET /v1/crisis/:region with no DB record → default SOFT
 *  2. GET /v1/crisis/:region with existing record → 200, level returned
 *  3. GET /v1/crisis/:region without auth → 401
 *  4. PUT /v1/crisis/:region as GOV → 200, level set
 *  5. PUT /v1/crisis/:region as RESPONDER → 403
 *  6. PUT /v1/crisis/:region invalid level → 400
 *  7. CrisisService.getLevel returns null when not set
 *  8. CrisisService.setLevel upserts correctly
 */

import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../index';
import {
  CrisisService,
  initService,
  setServiceForTest,
  type PrismaLike,
} from './crisis.service';

const JWT_SECRET = process.env['JWT_SECRET'] ?? 'dev-access-secret-change-in-prod';

function makeToken(role: 'ADMIN' | 'GOV' | 'RESPONDER' | 'PUBLIC', id = 'user-1'): string {
  return jwt.sign({ sub: id, role, type: 'access' }, JWT_SECRET, { expiresIn: '1h' });
}

const SAMPLE_STATE = {
  id:        'cs-1',
  region:    'CHENNAI',
  level:     'MODERATE' as const,
  setBy:     'user-1',
  setAt:     new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function makePrisma(overrides: Partial<{
  findUnique: jest.Mock;
  upsert:     jest.Mock;
}> = {}): PrismaLike {
  return {
    crisisState: {
      findUnique: overrides.findUnique ?? jest.fn().mockResolvedValue(SAMPLE_STATE),
      upsert:     overrides.upsert     ?? jest.fn().mockResolvedValue(SAMPLE_STATE),
    },
  };
}

beforeEach(() => {
  initService(makePrisma());
});

afterEach(() => {
  setServiceForTest(null);
});

// Test 1
describe('Test 1 — GET /v1/crisis/:region with no record → default SOFT', () => {
  test('returns SOFT when no state record exists', async () => {
    initService(makePrisma({ findUnique: jest.fn().mockResolvedValue(null) }));

    const res = await request(app)
      .get('/v1/crisis/CHENNAI')
      .set('Authorization', `Bearer ${makeToken('RESPONDER')}`);

    expect(res.status).toBe(200);
    expect(res.body.level).toBe('SOFT');
    expect(res.body.region).toBe('CHENNAI');
  });
});

// Test 2
describe('Test 2 — GET /v1/crisis/:region with existing record → 200', () => {
  test('returns persisted level', async () => {
    const res = await request(app)
      .get('/v1/crisis/CHENNAI')
      .set('Authorization', `Bearer ${makeToken('RESPONDER')}`);

    expect(res.status).toBe(200);
    expect(res.body.level).toBe('MODERATE');
    expect(res.body.region).toBe('CHENNAI');
  });
});

// Test 3
describe('Test 3 — GET /v1/crisis/:region without auth → 401', () => {
  test('returns 401', async () => {
    const res = await request(app).get('/v1/crisis/CHENNAI');
    expect(res.status).toBe(401);
  });
});

// Test 4
describe('Test 4 — PUT /v1/crisis/:region as GOV → 200', () => {
  test('upserts and returns new state', async () => {
    const upsert = jest.fn().mockResolvedValue({ ...SAMPLE_STATE, level: 'FULL' });
    initService(makePrisma({ upsert }));

    const res = await request(app)
      .put('/v1/crisis/CHENNAI')
      .set('Authorization', `Bearer ${makeToken('GOV')}`)
      .send({ level: 'FULL' });

    expect(res.status).toBe(200);
    expect(res.body.level).toBe('FULL');
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where:  { region: 'CHENNAI' },
        update: expect.objectContaining({ level: 'FULL', setBy: 'user-1' }),
      }),
    );
  });
});

// Test 5
describe('Test 5 — PUT /v1/crisis/:region as RESPONDER → 403', () => {
  test('returns 403', async () => {
    const res = await request(app)
      .put('/v1/crisis/CHENNAI')
      .set('Authorization', `Bearer ${makeToken('RESPONDER')}`)
      .send({ level: 'FULL' });

    expect(res.status).toBe(403);
  });
});

// Test 6
describe('Test 6 — PUT /v1/crisis/:region invalid level → 400', () => {
  test('returns 400', async () => {
    const res = await request(app)
      .put('/v1/crisis/CHENNAI')
      .set('Authorization', `Bearer ${makeToken('GOV')}`)
      .send({ level: 'EMERGENCY' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/level/);
  });
});

// Test 7
describe('Test 7 — CrisisService.getLevel returns null when not set', () => {
  test('getLevel returns null for unknown region', async () => {
    const prisma = makePrisma({ findUnique: jest.fn().mockResolvedValue(null) });
    const svc    = new CrisisService(prisma);
    const result = await svc.getLevel('UNKNOWN_REGION');
    expect(result).toBeNull();
  });
});

// Test 8
describe('Test 8 — CrisisService.setLevel upserts correctly', () => {
  test('upsert called with correct args', async () => {
    const upsert = jest.fn().mockResolvedValue({ ...SAMPLE_STATE, level: 'FULL' });
    const prisma = makePrisma({ upsert });
    const svc    = new CrisisService(prisma);

    await svc.setLevel('CHENNAI', 'FULL', 'admin-1');

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where:  { region: 'CHENNAI' },
        update: expect.objectContaining({ level: 'FULL', setBy: 'admin-1' }),
        create: expect.objectContaining({ region: 'CHENNAI', level: 'FULL', setBy: 'admin-1' }),
      }),
    );
  });
});
