import { Router, Request, Response, NextFunction } from 'express';
import Redis from 'ioredis';
import { register, login, verifyMFA, refreshTokens, enrollTOTP, confirmTOTP } from './auth.service';
import { authenticateJWT } from './jwt.middleware';
import { HttpError } from '../errors';

const router = Router();

// ── Redis client for idempotency ───────────────────────────────────────────────

let _redis: Redis | null = null;

function getRedis(): Redis {
  if (!_redis) {
    _redis = new Redis({
      host: process.env['REDIS_HOST'] ?? 'localhost',
      port: parseInt(process.env['REDIS_PORT'] ?? '6379', 10),
      lazyConnect: true,
    });
  }
  return _redis;
}

// ── Global error handler for this router ──────────────────────────────────────

function handleError(err: unknown, req: Request, res: Response): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      type: `https://veersuraksha.in/errors/${err.title.toLowerCase().replace(/\s+/g, '-')}`,
      title: err.title,
      status: err.status,
      detail: err.detail,
      instance: req.path,
    });
    return;
  }
  console.error('[auth] unexpected error:', err);
  res.status(500).json({
    type: 'https://veersuraksha.in/errors/internal',
    title: 'Internal Server Error',
    status: 500,
    detail: 'An unexpected error occurred',
    instance: req.path,
  });
}

// ── Idempotency helper ────────────────────────────────────────────────────────

const IDEMPOTENCY_TTL_SECONDS = 86400; // 24h

async function withIdempotency(
  req: Request,
  res: Response,
  handler: () => Promise<[number, unknown]>,
): Promise<void> {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || key.trim() === '') {
    res.status(400).json({
      type: 'https://veersuraksha.in/errors/bad-request',
      title: 'Bad Request',
      status: 400,
      detail: 'Idempotency-Key header is required',
      instance: req.path,
    });
    return;
  }

  const redis = getRedis();
  const redisKey = `idempotency:${req.path}:${key}`;

  try {
    const cached = await redis.get(redisKey);
    if (cached) {
      const { statusCode, body } = JSON.parse(cached) as { statusCode: number; body: unknown };
      res.status(statusCode).json(body);
      return;
    }
  } catch {
    // Redis unavailable — proceed without idempotency cache
  }

  const [statusCode, body] = await handler();

  try {
    await redis.set(
      redisKey,
      JSON.stringify({ statusCode, body }),
      'EX',
      IDEMPOTENCY_TTL_SECONDS,
    );
  } catch {
    // Best-effort — proceed even if Redis write fails
  }

  res.status(statusCode).json(body);
}

// ── Routes ────────────────────────────────────────────────────────────────────

// POST /v1/auth/register — idempotent
router.post('/register', async (req: Request, res: Response, _next: NextFunction) => {
  const { email, password, role } = req.body as { email?: string; password?: string; role?: string };

  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({
      type: 'https://veersuraksha.in/errors/bad-request',
      title: 'Bad Request',
      status: 400,
      detail: 'email and password are required',
      instance: req.path,
    });
    return;
  }

  try {
    await withIdempotency(req, res, async () => {
      const result = await register(email, password, role as Parameters<typeof register>[2]);
      return [201, result];
    });
  } catch (err) {
    handleError(err, req, res);
  }
});

// POST /v1/auth/login
router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = req.body as { email?: string; password?: string };

  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({
      type: 'https://veersuraksha.in/errors/bad-request',
      title: 'Bad Request',
      status: 400,
      detail: 'email and password are required',
      instance: req.path,
    });
    return;
  }

  try {
    const result = await login(email, password);
    res.status(200).json(result);
  } catch (err) {
    handleError(err, req, res);
  }
});

// POST /v1/auth/mfa/verify
router.post('/mfa/verify', async (req: Request, res: Response) => {
  const { sessionToken, totpCode } = req.body as {
    sessionToken?: string;
    totpCode?: string;
  };

  if (typeof sessionToken !== 'string' || typeof totpCode !== 'string') {
    res.status(400).json({
      type: 'https://veersuraksha.in/errors/bad-request',
      title: 'Bad Request',
      status: 400,
      detail: 'sessionToken and totpCode are required',
      instance: req.path,
    });
    return;
  }

  try {
    const result = await verifyMFA(sessionToken, totpCode);
    res.status(200).json(result);
  } catch (err) {
    handleError(err, req, res);
  }
});

// POST /v1/auth/token/refresh
router.post('/token/refresh', async (req: Request, res: Response) => {
  const { refreshToken } = req.body as { refreshToken?: string };

  if (typeof refreshToken !== 'string') {
    res.status(400).json({
      type: 'https://veersuraksha.in/errors/bad-request',
      title: 'Bad Request',
      status: 400,
      detail: 'refreshToken is required',
      instance: req.path,
    });
    return;
  }

  try {
    const result = await refreshTokens(refreshToken);
    res.status(200).json(result);
  } catch (err) {
    handleError(err, req, res);
  }
});

// POST /v1/auth/mfa/enroll — requires JWT
router.post('/mfa/enroll', authenticateJWT, async (req: Request, res: Response) => {
  try {
    // req.user is guaranteed by authenticateJWT
    const result = await enrollTOTP(req.user!.id);
    res.status(200).json(result);
  } catch (err) {
    handleError(err, req, res);
  }
});

// POST /v1/auth/mfa/confirm — requires JWT
router.post('/mfa/confirm', authenticateJWT, async (req: Request, res: Response) => {
  const { code } = req.body as { code?: string };

  if (typeof code !== 'string') {
    res.status(400).json({
      type: 'https://veersuraksha.in/errors/bad-request',
      title: 'Bad Request',
      status: 400,
      detail: 'code is required',
      instance: req.path,
    });
    return;
  }

  try {
    await confirmTOTP(req.user!.id, code);
    res.status(204).end();
  } catch (err) {
    handleError(err, req, res);
  }
});

export default router;
