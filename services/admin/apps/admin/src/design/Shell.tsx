/// <reference types="next/image-types/global" />
'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { listHref, listSearch } from '../list-state'
import { Fragment, useState, useRef, useEffect, type ReactNode } from 'react'
import type { Page } from '@cundangqi/admin-permissions'
import logo from './logo-128.webp'
import { prototype } from './metadata'
import icons from './icons.json'
import { buildSidebarGroups, extendAllowedPages, findSectionForPage, type SidebarItem } from './nav'
import { formatRole, Icon, ThemeToggle, type DesignProps } from './primitives'

const glyphs: Record<string, string> = { ...icons, 'ADMIN-SYS-010': 'vpn_key', 'ADMIN-SYS-011': 'mail', 'ADMIN-SYS-012': 'sms' }
const groupName = (name: string) =>
  name === '多端产品' ? 'App管理' : name === '用户与账户' ? '用户管理' : name
const button =
  'inline-flex items-center justify-center gap-1.5 rounded text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change whitespace-nowrap'
const borderButton = button + ' h-9 border border-border bg-surface'
const env = process.env.NEXT_PUBLIC_ADMIN_ENV
const environment =
  env === 'PROD'
    ? ['PROD 生产环境', 'bg-danger-container text-on-danger-container border-danger', 'bg-danger']
    : env === 'STAGING'
      ? ['STAGING 预发环境', 'bg-warning-container text-on-warning-container border-warning', 'bg-warning']
      : env === 'DEV'
        ? ['DEV 开发环境', 'bg-info-container text-on-info-container border-info', 'bg-info']
        : ['环境未标注', 'bg-surface-container text-on-surface-variant border-border', 'bg-on-surface-variant']

function Group({
  name,
  items,
  active,
  activePath,
  hasAppDetail,
  compact,
}: {
  name: string
  items: SidebarItem[]
  active: string
  activePath: string
  hasAppDetail: boolean
  compact: boolean
}) {
  const [open, setOpen] = useState(true)
  const selected = items.some((item) => item.tabs.some((tab) => tab.id === active))
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (!selected) return
    setOpen(true)
    list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }, [active, selected])
  return (
    <div className="nav-group">
      {!compact && (
        <button
          type="button"
          className="w-full flex items-center justify-between px-2 py-1 text-on-surface-variant hover:text-on-surface whitespace-nowrap"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="font-label text-label-sm uppercase tracking-wider">{groupName(name)}</span>
          <Icon name={open ? 'expand_more' : 'chevron_right'} size={16} />
        </button>
      )}
      <ul
        ref={list}
        hidden={!open && !compact}
        aria-label={groupName(name)}
        className="mt-1 flex flex-col gap-0.5"
      >
        {items.map((item) => {
          const isAppRoot = item.key === 'apps-overview'
          const itemSelected =
            (item.tabs.some((tab) => tab.id === active) && !(isAppRoot && activePath !== '/apps')) ||
            (isAppRoot && activePath === '/apps')
          return (
            <Fragment key={item.key}>
              <li>
                <Link
                  prefetch={false}
                  href={item.href}
                  aria-current={itemSelected ? 'page' : undefined}
                  aria-label={item.label}
                  title={item.label}
                  className={`flex items-center gap-2.5 px-2.5 py-2 rounded transition-colors duration-state-change ${itemSelected ? 'bg-primary-light text-primary font-semibold' : 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}`}
                >
                  <Icon name={glyphs[item.iconId]} />
                  {!compact && <span className="text-body-sm truncate">{item.label}</span>}
                </Link>
              </li>
              {isAppRoot && hasAppDetail && [
              ['/apps/mini_program', '小程序管理', 'chat'],
              ['/apps/ios', 'iOS管理', 'phone_iphone'],
              ['/apps/android', '安卓管理', 'android'],
            ].map(([href, label, icon]) => {
              const sharePath = '/apps/mini_program?appTab=sharing'
              const isShare = activePath === sharePath
              const selected = activePath === href || (href === '/apps/mini_program' && isShare)
              return (
                <li key={href}>
                  <Link
                    prefetch={false}
                    href={href}
                    aria-current={selected && !isShare ? 'page' : undefined}
                    aria-label={label}
                    title={label}
                    className={`flex items-center gap-2.5 px-2.5 py-2 rounded transition-colors duration-state-change ${selected && !isShare ? 'bg-primary-light text-primary font-semibold' : 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}`}
                  >
                    <Icon name={icon} />
                    {!compact && <span className="text-body-sm truncate">{label}</span>}
                  </Link>
                  {href === '/apps/mini_program' && (
                    <ul
                      className={compact ? 'mt-0.5' : 'ml-3 border-l border-border pl-2'}
                      aria-label="小程序管理页面"
                    >
                      <li>
                        <Link
                          prefetch={false}
                          href={sharePath}
                          aria-current={isShare ? 'page' : undefined}
                          aria-label="分享封面管理"
                          title="分享封面管理"
                          className={`flex items-center gap-2 rounded text-body-sm transition-colors duration-state-change ${compact ? 'px-2.5 py-2' : 'px-2 py-1.5'} ${isShare ? 'bg-primary-light text-primary font-semibold' : 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}`}
                        >
                          <Icon name="photo_library" size={16} />
                          {!compact && <span className="truncate">分享封面管理</span>}
                        </Link>
                      </li>
                    </ul>
                  )}
                </li>
              )
            })}
            </Fragment>
          )
        })}
      </ul>
    </div>
  )
}

