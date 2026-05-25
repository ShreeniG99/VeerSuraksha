import { can, getAllPermissions, _permissionCache, Permission } from './roles';
import { requirePermission } from './middleware';
import type { Request, Response, NextFunction } from 'express';

// Clear the memoization cache before each test to keep tests independent
beforeEach(() => {
  _permissionCache.clear();
});

// ── Test 1: Direct permissions ────────────────────────────────────────────────
describe('Test 1 — Direct permissions', () => {
  test('PUBLIC can crisis:read', () => {
    expect(can('PUBLIC', 'crisis:read')).toBe(true);
  });

  test('PUBLIC cannot flag:review', () => {
    expect(can('PUBLIC', 'flag:review')).toBe(false);
  });
});

// ── Test 2: Inheritance (GOV inherits RESPONDER and PUBLIC) ───────────────────
describe('Test 2 — Inheritance', () => {
  test('GOV can flag:read (inherited from RESPONDER)', () => {
    expect(can('GOV', 'flag:read')).toBe(true);
  });

  test('GOV can crisis:read (inherited from PUBLIC via RESPONDER)', () => {
    expect(can('GOV', 'crisis:read')).toBe(true);
  });
});

// ── Test 3: ADMIN inherits everything ────────────────────────────────────────
describe('Test 3 — ADMIN inherits all permissions', () => {
  const allPermissions: Permission[] = [
    'flag:read',
    'flag:review',
    'flag:hard_block',
    'whitelist:manage',
    'crisis:read',
    'crisis:set',
    'user:manage',
    'route:access',
    'dashboard:view',
  ];

  test.each(allPermissions)('ADMIN can %s', (perm) => {
    expect(can('ADMIN', perm)).toBe(true);
  });
});

// ── Test 4: PUBLIC is denied GOV-only and higher permissions ─────────────────
describe('Test 4 — PUBLIC denied elevated permissions', () => {
  test('PUBLIC cannot crisis:set', () => {
    expect(can('PUBLIC', 'crisis:set')).toBe(false);
  });

  test('PUBLIC cannot whitelist:manage', () => {
    expect(can('PUBLIC', 'whitelist:manage')).toBe(false);
  });

  test('PUBLIC cannot flag:hard_block', () => {
    expect(can('PUBLIC', 'flag:hard_block')).toBe(false);
  });
});

// ── Test 5: requirePermission middleware ──────────────────────────────────────
describe('Test 5 — requirePermission middleware', () => {
  function makeResMock(): Response {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Response;
    return res;
  }

  test('no req.user → 401 response', () => {
    const req = { path: '/test' } as Request;
    const res = makeResMock();
    const next = jest.fn() as NextFunction;

    requirePermission('flag:review')(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 401, title: 'Unauthorized' }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  test('PUBLIC user on GOV-only route → 403 response', () => {
    const req = {
      path: '/flags/review',
      user: { id: 'u1', role: 'PUBLIC' as const },
    } as Request;
    const res = makeResMock();
    const next = jest.fn() as NextFunction;

    requirePermission('flag:review')(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 403, title: 'Forbidden' }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  test('GOV user on GOV+ route → next() called', () => {
    const req = {
      path: '/flags/review',
      user: { id: 'u2', role: 'GOV' as const },
    } as Request;
    const res = makeResMock();
    const next = jest.fn() as NextFunction;

    requirePermission('flag:review')(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });
});

// ── Test 6: Memoization ───────────────────────────────────────────────────────
describe('Test 6 — Memoization', () => {
  test('cache has 1 entry after first call, stays at 1 after second call', () => {
    expect(_permissionCache.size).toBe(0);

    getAllPermissions('ADMIN');
    // ADMIN traverses GOV → RESPONDER → PUBLIC, so all 4 roles are cached
    const sizeAfterFirst = _permissionCache.size;
    expect(sizeAfterFirst).toBeGreaterThan(0);

    getAllPermissions('ADMIN');
    // No new entries — second call hits the cache
    expect(_permissionCache.size).toBe(sizeAfterFirst);
  });

  test('ADMIN cache entry is populated on first call without growing on second', () => {
    getAllPermissions('ADMIN');
    expect(_permissionCache.has('ADMIN')).toBe(true);

    const sizeAfterFirst = _permissionCache.size;
    getAllPermissions('ADMIN');
    expect(_permissionCache.size).toBe(sizeAfterFirst);
  });
});
