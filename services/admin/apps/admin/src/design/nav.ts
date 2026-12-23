import type { Page } from '@cundangqi/admin-permissions'

export const SOCIAL_AUTH_NAV_ITEM: Page = {
  id: 'ADMIN-SYS-010',
  path: '/system/social-auth',
  title: '第三方登录配置',
  group: '系统管理',
  permission: 'settings:edit',
  roles: ['role_super_admin'],
  stepUp: true,
  source: null,
  interaction: '第三方登录渠道配置与运营大盘',
}

export const SMTP_MAIL_NAV_ITEM: Page = {
  id: 'ADMIN-SYS-011',
  path: '/system/smtp',
  title: 'SMTP 邮件服务',
  group: '系统管理',
  permission: 'settings:edit',
  roles: ['role_super_admin'],
  stepUp: true,
  source: null,
  interaction: 'SMTP 发信服务器参数配置、连接校验与测试发信',
}

export const SMS_CONFIG_NAV_ITEM: Page = {
  id: 'ADMIN-SYS-012',
  path: '/system/sms',
  title: '短信服务配置',
  group: '系统管理',
  permission: 'settings:edit',
  roles: ['role_super_admin'],
  stepUp: true,
  source: null,
  interaction: '火山引擎短信参数统一配置，保存启用后自动下发至各客户端',
}

export function extendAllowedPages(allowedPages: readonly Page[]): Page[] {
  const extended = [...allowedPages]
  if (extended.some((page) => page.id === 'ADMIN-SYS-009')) {
    if (!extended.some((page) => page.id === 'ADMIN-SYS-010')) extended.push(SOCIAL_AUTH_NAV_ITEM)
    if (!extended.some((page) => page.id === 'ADMIN-SYS-011')) extended.push(SMTP_MAIL_NAV_ITEM)
    if (!extended.some((page) => page.id === 'ADMIN-SYS-012')) extended.push(SMS_CONFIG_NAV_ITEM)
  }
  return extended
}

export interface SidebarEntryConfig {
  key: string
  group: string
  label: string
  pageIds: readonly string[]
  keepLabel?: boolean
  fallbackOnlyWithoutUsers?: boolean
}

