import registry from './routes.json'
export const roles = [
  'role_super_admin',
  'role_product_admin',
  'role_operations',
  'role_support',
  'role_finance_auditor',
  'role_devops',
  'role_privacy_auditor',
  'role_readonly_auditor',
] as const
export type AdminRole = (typeof roles)[number]
export const actions = [
  'view',
  'create',
  'edit',
  'disable',
  'export',
  'approve',
  'decrypt_sensitive',
] as const
export const modules = [
  'dashboard',
  'users',
  'sessions',
  'security',
  'privacy',
  'schedules',
  'todos',
  'clients',
  'followups',
  'assets',
  'biz_audit',
  'finance',
  'apps',
  'versions',
  'releases',
  'flags',
  'maintenance',
  'ops',
  'agreements',
  'tickets',
  'analytics',
  'analytics_finance',
  'admins',
  'roles',
  'audit',
  'sys_security',
  'monitoring',
  'backups',
  'settings',
  'agent_hub',
  'agent_audit',
] as const
export type PermissionKey = `${(typeof modules)[number]}:${(typeof actions)[number]}`
export const permissions: PermissionKey[] = modules.flatMap((m) => actions.map((a) => `${m}:${a}` as const))
export type Page = Omit<(typeof registry)[number], 'roles'> & { roles: string[] }
export const pages: Page[] = registry
const extra: Record<AdminRole, PermissionKey[]> = {
  role_super_admin: permissions,
  role_product_admin: [
    'apps:edit',
    'versions:approve',
    'flags:approve',
    'releases:approve',
    'ops:approve',
    'agent_hub:approve',
  ],
  role_operations: ['tickets:edit', 'ops:create'],
  role_support: ['users:edit', 'security:disable', 'tickets:edit', 'agent_hub:disable'],
  role_finance_auditor: ['finance:edit', 'finance:export'],
  role_devops: [
    'apps:edit',
    'maintenance:approve',
    'flags:approve',
    'releases:create',
    'backups:approve',
    'sessions:disable',
    'agent_hub:disable',
    'agent_hub:approve',
    'agent_audit:export',
  ],
  role_privacy_auditor: [
    'users:decrypt_sensitive',
    'users:export',
    'users:edit',
    'security:disable',
    'privacy:approve',
    'agreements:approve',
    'agent_hub:disable',
    'audit:export',
    'assets:decrypt_sensitive',
  ],
  role_readonly_auditor: [],
}
export const grants = Object.fromEntries(
  roles.map((role) => [
    role,
    [...new Set([...pages.filter((p) => p.roles.includes(role)).map((p) => p.permission), ...extra[role]])],
  ]),
) as Record<AdminRole, PermissionKey[]>
export function hasPermission(assigned: readonly string[], key: string) {
  return assigned.some(
    (role) => roles.includes(role as AdminRole) && grants[role as AdminRole].includes(key as PermissionKey),
  )
}
export function allowed(page: Page, admin: { roles: readonly string[]; permissions: readonly string[] }) {
  return (
    page.permission !== null &&
    admin.roles.some((r) => page.roles.includes(r)) &&
    admin.permissions.includes(page.permission)
  )
}
export function validParameter(page: Page, value: string) {
  return (
    /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value) ||
    (page.id === 'ADMIN-USER-002' && /^[A-Z0-9]{8}$/.test(value)) ||
    (page.id === 'ADMIN-APP-002' && /^(mini_program|web|ios|android|admin)$/.test(value)) ||
    (['ADMIN-OPS-002', 'ADMIN-SYS-002'].includes(page.id) && value === 'new')
  )
}
export function matchAdminRoute(path: string) {
  const direct = pages.find((p) => p.path === path)
  if (direct) return direct
  const head = path.slice(0, path.lastIndexOf('/') + 1)
  return pages.find(
    (p) =>
      p.path.includes('[') && p.path.startsWith(head + '[') && validParameter(p, path.slice(head.length)),
  )
}
export function href(page: Page, id?: string) {
  if (!page.path.includes('[')) return page.path
  if (!id || !validParameter(page, id)) throw new Error('Invalid route parameter')
  return page.path.replace(/\[\w+\]/, id)
}

/** Resources sharing an action key still obey their page-specific role boundary. */
export const actionPages: Record<string, string> = {
  version: 'APP-003',
  release: 'APP-003',
  rollback: 'APP-004',
  minimum: 'APP-002',
  flag: 'APP-005',
  'flag.rollout': 'APP-005',
  'flag.rollback': 'APP-005',
  maintenance: 'APP-006',
  announcement: 'OPS-001',
  edit: 'OPS-002',
  publish: 'OPS-002',
  withdraw: 'OPS-002',
  notify: 'OPS-003',
  template: 'OPS-004',
  legal: 'OPS-005',
  ticket: 'OPS-006',
  claim: 'OPS-006',
  reply: 'OPS-006',
  platform: 'AG-002',
  mcp: 'AG-003',
  'mcp.disable': 'AG-003',
  tool: 'AG-004',
  sandbox: 'AG-004',
  'tool.publish': 'AG-004',
  'tool.offline': 'AG-004',
  skill: 'AG-005',
  cli: 'AG-006',
  'cli.revoke': 'AG-006',
  oauth: 'AG-007',
  scopes: 'AG-007',
  disconnect: 'AG-008',
  'agent.config': 'AG-011',
}
