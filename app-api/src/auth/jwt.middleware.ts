import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import type { Role } from '../rbac/roles';

const JWT_SECRET: string =
  process.env['JWT_SECRET'] ?? 'dev-access-secret-change-in-prod';

interface AccessTokenPayload {
  sub: string;
  role: Role;
  type: 'access';
}

/**
 * Validates the Bearer access token and attaches req.user = { id, role }.
 * Returns 401 (RFC 7807) on any failure.
 */
export function authenticateJWT(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({
      type: 'https://veersuraksha.in/errors/unauthorized',
      title: 'Unauthorized',
      status: 401,
      detail: 'Missing or malformed Authorization header',
      instance: req.path,
    });
    return;
  }

  const token = authHeader.slice(7);
  let payload: AccessTokenPayload;

  try {
    payload = jwt.verify(token, JWT_SECRET) as AccessTokenPayload;
  } catch {
    res.status(401).json({
      type: 'https://veersuraksha.in/errors/unauthorized',
      title: 'Unauthorized',
      status: 401,
      detail: 'Invalid or expired access token',
      instance: req.path,
    });
    return;
  }

  if (payload.type !== 'access') {
    res.status(401).json({
      type: 'https://veersuraksha.in/errors/unauthorized',
      title: 'Unauthorized',
      status: 401,
      detail: 'Wrong token type',
      instance: req.path,
    });
    return;
  }

  req.user = { id: payload.sub, role: payload.role };
  next();
}
