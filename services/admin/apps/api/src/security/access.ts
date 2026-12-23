import { ForbiddenException, SetMetadata, UnauthorizedException } from '@nestjs/common'
import {
  actionPages,
  allowed,
  pages,
  grants,
  hasPermission,
  permissions,
  roles,
  type AdminRole,
  type PermissionKey,
} from '@cundangqi/admin-permissions'
import type { Request } from 'express'
import type { DataSource, EntityManager } from 'typeorm'
import { hasRecentVerification, usesPasswordOnly, type Admin as AdminContract } from '@cundangqi/contracts'

const DEFAULT_ROLE_CACHE_TTL_MS = 30_000
type RolePermissionsCache = {
  version: number
  expiresAt: number
  map: Map<AdminRole, PermissionKey[]>
}
const rolePermissionsCaches = new WeakMap<DataSource, RolePermissionsCache>()
let roleCacheVersion = 0

function roleCacheTtlMs() {
  const raw = Number(process.env.ADMIN_ROLE_CACHE_TTL_MS ?? DEFAULT_ROLE_CACHE_TTL_MS)
  return Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : DEFAULT_ROLE_CACHE_TTL_MS
}

export function invalidateRolePermissionsCache(db?: DataSource) {
  if (db) rolePermissionsCaches.delete(db)
  else roleCacheVersion += 1
}

async function rolePermissionsMap(tx: EntityManager): Promise<Map<AdminRole, PermissionKey[]>> {
  const ttl = roleCacheTtlMs()
  const db = tx.connection
  const useCache = ttl > 0 && !tx.queryRunner?.isTransactionActive
  if (useCache) {
    const cached = rolePermissionsCaches.get(db)
    if (cached && cached.version === roleCacheVersion && cached.expiresAt > Date.now()) {
      return cached.map
    }
  }
  const rows: { role: AdminRole; permission: PermissionKey }[] = await tx.query(
    'SELECT role, permission FROM admin_role_permissions',
  )
  const map = new Map<AdminRole, PermissionKey[]>()
  for (const row of rows) {
    if (!roles.includes(row.role) || !hasPermission([row.role], row.permission)) continue
    const list = map.get(row.role)
    if (list) list.push(row.permission)
    else map.set(row.role, [row.permission])
  }
  if (useCache) {
    rolePermissionsCaches.set(db, {
      version: roleCacheVersion,
      expiresAt: Date.now() + ttl,
      map,
    })
  }
  return map
}

function buildAdmin(
  id: string,
  name: string,
  assigned: readonly string[],
  rolePerms: Map<AdminRole, PermissionKey[]>,
  mfaAt: Date | null,
  passwordVerifiedAt?: Date | null,
): Admin {
  const active = assigned.filter((role): role is AdminRole => roles.includes(role as AdminRole))
  if (!active.length) throw new ForbiddenException('管理员不可用')
  const granted = new Set<PermissionKey>()
  for (const role of active) {
    const list = rolePerms.get(role)
    if (!list) continue
    for (const key of list) granted.add(key)
  }
  if (!granted.size) throw new ForbiddenException('管理员不可用')
  return {
    id,
    name,
    roles: active,
    permissions: [...granted],
    mfaAt: mfaAt?.toISOString() ?? null,
    passwordVerifiedAt: passwordVerifiedAt?.toISOString() ?? null,
  }
}

export interface Admin extends Omit<AdminContract, 'roles' | 'permissions'> {
  roles: AdminRole[]
  permissions: PermissionKey[]
}
export interface AdminRequest extends Request {
  admin: Admin
  requestId: string
}

// Keep page-specific role boundaries in the authenticated service, outside the shared user Domain.
export function scopedActor(admin: Admin) {
  return {
    ...admin,
    canAccess(resource: string) {
      const pageId = resource.startsWith('ADMIN-') ? resource : 'ADMIN-' + actionPages[resource]
      const page = pages.find((item) => item.id === pageId)
      return !!page && allowed(page, admin)
    },
  }
}

export function requireActionPage(admin: Admin, action: string) {
  if (Object.hasOwn(actionPages, action) && !scopedActor(admin).canAccess(action)) {
    throw new ForbiddenException('无权处理此页面的申请')
  }
}

