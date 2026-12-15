import { ForbiddenException, SetMetadata } from '@nestjs/common'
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
import type { EntityManager } from 'typeorm'
import { hasRecentVerification, usesPasswordOnly, type Admin as AdminContract } from '@cundangqi/contracts'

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
