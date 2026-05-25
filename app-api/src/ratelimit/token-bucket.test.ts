import type { Redis } from 'ioredis';
import type { Request, Response, NextFunction } from 'express';
import {
  checkBucket,
  rateLimiter,
  ROLE_LIMITS,
  DEFAULT_LIMIT,
  TOKEN_BUCKET_LUA,
  BucketConfig,
} from './token-bucket';

// ── Mock Redis ────────────────────────────────────────────────────────────────
//
// Simulates Redis GET/SET and executes the Lua script locally using the
// same algorithm so tests run without a real Redis process.

type MockStore = Map<string, string>;

/** Execute the token-bucket Lua script against an in-memory store. */
function runLua(
  store: MockStore,
  keys: [string, string],
  argv: [string, string, string],
): [number, number] {
  const [keyTokens, keyTs] = keys;
  const now = Number(argv[0]);
  const capacity = Number(argv[1]);
  const windowMs = Number(argv[2]);

  const last = Number(store.get(keyTs) ?? now);
  const stored = Number(store.get(keyTokens) ?? capacity);

  const elapsed = now - last;
  const refillRate = capacity / windowMs;
  const tokens = Math.min(capacity, stored + elapsed * refillRate);

  if (tokens >= 1) {
    store.set(keyTokens, String(tokens - 1));
    store.set(keyTs, String(now));
    return [1, Math.floor(tokens - 1)];
  }
  return [0, 0];
}

/** Build a mock Redis client backed by an in-memory Map. */
function makeMockRedis(): { redis: Redis; store: MockStore } {
  const store: MockStore = new Map();

  const redis = {
    eval: jest.fn(
      (
        _script: string,
        _numKeys: number,
        keyTokens: string,
        keyTs: string,
        now: string,
        capacity: string,
        windowMs: string,
      ) => {
        return Promise.resolve(
          runLua(store, [keyTokens, keyTs], [now, capacity, windowMs]),
        );
      },
    ),
  } as unknown as Redis;

  return { redis, store };
}

// ── Test 1 — First request always allowed (bucket starts full) ────────────────
describe('Test 1 — First request allowed (bucket starts full)', () => {
  test('brand-new key is allowed on first call', async () => {
    const { redis } = makeMockRedis();
    const config: BucketConfig = { capacity: 10, windowMs: 60_000 };
    const result = await checkBucket(redis, 'user1:1.2.3.4', config, 1_000_000);
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(9); // capacity - 1
  });
});

// ── Test 2 — Bucket drains: after capacity requests, next is denied ───────────
describe('Test 2 — Bucket drains to empty', () => {
  test('capacity=5 allows exactly 5 requests then denies the 6th', async () => {
    const { redis } = makeMockRedis();
    const config: BucketConfig = { capacity: 5, windowMs: 60_000 };
    const now = 1_000_000;

    for (let i = 0; i < 5; i++) {
      const result = await checkBucket(redis, 'user2:1.2.3.4', config, now);
      expect(result.allowed).toBe(true);
    }

    // 6th request — bucket should be empty
    const denied = await checkBucket(redis, 'user2:1.2.3.4', config, now);
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
  });
});

// ── Test 3 — Responder capacity > Public capacity ─────────────────────────────
describe('Test 3 — RESPONDER capacity larger than PUBLIC', () => {
  test('RESPONDER capacity is 50, PUBLIC capacity is 10', () => {
    expect(ROLE_LIMITS['RESPONDER'].capacity).toBeGreaterThan(
      ROLE_LIMITS['PUBLIC'].capacity,
    );
    expect(ROLE_LIMITS['RESPONDER'].capacity).toBe(50);
    expect(ROLE_LIMITS['PUBLIC'].capacity).toBe(10);
  });

  test('RESPONDER bucket drains slower: still allowed at request 11', async () => {
    const { redis } = makeMockRedis();
    const now = 1_000_000;
    const responderConfig = ROLE_LIMITS['RESPONDER'];

    // Exhaust PUBLIC's limit (10 reqs) — RESPONDER should still have tokens left
    for (let i = 0; i < 11; i++) {
      const result = await checkBucket(redis, 'resp:1.2.3.4', responderConfig, now);
      expect(result.allowed).toBe(true);
    }
  });
});

// ── Test 4 — Middleware allow path ────────────────────────────────────────────
describe('Test 4 — Middleware allow: sets header and calls next()', () => {
  function makeResMock(): Response {
    return {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Response;
  }

  test('allowed request sets X-RateLimit-Remaining and calls next()', async () => {
    const { redis } = makeMockRedis();
    const middleware = rateLimiter(redis);

    const req = {
      user: { id: 'u1', role: 'PUBLIC' as const },
      ip: '127.0.0.1',
      path: '/api/test',
    } as Request;
    const res = makeResMock();
    const next = jest.fn() as NextFunction;

    await middleware(req, res, next);

    expect(res.setHeader).toHaveBeenCalledWith(
      'X-RateLimit-Remaining',
      expect.any(String),
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });
});

// ── Test 5 — Middleware deny path ─────────────────────────────────────────────
describe('Test 5 — Middleware deny: returns 429 RFC 7807 JSON', () => {
  function makeResMock(): Response {
    return {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Response;
  }

  test('exhausted bucket returns 429 RFC 7807 body', async () => {
    const { redis, store } = makeMockRedis();

    // Pre-seed store so tokens = 0 (bucket empty)
    const userId = 'u2';
    const ip = '10.0.0.1';
    const keyTokens = `ratelimit:${userId}:${ip}:tokens`;
    const keyTs = `ratelimit:${userId}:${ip}:last_refill`;
    store.set(keyTokens, '0');
    store.set(keyTs, String(Date.now()));

    const middleware = rateLimiter(redis);

    const req = {
      user: { id: userId, role: 'PUBLIC' as const },
      ip,
      path: '/api/test',
    } as Request;
    const res = makeResMock();
    const next = jest.fn() as NextFunction;

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 429,
        title: 'Too Many Requests',
        type: expect.stringContaining('rate-limited'),
        detail: expect.any(String),
        instance: '/api/test',
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });
});