export const ACCESS = Symbol('admin access')
export type AccessPolicy = 'public' | 'authenticated' | { permission: PermissionKey; stepUp: boolean }
export const Authenticated = () => SetMetadata(ACCESS, 'authenticated')
export const RequirePermission = (permission: PermissionKey, stepUp = false) =>
  SetMetadata(ACCESS, { permission, stepUp })

export function requireAccess(admin: Admin, key: string, stepUp = false) {
  if (!admin || !admin.permissions.includes(key as PermissionKey) || !hasPermission(admin.roles, key)) {
    throw new ForbiddenException('缺少操作权限')
  }
  if (stepUp && !hasRecentVerification(admin)) {
    throw new ForbiddenException(usesPasswordOnly(admin.roles)
      ? { code: 'PASSWORD_REQUIRED', message: '请重新输入密码确认身份' }
      : { code: 'MFA_REQUIRED', message: '请重新进行二步验证' })
  }
}

export async function initializeRoles(tx: EntityManager) {
  await tx.query('INSERT INTO admin_permissions SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [
    permissions,
  ])
  for (const role of roles) {
    await tx.query(
      `WITH added AS (
      INSERT INTO admin_roles VALUES ($1) ON CONFLICT DO NOTHING RETURNING role
    ) INSERT INTO admin_role_permissions SELECT role,unnest($2::text[]) FROM added`,
      [role, grants[role]],
    )
  }
}

export async function adminFor(tx: EntityManager, id: string, mfaAt: Date | null, passwordVerifiedAt?: Date | null): Promise<Admin> {
  if (!tx.queryRunner?.isTransactionActive && roleCacheTtlMs() > 0) {
    const rows: { name: string; role: string }[] = await tx.query(
      `SELECT u.name, r.role
      FROM admin_users u JOIN admin_user_roles r ON r.admin_id=u.id
      WHERE u.id=$1 AND u.status='active'`,
      [id],
    )
    if (!rows.length) throw new ForbiddenException('管理员不可用')
    const rolePerms = await rolePermissionsMap(tx)
    return buildAdmin(id, rows[0].name, rows.map((row) => row.role), rolePerms, mfaAt, passwordVerifiedAt)
  }
  const rows: { name: string; role: AdminRole; granted: PermissionKey[] }[] = await tx.query(
    `
    SELECT u.name, r.role, array_agg(p.permission) AS granted
    FROM admin_users u JOIN admin_user_roles r ON r.admin_id=u.id
    JOIN admin_role_permissions p ON p.role=r.role
    WHERE u.id=$1 AND u.status='active' GROUP BY u.id, r.role`,
    [id],
  )
  const active = rows.filter((row) => roles.includes(row.role))
  if (!active.length) throw new ForbiddenException('管理员不可用')
  const allowed = new Set(
    active.flatMap((row) => row.granted.filter((key) => hasPermission([row.role], key))),
  )
  return {
    id,
    name: active[0].name,
    roles: active.map((row) => row.role),
    permissions: [...allowed],
    mfaAt: mfaAt?.toISOString() ?? null,
    passwordVerifiedAt: passwordVerifiedAt?.toISOString() ?? null,
  }
}

export async function resolveSessionAdmin(db: DataSource, tokenHash: string): Promise<Admin> {
  const [row]: {
    admin_id: string
    mfa_at: Date | null
    password_verified_at: Date | null
    status: string
    name: string
    roles: (string | null)[]
  }[] = await db.query(
    `SELECT s.admin_id, s.mfa_at, s.password_verified_at, u.status, u.name,
            array_agg(r.role ORDER BY r.role) AS roles
     FROM admin_sessions s
     JOIN admin_users u ON u.id = s.admin_id
     LEFT JOIN admin_user_roles r ON r.admin_id = u.id
     WHERE s.token_hash = $1
       AND (s.mfa_at IS NOT NULL OR s.password_verified_at IS NOT NULL)
       AND s.revoked_at IS NULL
       AND s.expires_at > now()
     GROUP BY s.id, u.id`,
    [tokenHash],
  )
  if (!row) throw new UnauthorizedException('管理员登录已失效')
  if (row.status !== 'active') throw new ForbiddenException('管理员不可用')
  const assigned = row.roles.filter((role): role is string => typeof role === 'string')
  const rolePerms = await rolePermissionsMap(db.manager)
  return buildAdmin(row.admin_id, row.name, assigned, rolePerms, row.mfa_at, row.password_verified_at)
}
