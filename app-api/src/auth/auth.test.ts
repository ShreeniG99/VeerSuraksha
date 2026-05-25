/**
 * T5 — Auth service + JWT middleware tests
 * All Prisma calls are mocked — no real DB required.
 */

import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import speakeasy from 'speakeasy';
import express, { Request, Response } from 'express';
import request from 'supertest';

// ── Import service under test (must come after jest.mock declarations) ─────────

import {
  register,
  login,
  verifyMFA,
  refreshTokens,
  enrollTOTP,
  confirmTOTP,
  setPrismaForTest,
  setRedisForTest,
} from './auth.service';
import { authenticateJWT } from './jwt.middleware';
import { requirePermission } from '../rbac/middleware';

// ── Prisma mock ───────────────────────────────────────────────────────────────

// We need fine-grained control over each call, so we wire up the mock manually
// below using setPrismaForTest rather than jest.mock('@prisma/client').
// This avoids module-level mock issues with the Prisma 7 client.

// ── Test helpers ──────────────────────────────────────────────────────────────

const JWT_SECRET = process.env['JWT_SECRET'] ?? 'dev-access-secret-change-in-prod';
const JWT_REFRESH_SECRET =
  process.env['JWT_REFRESH_SECRET'] ?? 'dev-refresh-secret-change-in-prod';

function makeValidPasswordHash(plain: string): string {
  // Use bcrypt synchronously at cost 1 for test speed
  return bcrypt.hashSync(plain, 1);
}