export function SectionTabs({ page, allowedPages }: { page: Page; allowedPages: readonly Page[] }) {
  const section = findSectionForPage(page.id, extendAllowedPages(allowedPages))
  if (!section) return null
  return (
    <nav
      className="flex gap-5 rounded-lg bg-surface border border-border px-5 overflow-x-auto shrink-0"
      aria-label={section.label + '导航'}
    >
      {section.tabs.map((tab) => {
        const current = tab.id === page.id
        return (
          <Link
            key={tab.id}
            prefetch={false}
            href={tab.path}
            aria-current={current ? 'page' : undefined}
            className={`py-3 border-b-2 text-label-lg whitespace-nowrap shrink-0 transition-colors duration-state-change ${current ? 'text-primary border-primary font-semibold' : 'border-transparent text-on-surface-variant hover:text-on-surface'}`}
          >
            {tab.title}
          </Link>
        )
      })}
    </nav>
  )
}

function PagePicker({ pages, quick, close }: { pages: Page[]; quick: boolean; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null)
  const [term, setTerm] = useState('')
  useEffect(() => {
    modal.current?.showModal()
  }, [])
  const filtered = pages.filter((p) =>
    [p.id, p.path, p.title, p.group].join(' ').toLowerCase().includes(term.toLowerCase().trim()),
  )
  return (
    <dialog
      ref={modal}
      onClose={close}
      aria-label={quick ? '快捷操作' : '全局搜索'}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      className="w-[520px] max-w-[95vw] rounded-lg bg-surface text-on-surface border border-border shadow-xl backdrop:bg-black/25"
    >
      <div>
        <header className="p-4 border-b border-border flex gap-3 items-center">
          {quick ? (
            <h2 className="text-title-lg flex-1">快捷操作</h2>
          ) : (
            <>
              <Icon name="search" />
              <input
                autoFocus
                className="rounded flex-1 border-border bg-surface-container-low text-body-md"
                placeholder="检索页面名称、路径、Page ID"
                aria-label="搜索页面"
                type="search"
                value={term}
                onChange={(e) => setTerm(e.currentTarget.value)}
              />
            </>
          )}
          <button className={button + ' w-8 h-8'} onClick={close} aria-label="关闭">
            <Icon name="close" />
          </button>
        </header>
        <div className="max-h-[55vh] overflow-y-auto p-2">
          {filtered.map((item) => (
            <Link
              key={item.id}
              onClick={close}
              prefetch={false}
              href={item.path}
              className="flex items-center px-3 py-2.5 gap-3 text-body-md hover:bg-primary-light hover:text-primary rounded"
            >
              <Icon name={glyphs[item.id]} />
              {item.title}
              <span className="ml-auto text-mono-sm font-mono text-on-surface-variant">{item.id}</span>
            </Link>
          ))}
          {!filtered.length && (
            <p className="p-8 text-body-sm text-center text-on-surface-variant">暂无匹配页面</p>
          )}
        </div>
      </div>
    </dialog>
  )
}

