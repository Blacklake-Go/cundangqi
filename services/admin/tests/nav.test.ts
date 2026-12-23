import { expect, it } from 'vitest'
import { allowed, grants, pages, roles } from '@cundangqi/admin-permissions'
import icons from '../apps/admin/src/design/icons.json'
import {
  SIDEBAR_SECTIONS,
  buildSidebarGroups,
  extendAllowedPages,
  findSectionForPage,
} from '../apps/admin/src/design/nav'

const glyphs: Record<string, string> = { ...icons, 'ADMIN-SYS-010': 'vpn_key', 'ADMIN-SYS-011': 'mail', 'ADMIN-SYS-012': 'sms' }

it('maps all 61 route menus plus social-auth, smtp and sms into 28 section definitions with BIZ/FIN folded into user detail', () => {
  expect(pages).toHaveLength(71)
  expect(SIDEBAR_SECTIONS).toHaveLength(28)
  expect(SIDEBAR_SECTIONS.filter((entry) => entry.group !== 'AI Agent Hub')).toHaveLength(27)
  expect(SIDEBAR_SECTIONS.filter((entry) => entry.fallbackOnlyWithoutUsers)).toHaveLength(6)

  const assigned = SIDEBAR_SECTIONS.flatMap((entry) => entry.pageIds)
  expect(new Set(assigned).size).toBe(assigned.length)

  const expectedMenuIds = [
    ...pages.filter((page) => page.permission && !page.path.includes('[')).map((page) => page.id),
    'ADMIN-SYS-010',
    'ADMIN-SYS-011',
    'ADMIN-SYS-012',
  ].sort()
  expect([...assigned].sort()).toEqual(expectedMenuIds)

  for (const id of assigned) {
    expect(glyphs[id], `missing glyph for ${id}`).toBeTruthy()
  }
})

it('hides BIZ/FIN from sidebar when users list is allowed, keeps fallback for finance auditor, and consolidates user items', () => {
  for (const role of roles) {
    const permitted = extendAllowedPages(pages.filter((page) => allowed(page, { roles: [role], permissions: grants[role] })))
    const menuPages = permitted.filter((page) => Object.hasOwn(glyphs, page.id))
    const groups = buildSidebarGroups(menuPages)
    const visibleItems = Array.from(groups.values()).flat()
    const reachableIds = new Set(visibleItems.flatMap((item) => item.tabs.map((tab) => tab.id)))
    const hasUsersList = menuPages.some((page) => page.id === 'ADMIN-USER-001')
    const expectedMenuIds = menuPages
      .filter((page) => !hasUsersList || (!page.id.startsWith('ADMIN-BIZ-') && !page.id.startsWith('ADMIN-FIN-')) || page.id === 'ADMIN-BIZ-007')
      .map((page) => page.id)

    expect(reachableIds).toEqual(new Set(expectedMenuIds))
    for (const item of visibleItems) {
      expect(item.href).toBe(item.tabs[0].path)
      expect(menuPages.some((page) => page.id === item.tabs[0].id)).toBe(true)
    }
    if (hasUsersList) {
      expect(groups.has('业务管理')).toBe(false)
      expect(groups.has('财务与对账')).toBe(false)
    }

    if (role === 'role_super_admin') {
      expect(visibleItems).toHaveLength(22)
      expect(Array.from(groups.keys())).toEqual([
        '工作台',
        '用户与账户',
        '多端产品',
        '产品运营',
        '数据分析',
        'AI Agent Hub',
        '系统管理',
      ])
      expect(groups.get('用户与账户')?.map((item) => item.key)).toEqual([
        'users-identity',
        'users-security',
        'users-reviews',
        'users-compliance',
        'users-tickets',
        'users-connections',
      ])
      expect(findSectionForPage('ADMIN-AG-001', menuPages)?.tabs).toHaveLength(9)
      const audit = findSectionForPage('ADMIN-DASH-004', menuPages)
      expect(audit?.label).toBe('审计中心')
      expect(audit?.tabs.map((tab) => tab.id)).toEqual([
        'ADMIN-SYS-005',
        'ADMIN-DASH-004',
        'ADMIN-USER-011',
        'ADMIN-BIZ-007',
        'ADMIN-AG-009',
      ])
      const settings = findSectionForPage('ADMIN-SYS-011', menuPages)
      expect(settings?.label).toBe('系统与渠道设置')
      expect(settings?.tabs.map((tab) => tab.id)).toEqual(['ADMIN-SYS-009', 'ADMIN-SYS-010', 'ADMIN-SYS-011', 'ADMIN-SYS-012'])
      expect(settings?.tabs.every((tab) => tab.stepUp)).toBe(true)
      expect(findSectionForPage('ADMIN-APP-006', menuPages)?.tabs.find((tab) => tab.id === 'ADMIN-APP-006')?.stepUp).toBe(true)
      expect(findSectionForPage('ADMIN-FIN-006', menuPages)?.tabs.find((tab) => tab.id === 'ADMIN-FIN-006')?.stepUp).toBe(true)
      expect(findSectionForPage('ADMIN-SYS-004', menuPages)?.tabs.find((tab) => tab.id === 'ADMIN-SYS-004')?.stepUp).toBe(true)
      expect(visibleItems.find((item) => item.key === 'apps-overview')?.label).toBe('App统一管理')
    }

    if (role === 'role_finance_auditor') {
      expect(findSectionForPage('ADMIN-BIZ-007', menuPages)).toBeNull()
      expect(visibleItems.find((item) => item.key === 'system-audit')?.href).toBe('/business/audit')
      expect(groups.has('财务与对账')).toBe(true)
      expect(groups.has('业务管理')).toBe(true)
    }

    if (role === 'role_support') {
      expect(groups.has('AI Agent Hub')).toBe(false)
      expect(groups.has('业务管理')).toBe(false)
      expect(groups.get('用户与账户')?.some((item) => item.key === 'users-tickets')).toBe(true)
      expect(groups.get('用户与账户')?.some((item) => item.key === 'users-connections')).toBe(true)
    }

    if (role === 'role_privacy_auditor') {
      expect(visibleItems.find((item) => item.key === 'users-security')?.href).toBe('/users/security')
      expect(findSectionForPage('ADMIN-USER-005', menuPages)).toBeNull()
    }

    for (const detailId of ['ADMIN-USER-002', 'ADMIN-BIZ-002', 'ADMIN-APP-002', 'ADMIN-OPS-002', 'ADMIN-SYS-002']) {
      expect(findSectionForPage(detailId, menuPages)).toBeNull()
    }
  }
})
