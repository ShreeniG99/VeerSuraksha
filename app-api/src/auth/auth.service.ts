import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import speakeasy from 'speakeasy';
import qrcode from 'qrcode';
import Redis from 'ioredis';
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import type { Role } from '../rbac/roles';
import { ConflictError, UnauthorizedError, BadRequestError } from '../errors';

// Max password length — bcrypt silently truncates beyond 72 bytes
const MAX_PASSWORD_LENGTH = 128;

// ── Secrets ───────────────────────────────────────────────────────────────────

const JWT_SECRET: string = (() => {
  const s = process.env['JWT_SECRET'];
  if (!s) {
    console.warn('[auth] JWT_SECRET not set — using insecure dev default');
    return 'dev-access-secret-change-in-prod';
  }
  return s;
})();

const JWT_REFRESH_SECRET: string = (() => {
  const s = process.env['JWT_REFRESH_SECRET'];
  if (!s) {
    console.warn('[auth] JWT_REFRESH_SECRET not set — using insecure dev default');
    return 'dev-refresh-secret-change-in-prod';
  }
  return s;
})();

const BCRYPT_ROUNDS = 12;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface UserPublic {
  id: string;
  email: string;
  role: Role;
}

interface AccessTokenPayload {
  sub: string;
  role: Role;
  type: 'access';
}

interface RefreshTokenPayload {
  sub: string;
  type: 'refresh';
}

interface MfaSessionPayload {
  sub: string;
  type: 'mfa_session';
}

// ── Token helpers ─────────────────────────────────────────────────────────────

function issueAccessToken(userId: string, role: Role): string {
  const payload: AccessTokenPayload = { sub: userId, role, type: 'access' };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '15m' });
}

function issueRefreshToken(userId: string): string {
  const payload: RefreshTokenPayload = { sub: userId, type: 'refresh' };
  // jwtid ensures each issued refresh token is unique even within the same second
  return jwt.sign(payload, JWT_REFRESH_SECRET, { expiresIn: '7d', jwtid: randomUUID() });
}

function issueMfaSessionToken(userId: string): string {
  const payload: MfaSessionPayload = { sub: userId, type: 'mfa_session' };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '5m' });
}

// ── Prisma singleton ──────────────────────────────────────────────────────────

let _prisma: PrismaClient | null = null;

function getPrisma(): PrismaClient {
  if (!_prisma) _prisma = new PrismaClient();
  return _prisma;
}

export function setPrismaForTest(client: PrismaClient): void {
  _prisma = client;
}

// ── Redis singleton (used for TOTP replay prevention) ─────────────────────────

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

export function setRedisForTest(client: Redis): void {
  _redis = client;
}

// ── Service functions ─────────────────────────────────────────────────────────

/**
 * Register a new user. Throws ConflictError if email already exists.
 * Returns a UserPublic (no sensitive fields).
 */
export async function register(
  email: string,
  password: string,
  role: Role = 'PUBLIC',
): Promise<{ user: UserPublic }> {
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new BadRequestError(`Password must be ${MAX_PASSWORD_LENGTH} characters or fewer`);
  }

  const prisma = getPrisma();

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    // Note: leaks email existence — acceptable at current scale
    throw new ConflictError('Email already registered');
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  const created = await prisma.user.create({
    data: { email, passwordHash, role },
    select: { id: true, email: true, role: true },
  });

  return { user: { id: created.id, email: created.email, role: created.role as Role } };
}

/**
 * Login. Returns tokens directly when MFA is disabled.
 * When MFA is enabled, returns mfaRequired=true and a short-lived sessionToken.
 */
export async function login(
  email: string,
  password: string,
): Promise<
  | { mfaRequired: false; accessToken: string; refreshToken: string }
  | { mfaRequired: true; sessionToken: string }
> {
  const prisma = getPrisma();

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new UnauthorizedError('Invalid credentials');

  const passwordMatch = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatch) throw new UnauthorizedError('Invalid credentials');

  if (user.totpEnabled) {
    const sessionToken = issueMfaSessionToken(user.id);
    return { mfaRequired: true, sessionToken };
  }

  const accessToken = issueAccessToken(user.id, user.role as Role);
  const refreshToken = issueRefreshToken(user.id);
  return { mfaRequired: false, accessToken, refreshToken };
}

