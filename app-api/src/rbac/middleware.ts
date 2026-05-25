import { Request, Response, NextFunction } from 'express';
import { Role, Permission, can } from './roles';

// Augment Express Request so auth middleware (T5) can attach the user
declare module 'express-serve-static-core' {
  interface Request {
    user?: { id: string; role: Role };
  }
}

export function requirePermission(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        type: 'https://veersuraksha.in/errors/unauthorized',
        title: 'Unauthorized',
        status: 401,
        detail: 'Authentication required',
        instance: req.path,
      });
      return;
    }

    if (!can(req.user.role, permission)) {
      res.status(403).json({
        type: 'https://veersuraksha.in/errors/forbidden',
        title: 'Forbidden',
        status: 403,
        detail: `Role ${req.user.role} does not have permission: ${permission}`,
        instance: req.path,
      });
      return;
    }

    next();
  };
}
