/**
 * Crisis level routes.
 *
 * GET /v1/crisis/:region     — current crisis level (any authenticated user)
 * PUT /v1/crisis/:region     — set crisis level (GOV | ADMIN only)
 */

import { Router, Request, Response, NextFunction } from 'express';
import { authenticateJWT } from '../auth/jwt.middleware';
import { requirePermission } from '../rbac/middleware';
import { getService, CrisisLevel } from './crisis.service';

const router = Router();

const VALID_LEVELS = new Set<CrisisLevel>(['SOFT', 'MODERATE', 'FULL']);

// GET /v1/crisis/:region
router.get(
  '/:region',
  authenticateJWT,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { region } = req.params as { region: string };
      const state = await getService().getLevel(region);
      if (!state) {
        // Default to SOFT when not explicitly set
        res.json({ region, level: 'SOFT' });
        return;
      }
      res.json(state);
    } catch (err) {
      next(err);
    }
  },
);

// PUT /v1/crisis/:region
router.put(
  '/:region',
  authenticateJWT,
  requirePermission('crisis:set'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { region } = req.params as { region: string };
      const { level } = req.body as { level: CrisisLevel };

      if (!level || !VALID_LEVELS.has(level)) {
        res.status(400).json({ error: 'level must be SOFT | MODERATE | FULL' });
        return;
      }

      const user = (req as Request & { user?: { id: string } }).user;
      if (!user?.id) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      const state = await getService().setLevel(region, level, user.id);
      res.json(state);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