export const SIDEBAR_SECTIONS: readonly SidebarEntryConfig[] = [
  { key: 'dashboard-overview', group: '工作台', label: '总览仪表盘', pageIds: ['ADMIN-DASH-001'] },
  { key: 'dashboard-tasks', group: '工作台', label: '待处理事项', pageIds: ['ADMIN-DASH-002'] },

  {
    key: 'users-identity',
    group: '用户与账户',
    label: '用户与身份',
    pageIds: ['ADMIN-USER-001', 'ADMIN-USER-003'],
  },
  {
    key: 'users-security',
    group: '用户与账户',
    label: '会话与安全',
    pageIds: ['ADMIN-USER-004', 'ADMIN-USER-005'],
  },
  {
    key: 'users-reviews',
    group: '用户与账户',
    label: '风险审核',
    pageIds: ['ADMIN-USER-008', 'ADMIN-USER-009'],
  },
  {
    key: 'users-compliance',
    group: '用户与账户',
    label: '合规与导出',
    pageIds: ['ADMIN-USER-006', 'ADMIN-USER-007', 'ADMIN-USER-010'],
  },
  { key: 'users-tickets', group: '用户与账户', label: '用户工单', pageIds: ['ADMIN-OPS-006'] },
  { key: 'users-connections', group: '用户与账户', label: '用户连接管理', pageIds: ['ADMIN-AG-008'] },

  {
    key: 'biz-work',
    group: '业务管理',
    label: '档期与待办',
    pageIds: ['ADMIN-BIZ-001', 'ADMIN-BIZ-003'],
    fallbackOnlyWithoutUsers: true,
  },
  {
    key: 'biz-clients',
    group: '业务管理',
    label: '客户与跟进',
    pageIds: ['ADMIN-BIZ-004', 'ADMIN-BIZ-005'],
    fallbackOnlyWithoutUsers: true,
  },
  {
    key: 'biz-assets',
    group: '业务管理',
    label: '职业资料库',
    pageIds: ['ADMIN-BIZ-006'],
    fallbackOnlyWithoutUsers: true,
  },

  {
    key: 'finance-overview',
    group: '财务与对账',
    label: '财务总览',
    pageIds: ['ADMIN-FIN-001'],
    fallbackOnlyWithoutUsers: true,
  },
  {
    key: 'finance-ledger',
    group: '财务与对账',
    label: '流水与收款',
    pageIds: ['ADMIN-FIN-002', 'ADMIN-FIN-003'],
    fallbackOnlyWithoutUsers: true,
  },
  {
    key: 'finance-close',
    group: '财务与对账',
    label: '结算与对账',
    pageIds: ['ADMIN-FIN-004', 'ADMIN-FIN-005', 'ADMIN-FIN-006'],
    fallbackOnlyWithoutUsers: true,
  },

  {
    key: 'apps-overview',
    group: '多端产品',
    label: 'App统一管理',
    pageIds: ['ADMIN-APP-001'],
    keepLabel: true,
  },
  {
    key: 'apps-delivery',
    group: '多端产品',
    label: '版本与发布',
    pageIds: ['ADMIN-APP-003', 'ADMIN-APP-004'],
  },
  {
    key: 'apps-controls',
    group: '多端产品',
    label: '灰度与维护',
    pageIds: ['ADMIN-APP-005', 'ADMIN-APP-006'],
  },

  { key: 'ops-announcements', group: '产品运营', label: '公告管理', pageIds: ['ADMIN-OPS-001'] },
  {
    key: 'ops-messaging',
    group: '产品运营',
    label: '消息与订阅',
    pageIds: ['ADMIN-OPS-003', 'ADMIN-OPS-004'],
  },
  { key: 'ops-agreements', group: '产品运营', label: '协议与隐私政策', pageIds: ['ADMIN-OPS-005'] },

  {
    key: 'analytics-growth',
    group: '数据分析',
    label: '增长与留存',
    pageIds: ['ADMIN-DATA-001', 'ADMIN-DATA-002', 'ADMIN-DATA-003', 'ADMIN-DATA-006'],
  },
  {
    key: 'analytics-business',
    group: '数据分析',
    label: '业务分析',
    pageIds: ['ADMIN-DATA-004', 'ADMIN-DATA-005'],
  },

  {
    key: 'agent-hub',
    group: 'AI Agent Hub',
    label: 'AI Agent Hub',
    pageIds: [
      'ADMIN-AG-001',
      'ADMIN-AG-002',
      'ADMIN-AG-003',
      'ADMIN-AG-004',
      'ADMIN-AG-005',
      'ADMIN-AG-006',
      'ADMIN-AG-007',
      'ADMIN-AG-010',
      'ADMIN-AG-011',
    ],
  },

  { key: 'system-admins', group: '系统管理', label: '管理员列表', pageIds: ['ADMIN-SYS-001'] },
  {
    key: 'system-roles',
    group: '系统管理',
    label: '角色与权限',
    pageIds: ['ADMIN-SYS-003', 'ADMIN-SYS-004'],
  },
  {
    key: 'system-audit',
    group: '系统管理',
    label: '审计中心',
    pageIds: ['ADMIN-SYS-005', 'ADMIN-DASH-004', 'ADMIN-USER-011', 'ADMIN-BIZ-007', 'ADMIN-AG-009'],
  },
  {
    key: 'system-ops',
    group: '系统管理',
    label: '安全与运维',
    pageIds: ['ADMIN-SYS-006', 'ADMIN-SYS-007', 'ADMIN-DASH-003', 'ADMIN-SYS-008'],
  },
  {
    key: 'system-settings',
    group: '系统管理',
    label: '系统与渠道设置',
    pageIds: ['ADMIN-SYS-009', 'ADMIN-SYS-010', 'ADMIN-SYS-011', 'ADMIN-SYS-012'],
  },
]

export interface SidebarItem {
  key: string
  group: string
  label: string
  href: string
  iconId: string
  tabs: Page[]
}

export function buildSidebarGroups(navPages: readonly Page[]): Map<string, SidebarItem[]> {
  const byId = new Map(navPages.map((page) => [page.id, page]))
  const hasUsersList = byId.has('ADMIN-USER-001')
  const groups = new Map<string, SidebarItem[]>()
  for (const config of SIDEBAR_SECTIONS) {
    if (config.fallbackOnlyWithoutUsers && hasUsersList) continue
    const tabs = config.pageIds.map((id) => byId.get(id)).filter((page): page is Page => !!page)
    if (!tabs.length) continue
    const item: SidebarItem = {
      key: config.key,
      group: config.group,
      label: tabs.length === 1 && !config.keepLabel ? tabs[0].title : config.label,
      href: tabs[0].path,
      iconId: tabs[0].id,
      tabs,
    }
    const bucket = groups.get(config.group)
    if (bucket) bucket.push(item)
    else groups.set(config.group, [item])
  }
  return groups
}

export function findSectionForPage(pageId: string, navPages: readonly Page[]): SidebarItem | null {
  const config = SIDEBAR_SECTIONS.find((entry) => entry.pageIds.includes(pageId))
  if (!config) return null
  const byId = new Map(navPages.map((page) => [page.id, page]))
  const tabs = config.pageIds.map((id) => byId.get(id)).filter((page): page is Page => !!page)
  if (tabs.length <= 1) return null
  return {
    key: config.key,
    group: config.group,
    label: config.label,
    href: tabs[0].path,
    iconId: tabs[0].id,
    tabs,
  }
}