/**
 * Complete MFA login. Validates the mfa_session token and TOTP code,
 * then returns full access+refresh tokens.
 */
export async function verifyMFA(
  sessionToken: string,
  totpCode: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  let payload: MfaSessionPayload;
  try {
    payload = jwt.verify(sessionToken, JWT_SECRET) as MfaSessionPayload;
  } catch {
    throw new UnauthorizedError('Invalid or expired session token');
  }

  if (payload.type !== 'mfa_session') {
    throw new UnauthorizedError('Invalid session token type');
  }

  const prisma = getPrisma();
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.totpSecret) {
    throw new UnauthorizedError('User not found or MFA not configured');
  }

  // verifyDelta returns the matched window offset, or null on failure.
  // We need the delta to store a per-step replay guard.
  const verified = speakeasy.totp.verifyDelta({
    secret: user.totpSecret,
    encoding: 'base32',
    token: totpCode,
    window: 1,
  });

  if (!verified) throw new UnauthorizedError('Invalid TOTP code');

  // Prevent replay: mark this time step as consumed for this user.
  // TTL = 90s covers the full ±1 window (3 × 30s TOTP periods).
  const redis = getRedis();
  const stepKey = `totp:used:${user.id}:${verified.delta}`;
  const alreadyUsed = await redis.get(stepKey);
  if (alreadyUsed) throw new UnauthorizedError('TOTP code already used');
  await redis.set(stepKey, '1', 'EX', 90);

  const accessToken = issueAccessToken(user.id, user.role as Role);
  const refreshToken = issueRefreshToken(user.id);
  return { accessToken, refreshToken };
}

/**
 * Rotate refresh token — validates the old one and issues a new access+refresh pair.
 */
export async function refreshTokens(
  refreshToken: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  let payload: RefreshTokenPayload;
  try {
    payload = jwt.verify(refreshToken, JWT_REFRESH_SECRET) as RefreshTokenPayload;
  } catch {
    throw new UnauthorizedError('Invalid or expired refresh token');
  }

  if (payload.type !== 'refresh') {
    throw new UnauthorizedError('Invalid token type');
  }

  const prisma = getPrisma();
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user) throw new UnauthorizedError('User not found');

  const newAccess = issueAccessToken(user.id, user.role as Role);
  const newRefresh = issueRefreshToken(user.id);
  return { accessToken: newAccess, refreshToken: newRefresh };
}

/**
 * Begin TOTP enrollment. Generates a secret and saves it (but does NOT enable MFA yet).
 * Returns the otpauth URL and a QR code data URL.
 */
export async function enrollTOTP(
  userId: string,
): Promise<{ otpauthUrl: string; qrDataUrl: string }> {
  const secret = speakeasy.generateSecret({
    name: `VeerSuraksha:${userId}`,
    length: 20,
  });

  const prisma = getPrisma();
  await prisma.user.update({
    where: { id: userId },
    data: { totpSecret: secret.base32 },
  });

  const otpauthUrl = secret.otpauth_url ?? '';
  const qrDataUrl = await qrcode.toDataURL(otpauthUrl);

  return { otpauthUrl, qrDataUrl };
}

/**
 * Confirm TOTP enrollment. Verifies the code against the stored secret
 * and sets totpEnabled=true.
 */
export async function confirmTOTP(userId: string, code: string): Promise<void> {
  const prisma = getPrisma();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.totpSecret) {
    throw new BadRequestError('TOTP not enrolled — call /mfa/enroll first');
  }

  const valid = speakeasy.totp.verify({
    secret: user.totpSecret,
    encoding: 'base32',
    token: code,
    window: 1,
  });

  if (!valid) throw new UnauthorizedError('Invalid TOTP code');

  await prisma.user.update({
    where: { id: userId },
    data: { totpEnabled: true },
  });
}

// ── Exports for JWT middleware ─────────────────────────────────────────────────

export { JWT_SECRET, issueAccessToken };
