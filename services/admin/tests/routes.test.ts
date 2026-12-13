import { it, expect } from 'vitest'
import {
  roles,
  permissions,
  actions,
  pages,
  hasPermission,
  matchAdminRoute,
  href,
  allowed,
  grants,
} from '@cundangqi/admin-permissions'
it('71 unique routes enforce the per-page role matrix and seven actions', () => {
  expect(new Set(pages.map((p) => p.id)).size).toEqual(71)
  expect(actions.length).toBe(7)
  expect(roles.length).toBe(8)
  for (const p of pages) {
    expect(matchAdminRoute(href(p, '12345678-1234-1234-1234-123456789abc'))).toEqual(p)
    if (!p.permission) {
      expect(p.id).toContain('-AUTH-')
      continue
    }
    expect(permissions).toContain(p.permission)
    for (const role of roles)
      expect(allowed(p, { roles: [role], permissions: grants[role] })).toBe(p.roles.includes(role))
  }
  expect(hasPermission(roles, 'foo:view')).toBe(false)
  expect(hasPermission(['role_readonly_auditor'], 'finance:export')).toBe(false)
  expect(matchAdminRoute('/users/../../../')).toBeUndefined()
})
