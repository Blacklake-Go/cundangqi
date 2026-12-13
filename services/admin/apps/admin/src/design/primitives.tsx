'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { AppTab, Result } from '@cundangqi/contracts'
import type { Page } from '@cundangqi/admin-permissions'

export interface DesignProps {
  disabledFilters?: Record<string, string>
  nativeSessionRevocation?: boolean
  page: Page
  allowedPages: readonly Page[]
  children: ReactNode
  actions?: ReactNode
  period?: string
  growth?: Result['growth']
  flagControls?: {
    rollout?: (row: Record<string, unknown>, percentage: number) => void
    rollback?: (row: Record<string, unknown>) => void
  }
  maintenanceAction?: (row: Record<string, unknown>, active: boolean) => void
  appDetails?: {
    tab: AppTab
    preview: Result['appPreview']
    pending: boolean
    selectTab: (tab: AppTab) => void
  }
  metrics?: Record<string, string | number>
  total?: number
  onReset?: () => void
  onExport?: () => void
  onEditAnnouncement?: (record: Record<string, unknown>) => void
  summary?: Record<string, unknown>
  rows?: readonly Record<string, unknown>[]
  recentUsers?: readonly Record<string, unknown>[]
  adminName: string
  role: string
  onLogout: () => void
  onRefresh?: () => void
  onFilter?: (label: string) => void
  activeFilter?: string
}

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <span className="material-symbols-outlined shrink-0" style={{ fontSize: size }} aria-hidden="true">
      {name}
    </span>
  )
}

const themeKey = 'cdq.admin.theme'
function theme() {
  try {
    const saved = window.localStorage.getItem(themeKey)
    if (saved === 'dark' || saved === 'light') return saved
  } catch {
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function subscribe(notify: () => void) {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  media.addEventListener('change', notify)
  window.addEventListener('storage', notify)
  window.addEventListener(themeKey, notify)
  return () => {
    media.removeEventListener('change', notify)
    window.removeEventListener('storage', notify)
    window.removeEventListener(themeKey, notify)
  }
}

export function ThemeToggle({ compact = true }: { compact?: boolean }) {
  const current = useSyncExternalStore(subscribe, theme, () => 'light')
  const next = current === 'dark' ? 'light' : 'dark'
  useEffect(() => {
    document.documentElement.classList.toggle('dark', current === 'dark')
  }, [current])
  function change(value: string) {
    document.documentElement.classList.toggle('dark', value === 'dark')
    try {
      window.localStorage.setItem(themeKey, value)
    } catch {
      /* Private browsing may disable storage. */
    }
    window.dispatchEvent(new Event(themeKey))
  }
  const modes = { light: '浅色', dark: '深色' }
  if (compact)
    return (
      <button
        type="button"
        onClick={() => change(next)}
        aria-label={`切换至${modes[next]}模式`}
        className="shrink-0 h-9 inline-flex items-center gap-1.5 px-2.5 rounded border border-border bg-surface hover:bg-surface-container-low text-on-surface-variant hover:text-on-surface transition-colors duration-state-change whitespace-nowrap"
      >
        <Icon name={next + '_mode'} />
        <span className="font-label text-label-md hidden sm:inline">{modes[next]}</span>
      </button>
    )
  return (
    <div
      role="group"
      aria-label="主题模式切换"
      className="inline-flex items-center p-0.5 rounded border border-border bg-surface-container-low shrink-0"
    >
      {Object.entries(modes).map(([mode, label]) => (
        <button
          key={mode}
          type="button"
          aria-label={label}
          aria-pressed={current === mode}
          onClick={() => change(mode)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-label-md font-label transition-colors duration-state-change whitespace-nowrap ${current === mode ? 'bg-primary text-on-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}`}
        >
          <Icon name={mode + '_mode'} size={16} />
          <span className="hidden sm:inline">{label}</span>
        </button>
      ))}
    </div>
  )
}

export function TableScroller({ children }: { children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [{ max, pos }, setScroll] = useState({ max: 0, pos: 0 })
  useEffect(() => {
    const element = scroller.current
    if (!element) return
    function sync() {
      if (element)
        setScroll({
          max: Math.max(0, element.scrollWidth - element.clientWidth),
          pos: Math.round(element.scrollLeft),
        })
    }
    const observer = new ResizeObserver(sync)
    observer.observe(element)
    if (element.firstElementChild) observer.observe(element.firstElementChild)
    element.addEventListener('scroll', sync)
    sync()
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', sync)
    }
  }, [children])
  function move(to: number) {
    if (scroller.current) scroller.current.scrollLeft = to
  }
  return (
    <div className="cdq-table-scroll-host min-w-0" tabIndex={-1}>
      <div
        ref={scroller}
        tabIndex={max ? 0 : undefined}
        aria-label={max ? '横向滚动表格' : undefined}
        className={`overflow-x-auto ${pos > 0 ? 'cdq-can-scroll-left' : ''} ${pos < max ? 'cdq-can-scroll-right' : ''}`}
      >
        {children}
      </div>
      {max > 0 && (
        <div className="cdq-table-scroll-bar">
          <div className="cdq-table-scroll-controls">
            <button
              className="cdq-scroll-btn"
              type="button"
              aria-label="向左滚动"
              disabled={pos <= 0}
              onClick={() => move(pos - 240)}
            >
              <Icon name="chevron_left" />
            </button>
            <input
              className="cdq-scroll-range"
              type="range"
              aria-label="表格横向位置"
              min={0}
              max={max}
              value={pos}
              onChange={(e) => move(e.currentTarget.valueAsNumber)}
            />
            <button
              className="cdq-scroll-btn"
              type="button"
              aria-label="向右滚动"
              disabled={pos >= max}
              onClick={() => move(pos + 240)}
            >
              <Icon name="chevron_right" />
            </button>
            <span className="cdq-scroll-pct">{Math.round((pos / max) * 100)}%</span>
          </div>
        </div>
      )}
    </div>
  )
}
