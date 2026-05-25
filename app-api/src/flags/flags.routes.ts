/**
 * Flags routes — content submission, review queue, operator review.
 *
 * POST /v1/flags            — submit content for ML analysis (any authenticated user)
 * GET  /v1/flags            — priority-sorted review queue (RESPONDER | GOV | ADMIN)
 * POST /v1/flags/:id/review — operator review decision (RESPONDER | GOV | ADMIN)
 */

import { Router, Request, Response, NextFunction } from 'express';
import { authenticateJWT } from '../auth/jwt.middleware';
import { requirePermission } from '../rbac/middleware';
import { getService, NotFoundError } from './flags.service';

const router = Router();

// POST /v1/flags — any authenticated user may submit content
router.post(
  '/',
  authenticateJWT,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { contentType, lang = 'ta', text, audioRef, crisisLevel = 'SOFT', sourceId } = req.body as {
        contentType: 'AUDIO' | 'TEXT';
        lang?:       string;
        text?:       string;
        audioRef?:   string;
        crisisLevel?: 'SOFT' | 'MODERATE' | 'FULL';
        sourceId?:   string;
      };

      if (!contentType || !['AUDIO', 'TEXT'].includes(contentType)) {
        res.status(400).json({ error: 'contentType must be AUDIO or TEXT' });
        return;
      }
      if (contentType === 'TEXT' && (!text || !text.trim())) {
        res.status(400).json({ error: 'text is required for TEXT content' });
        return;
      }
      if (contentType === 'AUDIO' && !audioRef) {
        res.status(400).json({ error: 'audioRef is required for AUDIO content' });
        return;
      }

      const user = (req as Request & { user?: { id: string } }).user;
      if (!user?.id) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      const flag = await getService().submit({
        contentType,
        lang,
        text,
        audioRef,
        crisisLevel: crisisLevel as 'SOFT' | 'MODERATE' | 'FULL',
        submittedBy: user.id,
        sourceId,
      });

      res.status(202).json(flag);
    } catch (err) {
      next(err);
    }
  },
);

// GET /v1/flags — priority-sorted review queue
router.get(
  '/',
  authenticateJWT,
  requirePermission('flag:read'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const queue = await getService().getQueue();
      res.json({ flags: queue, count: queue.length });
    } catch (err) {
      next(err);
    }
  },
);

// POST /v1/flags/:id/review — operator decision
router.post(
  '/:id/review',
  authenticateJWT,
  requirePermission('flag:review'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { decision, note } = req.body as {
        decision: 'CONFIRMED_BLOCK' | 'CLEARED' | 'ESCALATED';
        note?:    string;
      };

      if (!['CONFIRMED_BLOCK', 'CLEARED', 'ESCALATED'].includes(decision)) {
        res.status(400).json({ error: 'decision must be CONFIRMED_BLOCK | CLEARED | ESCALATED' });
        return;
      }

      const user = (req as Request & { user?: { id: string } }).user;
      if (!user?.id) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      const updated = await getService().review({
        flagId:     req.params['id'] ?? '',
        reviewerId: user.id,
        decision,
        note,
      });

      res.json(updated);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      next(err);
    }
  },
);

export default router;