function makePrismaMock(overrides: Partial<{
  findUnique: jest.Mock;
  create: jest.Mock;
  update: jest.Mock;
}> = {}): ReturnType<typeof setPrismaForTest> extends void
  ? Parameters<typeof setPrismaForTest>[0]
  : never {
  const mock = {
    user: {
      findUnique: overrides.findUnique ?? jest.fn(),
      create:     overrides.create     ?? jest.fn(),
      update:     overrides.update     ?? jest.fn(),
    },
  };
  // Widen cast: we only use the user sub-object in service code
  return mock as unknown as Parameters<typeof setPrismaForTest>[0];
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 1 — register with new email → returns user without passwordHash
// ─────────────────────────────────────────────────────────────────────────────

describe('Test 1 — register: new email returns UserPublic', () => {
  test('created user has id, email, role but no passwordHash', async () => {
    const prisma = makePrismaMock({
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({
        id: 'u1',
        email: 'new@test.com',
        role: 'PUBLIC',
      }),
    });
    setPrismaForTest(prisma);

    const { user } = await register('new@test.com', 'Password1!');

    expect(user.id).toBe('u1');
    expect(user.email).toBe('new@test.com');
    expect(user.role).toBe('PUBLIC');
    expect((user as unknown as Record<string, unknown>)['passwordHash']).toBeUndefined();
    expect((user as unknown as Record<string, unknown>)['totpSecret']).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 2 — register with duplicate email → ConflictError
// ─────────────────────────────────────────────────────────────────────────────

describe('Test 2 — register: duplicate email throws ConflictError', () => {
  test('throws ConflictError when email already exists', async () => {
    const prisma = makePrismaMock({
      findUnique: jest.fn().mockResolvedValue({ id: 'u1', email: 'dup@test.com' }),
    });
    setPrismaForTest(prisma);

    await expect(register('dup@test.com', 'Password1!')).rejects.toMatchObject({
      name: 'ConflictError',
      status: 409,
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 3 — login: MFA disabled → access + refresh tokens
// ─────────────────────────────────────────────────────────────────────────────

describe('Test 3 — login: MFA disabled returns token pair', () => {
  test('returns accessToken and refreshToken, mfaRequired=false', async () => {
    const hash = makeValidPasswordHash('correct-pass');
    const prisma = makePrismaMock({
      findUnique: jest.fn().mockResolvedValue({
        id: 'u2',
        email: 'user@test.com',
        passwordHash: hash,
        role: 'PUBLIC',
        totpEnabled: false,
        totpSecret: null,
      }),
    });
    setPrismaForTest(prisma);

    const result = await login('user@test.com', 'correct-pass');

    expect(result.mfaRequired).toBe(false);
    if (!result.mfaRequired) {
      expect(typeof result.accessToken).toBe('string');
      expect(typeof result.refreshToken).toBe('string');

      const decoded = jwt.verify(result.accessToken, JWT_SECRET) as Record<string, unknown>;
      expect(decoded['type']).toBe('access');
      expect(decoded['sub']).toBe('u2');
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 4 — login: MFA enabled → mfaRequired=true + sessionToken
// ─────────────────────────────────────────────────────────────────────────────

describe('Test 4 — login: MFA enabled returns sessionToken', () => {
  test('returns mfaRequired=true and sessionToken', async () => {
    const hash = makeValidPasswordHash('correct-pass');
    const prisma = makePrismaMock({
      findUnique: jest.fn().mockResolvedValue({
        id: 'u3',
        email: 'mfa@test.com',
        passwordHash: hash,
        role: 'RESPONDER',
        totpEnabled: true,
        totpSecret: 'somesecret',
      }),
    });
    setPrismaForTest(prisma);

    const result = await login('mfa@test.com', 'correct-pass');

    expect(result.mfaRequired).toBe(true);
    if (result.mfaRequired) {
      expect(typeof result.sessionToken).toBe('string');

      const decoded = jwt.verify(result.sessionToken, JWT_SECRET) as Record<string, unknown>;
      expect(decoded['type']).toBe('mfa_session');
      expect(decoded['sub']).toBe('u3');
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 5 — login: wrong password → UnauthorizedError
// ─────────────────────────────────────────────────────────────────────────────

describe('Test 5 — login: wrong password throws UnauthorizedError', () => {
  test('throws UnauthorizedError for wrong password', async () => {
    const hash = makeValidPasswordHash('correct-pass');
    const prisma = makePrismaMock({
      findUnique: jest.fn().mockResolvedValue({
        id: 'u4',
        email: 'user@test.com',
        passwordHash: hash,
        role: 'PUBLIC',
        totpEnabled: false,
        totpSecret: null,
      }),
    });
    setPrismaForTest(prisma);

    await expect(login('user@test.com', 'WRONG-pass')).rejects.toMatchObject({
      name: 'UnauthorizedError',
      status: 401,
    });
  });

  test('throws UnauthorizedError when user not found', async () => {
    const prisma = makePrismaMock({
      findUnique: jest.fn().mockResolvedValue(null),
    });
    setPrismaForTest(prisma);

    await expect(login('nobody@test.com', 'pass')).rejects.toMatchObject({
      name: 'UnauthorizedError',
      status: 401,
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 6 — verifyMFA: valid session + correct TOTP → access+refresh
// ─────────────────────────────────────────────────────────────────────────────

describe('Test 6 — verifyMFA: valid session + correct TOTP returns tokens', () => {
  test('returns accessToken and refreshToken', async () => {
    // Generate a real TOTP secret so we can produce a valid code
    const secret = speakeasy.generateSecret({ length: 20 });
    const validCode = speakeasy.totp({ secret: secret.base32, encoding: 'base32' });

    // Issue a real mfa_session token
    const sessionToken = jwt.sign(
      { sub: 'u5', type: 'mfa_session' },
      JWT_SECRET,
      { expiresIn: '5m' },
    );

    const prisma = makePrismaMock({
      findUnique: jest.fn().mockResolvedValue({
        id: 'u5',
        email: 'mfa@test.com',
        role: 'GOV',
        totpSecret: secret.base32,
        totpEnabled: true,
      }),
    });
    setPrismaForTest(prisma);

    // Mock Redis: step not yet used (get → null), set succeeds
    const redisMock = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
    };
    setRedisForTest(redisMock as unknown as import('ioredis').default);

    const result = await verifyMFA(sessionToken, validCode);

    expect(typeof result.accessToken).toBe('string');
    expect(typeof result.refreshToken).toBe('string');

    const decoded = jwt.verify(result.accessToken, JWT_SECRET) as Record<string, unknown>;
    expect(decoded['type']).toBe('access');
    expect(decoded['sub']).toBe('u5');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 7 — refreshTokens: valid refresh token → new access+refresh pair
// ─────────────────────────────────────────────────────────────────────────────

describe('Test 7 — refreshTokens: valid refresh token returns new pair', () => {
  test('returns new accessToken and refreshToken', async () => {
    const oldRefresh = jwt.sign(
      { sub: 'u6', type: 'refresh' },
      JWT_REFRESH_SECRET,
      { expiresIn: '7d' },
    );

    const prisma = makePrismaMock({
      findUnique: jest.fn().mockResolvedValue({
        id: 'u6',
        email: 'refresh@test.com',
        role: 'ADMIN',
        totpEnabled: false,
      }),
    });
    setPrismaForTest(prisma);

    const result = await refreshTokens(oldRefresh);

    expect(typeof result.accessToken).toBe('string');
    expect(typeof result.refreshToken).toBe('string');
    expect(result.refreshToken).not.toBe(oldRefresh);

    const decoded = jwt.verify(result.accessToken, JWT_SECRET) as Record<string, unknown>;
    expect(decoded['type']).toBe('access');
    expect(decoded['role']).toBe('ADMIN');
  });

  test('throws UnauthorizedError for invalid refresh token', async () => {
    const prisma = makePrismaMock();
    setPrismaForTest(prisma);

    await expect(refreshTokens('not-a-real-token')).rejects.toMatchObject({
      name: 'UnauthorizedError',
      status: 401,
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 8 — Protected route gate: authenticateJWT + requirePermission('crisis:set')
// ─────────────────────────────────────────────────────────────────────────────

describe('Test 8 — Protected route: authenticateJWT + requirePermission gate', () => {
  const testApp = express();
  testApp.use(express.json());
  testApp.get(
    '/protected',
    authenticateJWT,
    requirePermission('crisis:set'),
    (_req: Request, res: Response) => res.status(200).json({ ok: true }),
  );

  test('no token → 401', async () => {
    const res = await request(testApp).get('/protected');
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ status: 401, title: 'Unauthorized' });
  });

  test('PUBLIC user token → 403', async () => {
    const token = jwt.sign(
      { sub: 'u-public', role: 'PUBLIC', type: 'access' },
      JWT_SECRET,
      { expiresIn: '15m' },
    );
    const res = await request(testApp)
      .get('/protected')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ status: 403, title: 'Forbidden' });
  });

  test('GOV user token → 200', async () => {
    const token = jwt.sign(
      { sub: 'u-gov', role: 'GOV', type: 'access' },
      JWT_SECRET,
      { expiresIn: '15m' },
    );
    const res = await request(testApp)
      .get('/protected')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true });
  });
});