type ShellProps = Pick<
  DesignProps,
  'page' | 'allowedPages' | 'adminName' | 'role' | 'onLogout' | 'onRefresh' | 'actions' | 'summary'
> & { children: ReactNode }

export function Shell({
  page,
  allowedPages,
  adminName,
  role,
  onLogout,
  onRefresh,
  children,
  actions,
  summary,
}: ShellProps) {
  const [compact, setCompact] = useState(false)
  const [picker, setPicker] = useState<'quick' | 'all' | null>(null)
  const pathname = usePathname()
  const extendedPages = extendAllowedPages(allowedPages)
  const pages = extendedPages.filter((p) => Object.hasOwn(glyphs, p.id))
  const groups = buildSidebarGroups(pages)
  const parentPage = page.path.includes('[')
    ? pages.find((p) => p.path === page.path.slice(0, page.path.lastIndexOf('/')))
    : undefined
  const appName = page.id === 'ADMIN-APP-002' && summary?.应用名称
  const appTitle =
    page.id === 'ADMIN-APP-002'
      ? ({ '/apps/mini_program': '小程序管理', '/apps/ios': 'iOS管理', '/apps/android': '安卓管理' }[pathname] ?? page.title)
      : page.title
  const pageTitle = typeof appName === 'string' ? appTitle + ' · ' + appName : appTitle
  const dashboard = page.id === 'ADMIN-DASH-001'
  const workspace = dashboard || page.id === 'ADMIN-DASH-002'
  const source = prototype(page.id)
  const agentHome =
    page.id.startsWith('ADMIN-AG-') &&
    page.id !== 'ADMIN-AG-001' &&
    pages.find((p) => p.id === 'ADMIN-AG-001')
  const backLink = source?.links.find((link) => link.icon === 'arrow_back')
  const backTarget = parentPage || pages.find((p) => p.id === backLink?.to)
  const params = useSearchParams()
  const activePath = pathname + (params.get('appTab') ? '?appTab=' + params.get('appTab') : '')
  const backHref =
    backTarget &&
    listHref(backTarget.path, listSearch(new URLSearchParams(parentPage ? (params.get('from') ?? '') : '')))
  const contextual = source?.links
    .filter((link) => link.icon !== 'arrow_back')
    .map((link) => {
      const target = pages.find((p) => p.id === link.to)
      if (!target) return null
      return (
        <Link
          key={target.id}
          href={target.path}
          prefetch={false}
          className={link.style + ' hidden lg:inline-flex'}
        >
          <Icon name={link.icon} />
          <span className="font-label text-label-lg">{link.label}</span>
        </Link>
      )
    })
  const immutable =
    page.id === 'ADMIN-FIN-002'
      ? '不可变账本 · 默认只读'
      : page.id === 'ADMIN-BIZ-002'
        ? '只读监管模式'
        : undefined

  const tasks = pages.find((p) => p.id === 'ADMIN-DASH-002')
  const shortcuts = pages.filter((p) =>
    [
      'ADMIN-DASH-002',
      'ADMIN-USER-001',
      'ADMIN-FIN-005',
      'ADMIN-APP-005',
      'ADMIN-OPS-001',
      'ADMIN-AG-001',
      'ADMIN-SYS-005',
    ].includes(p.id),
  )
  const roleTitle = formatRole(role)

  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        setPicker('all')
      }
    }
    function compactScreen() {
      if (window.innerWidth < 1024) setCompact(true)
    }
    compactScreen()
    window.addEventListener('keydown', keydown)
    window.addEventListener('resize', compactScreen)
    return () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('resize', compactScreen)
    }
  }, [])
  return (
    <div className="flex min-h-screen bg-background text-on-background font-body antialiased">
      <aside
        id="sidebar"
        className={`cdq-sidebar sticky top-0 h-screen shrink-0 bg-surface border-r border-border flex flex-col transition-[width] duration-surface-enter ${compact ? 'is-compact w-[72px]' : 'w-[240px]'}`}
      >
        <div
          className={`h-16 px-4 border-b border-border flex items-center gap-2 shrink-0 ${compact ? 'justify-center' : 'justify-between'}`}
        >
          {!compact && (
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={logo.src}
                width={32}
                height={32}
                alt="存档期 Logo"
                className="w-8 h-8 rounded object-cover shrink-0"
              />
              <div className="min-w-0">
                <div className="font-title text-title-md text-on-surface leading-tight truncate">
                  存档期 Admin
                </div>
                <div className="font-label text-label-sm text-on-surface-variant truncate">
                  Unified Console
                </div>
              </div>
            </div>
          )}
          <button
            id="sidebar-toggle"
            type="button"
            onClick={() => setCompact(!compact)}
            aria-expanded={!compact}
            aria-label={compact ? '展开侧边栏' : '折叠侧边栏'}
            className={button + ' w-7 h-7'}
          >
            <Icon name={compact ? 'chevron_right' : 'chevron_left'} />
          </button>
        </div>
        <nav aria-label="主导航" className="flex-1 overflow-y-auto px-3 py-4 flex flex-col gap-4">
          {Array.from(groups, ([name, items]) => (
            <Group
              key={name}
              name={name}
              items={items}
              active={page.id === 'ADMIN-APP-002' ? '' : parentPage?.id ?? page.id}
              activePath={activePath}
              hasAppDetail={extendedPages.some((candidate) => candidate.id === 'ADMIN-APP-002')}
              compact={compact}
            />
          ))}
        </nav>
        <div className="p-3 border-t border-border bg-surface-container-low shrink-0">
          <div className={`flex items-center justify-center ${compact ? 'flex-col gap-2' : 'gap-2.5'}`}>
            {!compact && (
              <>
                <span className="w-8 h-8 flex items-center justify-center bg-primary-light text-primary text-title-md rounded-full border border-border shrink-0">
                  {Array.from(adminName)[0]}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-label text-label-lg text-on-surface truncate" title={adminName}>
                    {adminName}
                  </div>
                  <div
                    className="font-label text-label-sm text-on-surface-variant truncate"
                    title={roleTitle}
                  >
                    {roleTitle}
                  </div>
                </div>
              </>
            )}
            <Link
              href="/look-login?change=1"
              className={button + ' w-8 h-8'}
              aria-label="修改密码"
              title="修改密码"
            >
              <Icon name="lock" />
            </Link>
            <button
              type="button"
              className={button + ' w-8 h-8'}
              onClick={onLogout}
              aria-label="退出 / 切换账号"
              title="退出 / 切换账号"
            >
              <Icon name="logout" />
            </button>
          </div>
        </div>
        {!compact && (
          <button
            type="button"
            aria-label="收起导航"
            className="cdq-backdrop lg:hidden"
            onClick={() => setCompact(true)}
          />
        )}
      </aside>
      <div className="cdq-workspace flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-surface border-b border-border px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 max-w-full sticky top-0 z-20 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {backTarget && (
              <Link
                prefetch={false}
                href={backHref!}
                className={backLink?.style ?? button}
                aria-label={backLink?.label ?? '返回' + backTarget.title}
              >
                <Icon name="arrow_back" size={16} />
                <span className="hidden lg:inline">{backLink?.label ?? '返回' + backTarget.title}</span>
              </Link>
            )}
            {!parentPage && (
              <>
                {agentHome ? (
                  <Link
                    prefetch={false}
                    href={agentHome.path}
                    className="font-body text-body-sm text-on-surface-variant hover:text-primary hidden md:inline whitespace-nowrap"
                  >
                    {page.group}
                  </Link>
                ) : (
                  <span className="font-body text-body-sm text-on-surface-variant hidden md:inline whitespace-nowrap">
                    {groupName(page.group)}
                  </span>
                )}
                <span className="text-on-surface-variant hidden md:inline">/</span>
              </>
            )}
            <span
              className={
                'font-title text-title-md text-on-surface truncate' + (workspace ? ' hidden sm:inline' : '')
              }
              title={pageTitle}
            >
              {pageTitle}
            </span>
            <span className="hidden lg:inline-flex items-center px-2 py-0.5 rounded bg-surface-container text-on-surface-variant ml-2 whitespace-nowrap">
              <span className="font-mono text-mono-sm">
                {page.id}
                {source?.um ? ' · UM-' + page.id.slice(-3) : ''}
              </span>
            </span>
            {source?.inlineTheme && <ThemeToggle />}
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {workspace && (
              <button
                type="button"
                onClick={() => setPicker('all')}
                aria-label="全局搜索"
                className="flex items-center justify-center lg:justify-between gap-2 h-9 w-9 lg:w-32 xl:w-44 min-[1400px]:w-64 px-0 lg:px-3 py-1.5 rounded border border-border bg-surface-container-low hover:bg-surface text-on-surface-variant whitespace-nowrap"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Icon name="search" />
                  <span className="font-body text-body-sm truncate hidden lg:inline">全局搜索...</span>
                </span>
                <kbd className="px-1.5 py-0.5 rounded bg-surface border border-border font-mono text-label-sm shrink-0 hidden xl:inline">
                  ⌘K
                </kbd>
              </button>
            )}
            {page.id.startsWith('ADMIN-USER-') && contextual}
            {immutable ? (
              <span className="px-2.5 py-1 rounded bg-surface-container text-on-surface-variant text-label-sm hidden sm:inline">
                {immutable}
              </span>
            ) : (
              <span
                role="status"
                className={`shrink-0 hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border whitespace-nowrap ${environment[1]}`}
              >
                <span className={'w-2 h-2 rounded-full shrink-0 ' + environment[2]} />
                <span className="font-label text-label-sm">{environment[0]}</span>
              </span>
            )}
            {page.id === 'ADMIN-AG-001' && contextual}
            {page.id === 'ADMIN-DASH-003' && onRefresh && (
              <button type="button" onClick={onRefresh} className={borderButton + ' px-3 text-label-lg'}>
                <Icon name="refresh" />
                刷新探测
              </button>
            )}
            {actions}
            {workspace && (
              <>
                {dashboard && (
                  <span
                    className="hidden xl:block px-2.5 py-1.5 rounded border border-border bg-surface text-body-sm text-on-surface max-w-[132px] truncate"
                    title={roleTitle}
                  >
                    {roleTitle}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setPicker('quick')}
                  className={borderButton + ' w-9 lg:w-auto px-0 lg:px-3'}
                  aria-label="快捷操作"
                >
                  <Icon name="add" />
                  <span className="hidden lg:inline font-label text-label-lg">快捷操作</span>
                </button>
              </>
            )}
            {!source?.inlineTheme && <ThemeToggle compact={!dashboard} />}
            {workspace && tasks && (
              <Link
                prefetch={false}
                className={borderButton + ' w-9'}
                href={tasks.path}
                aria-label="通知中心"
                title="待处理事项"
              >
                <Icon name="notifications" />
              </Link>
            )}
          </div>
        </header>
        {children}
      </div>
      {picker && (
        <PagePicker
          pages={picker === 'quick' ? shortcuts : pages}
          quick={picker === 'quick'}
          close={() => setPicker(null)}
        />
      )}
    </div>
  )
}
