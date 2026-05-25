import type { Redis } from 'ioredis';
import type { RequestHandler } from 'express';

// ── Config ────────────────────────────────────────────────────────────────────

export interface BucketConfig {
  capacity: number;  // max tokens (burst size)
  windowMs: number;  // refill period in ms (time to fill from 0 to capacity)
}

export const ROLE_LIMITS: Record<string, BucketConfig> = {
  PUBLIC:    { capacity: 10,  windowMs: 60_000 },
  RESPONDER: { capacity: 50,  windowMs: 60_000 },
  GOV:       { capacity: 100, windowMs: 60_000 },
  ADMIN:     { capacity: 200, windowMs: 60_000 },
};

export const DEFAULT_LIMIT: BucketConfig = { capacity: 10, windowMs: 60_000 };

// ── Lua script (atomic refill + consume) ─────────────────────────────────────
//
// KEYS[1] = ratelimit:<key>:tokens
// KEYS[2] = ratelimit:<key>:last_refill
// ARGV[1] = now (ms)
// ARGV[2] = capacity
// ARGV[3] = window_ms
//
// Returns: [1, floor(remaining)] on allow, [0, 0] on deny.

export const TOKEN_BUCKET_LUA = `
local key_tokens = KEYS[1]
local key_ts = KEYS[2]
local now = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2])
local window_ms = tonumber(ARGV[3])

local last = tonumber(redis.call('GET', key_ts) or now)
local stored = tonumber(redis.call('GET', key_tokens) or capacity)

local elapsed = now - last
local refill_rate = capacity / window_ms
local tokens = math.min(capacity, stored + elapsed * refill_rate)

if tokens >= 1 then
  redis.call('SET', key_tokens, tokens - 1, 'PX', window_ms * 2)
  redis.call('SET', key_ts, now, 'PX', window_ms * 2)
  return {1, math.floor(tokens - 1)}
else
  return {0, 0}
end
`.trim();

// ── Core bucket check (testable, no Express dependency) ──────────────────────

/**
 * Runs the token bucket algorithm against Redis.
 * Returns { allowed: true, remaining } or { allowed: false, remaining: 0 }.
 */
export async function checkBucket(
  redis: Redis,
  key: string,
  config: BucketConfig,
  now: number = Date.now(),
): Promise<{ allowed: boolean; remaining: number }> {
  const keyTokens = `ratelimit:${key}:tokens`;
  const keyTs = `ratelimit:${key}:last_refill`;

  const result = await redis.eval(
    TOKEN_BUCKET_LUA,
    2,
    keyTokens,
    keyTs,
    String(now),
    String(config.capacity),
    String(config.windowMs),
  ) as [number, number];

  const allowed = result[0] === 1;
  const remaining = result[1];

  return { allowed, remaining };
}

// ── Express middleware factory ────────────────────────────────────────────────

/**
 * Returns an Express middleware that enforces per-user+IP token-bucket rate limits.
 * Role is read from req.user?.role (populated by authenticateJWT).
 * On allow: sets X-RateLimit-Remaining header and calls next().
 * On deny: returns RFC 7807 429 JSON.
 */
export function rateLimiter(redis: Redis): RequestHandler {
  return async (req, res, next) => {
    const userId = req.user?.id ?? 'anon';
    const ip = req.ip ?? 'unknown';
    const role = req.user?.role ?? 'PUBLIC';

    const key = `${userId}:${ip}`;
    const config = ROLE_LIMITS[role] ?? DEFAULT_LIMIT;

    try {
      const { allowed, remaining } = await checkBucket(redis, key, config);

      if (allowed) {
        res.setHeader('X-RateLimit-Remaining', String(remaining));
        next();
        return;
      }

      res.status(429).json({
        type: 'https://veersuraksha.in/errors/rate-limited',
        title: 'Too Many Requests',
        status: 429,
        detail: `Rate limit exceeded. Role ${role} allows ${config.capacity} requests per ${config.windowMs / 1000}s.`,
        instance: req.path,
      });
    } catch (err) {
      // Fail open: Redis unavailable must never block an SOS request.
      // Log and pass through without a rate-limit decision.
      console.error('[rate-limiter] Redis error — failing open:', err);
      next();
    }
  };
}
