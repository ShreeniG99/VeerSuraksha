// Role enum — matches Prisma schema Role enum exactly
export type Role = 'ADMIN' | 'GOV' | 'RESPONDER' | 'PUBLIC';

// Permission strings — extended as tasks T5–T8 require
export type Permission =
  | 'flag:read'
  | 'flag:review'
  | 'flag:hard_block'
  | 'whitelist:manage'
  | 'crisis:read'
  | 'crisis:set'
  | 'user:manage'
  | 'route:access'
  | 'dashboard:view';

// Role hierarchy: role -> roles it directly inherits from
// admin ⊃ gov ⊃ responder ⊃ public
const ROLE_DAG: Record<Role, Role[]> = {
  ADMIN:     ['GOV'],
  GOV:       ['RESPONDER'],
  RESPONDER: ['PUBLIC'],
  PUBLIC:    [],
};

// Direct permissions per role (not inherited)
const ROLE_PERMISSIONS: Record<Role, Set<Permission>> = {
  PUBLIC:    new Set(['crisis:read', 'dashboard:view']),
  RESPONDER: new Set(['flag:read', 'route:access']),
  GOV:       new Set(['crisis:set', 'whitelist:manage', 'flag:review']),
  ADMIN:     new Set(['flag:hard_block', 'user:manage']),
};

// Memoization cache — module-level, persists across calls within a process
const _cache = new Map<Role, Set<Permission>>();

/**
 * Traverse the DAG upward from `role`, collecting all permissions
 * from the role and every ancestor. Result is memoized.
 */
export function getAllPermissions(role: Role): Set<Permission> {
  const cached = _cache.get(role);
  if (cached !== undefined) return cached;

  const perms = new Set<Permission>(ROLE_PERMISSIONS[role]);

  for (const parent of ROLE_DAG[role]) {
    for (const perm of getAllPermissions(parent)) {
      perms.add(perm);
    }
  }

  _cache.set(role, perms);
  return perms;
}

/**
 * Returns true if `role` (directly or via inheritance) has `permission`.
 */
export function can(role: Role, permission: Permission): boolean {
  return getAllPermissions(role).has(permission);
}

// Exposed for testing — allows tests to inspect cache state
export { _cache as _permissionCache };
