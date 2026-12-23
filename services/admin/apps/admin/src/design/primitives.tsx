'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { AppShareCovers, AppTab, MacClientAssetUpload, MacClientConfig, Result } from '@cundangqi/contracts'
import type { Page } from '@cundangqi/admin-permissions'

export const dashboardChannels = [
  ['', '全部平台'],
  ['wechat_miniprogram', '微信小程序'],
  ['web', 'Web'],
  ['ios', 'iOS'],
  ['android', 'Android'],
] as const

const readablePlatforms: Record<string, string> = {
  mini_program: '微信小程序',
  wechat: '微信小程序',
  wechat_miniprogram: '微信小程序',
  web: 'Web 用户端',
  ios: 'iOS App',
  android: 'Android App',
  admin: '存档期 Admin',
}

export function formatPlatform(value: unknown, emptyLabel = '—'): string {
  if (typeof value !== 'string' || !value.trim()) return emptyLabel
  return readablePlatforms[value.trim()] ?? value
}

const userStatusInfo: Record<string, { label: string; className: string }> = {
  active: { label: '正常', className: 'bg-success-container text-on-success-container' },
  disabled: { label: '已禁用', className: 'bg-danger-container text-on-danger-container' },
  deleting: { label: '注销冷静期', className: 'bg-warning-container text-on-warning-container' },
  deleted: { label: '已注销', className: 'bg-surface-container text-on-surface-variant' },
}

export function formatUserStatus(value: unknown): { label: string; className: string } {
  const key = typeof value === 'string' ? value.trim() : ''
  return (
    userStatusInfo[key] ?? {
      label: key || '—',
      className: 'bg-surface-container text-on-surface-variant',
    }
  )
}

export type StatusBadgeInfo = { label: string; className: string }

const roleLabels: Record<string, string> = {
  role_super_admin: '超级管理员',
  role_product_admin: '产品管理员',
  role_operations: '运营专员',
  role_support: '客服支持',
  role_finance_auditor: '财务审计员',
  role_devops: '研发运维',
  role_privacy_auditor: '隐私合规审计员',
  role_readonly_auditor: '只读审计员',
}

export function formatRole(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '—'
  return value
    .split(/\s*\/\s*/)
    .map((part) => roleLabels[part.trim()] ?? part.trim())
    .join(' / ')
}

const moduleLabels: Record<string, string> = {
  dashboard: '工作台',
  users: '用户管理',
  sessions: '会话管理',
  security: '账户安全',
  privacy: '隐私与合规',
  schedules: '档期管理',
  todos: '待办管理',
  clients: '客户管理',
  followups: '商务跟进',
  assets: '职业资料库',
  biz_audit: '业务审计',
  finance: '财务与对账',
  apps: '多端应用',
  versions: '版本管理',
  releases: '发布管理',
  flags: '灰度开关',
  maintenance: '维护模式',
  ops: '产品运营',
  agreements: '协议与隐私政策',
  tickets: '用户工单',
  analytics: '数据分析',
  analytics_finance: '财务分析',
  admins: '管理员账号',
  roles: '角色与权限',
  audit: '审计中心',
  sys_security: '系统安全',
  monitoring: '系统监控',
  backups: '备份管理',
  settings: '系统与渠道设置',
  agent_hub: 'AI Agent Hub',
  agent_audit: 'AI 调用审计',
  auth: '认证',
  AdminAuthController: '管理员认证',
  ConsoleController: '控制台',
  SocialAuthAdminController: '社交登录设置',
  SmtpAdminController: '邮件设置',
  SmsAdminController: '短信设置',
  MacClientConfigController: 'Mac 客户端配置',
  AppShareCoversController: '分享封面设置',
  SupportTicketAssetsController: '工单附件',
}

const moduleDescriptions: Record<string, string> = {
  dashboard: '总览仪表盘、待处理事项与健康概览',
  users: '用户列表、详情档案、身份绑定与脱敏导出',
  sessions: '登录设备/会话查询与单端或全端下线',
  security: '安全事件、风险审核、禁用/恢复与身份合并',
  privacy: '隐私数据请求、账号注销复核与导出审批',
  schedules: '档期列表、详情与状态查阅',
  todos: '用户待办任务只读查阅',
  clients: '用户关联客户列表查阅',
  followups: '商务跟进记录与转化状态查阅',
  assets: '职业资料库元数据与授权脱敏调阅',
  biz_audit: '用户侧业务操作审计日志查阅',
  finance: '财务总览、流水、收款、结算与对账差异处理',
  apps: '多端应用配置、分享封面与 Mac 客户端配置',
  versions: '多端版本号登记与最低版本限制',
  releases: '人工发布登记与回滚审批',
  flags: '功能开关、灰度比例与回滚策略',
  maintenance: '多端维护模式启停与公告配置',
  ops: '公告发布、消息通知与微信订阅模板',
  agreements: '用户协议与隐私政策版本管理及审批',
  tickets: '用户反馈工单认领、回复与关闭',
  analytics: '增长留存、多端分布与业务分析报表',
  analytics_finance: '财务维度统计与分析报表',
  admins: '管理员账号列表、新增、角色与状态变更',
  roles: '角色清单、权限矩阵查询与权限变更审批',
  audit: '全局管理员审计日志查询与导出',
  sys_security: '登录安全事件与系统级访问审计',
  monitoring: '服务运行状态、队列与资源监控',
  backups: '数据库备份快照查看与恢复审批',
  settings: '系统基础设置、第三方登录、邮件与短信配置',
  agent_hub: 'AI 平台、MCP 服务、工具、技能与 OAuth 连接管理',
  agent_audit: 'AI 工具调用审计日志查询与导出',
}

export const permissionActionLabels: Record<string, string> = {
  view: '查看',
  create: '创建',
  edit: '编辑',
  disable: '禁用',
  export: '导出',
  approve: '审批',
  decrypt_sensitive: '敏感调阅',
}

export function formatModule(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '—'
  const key = value.trim()
  return moduleLabels[key] ?? key
}

export function formatModuleDescription(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  return moduleDescriptions[value.trim()]
}

export function formatPermission(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '—'
  const key = value.trim()
  const parts = key.split(':')
  if (parts.length !== 2) return key
  const [mod, act] = parts
  const modName = moduleLabels[mod]
  const actName = permissionActionLabels[act]
  if (!modName && !actName) return key
  return `${modName ?? mod} · ${actName ?? act}（${key}）`
}

const toneSuccess = 'bg-success-container text-on-success-container'
const toneWarning = 'bg-warning-container text-on-warning-container'
const toneDanger = 'bg-danger-container text-on-danger-container'
const toneInfo = 'bg-info-container text-on-info-container'
const toneNeutral = 'bg-surface-container text-on-surface-variant'

const generalStatuses: Record<string, StatusBadgeInfo> = {
  pending: { label: '待处理', className: toneWarning },
  open: { label: '待处理', className: toneWarning },
  assigned: { label: '处理中', className: toneInfo },
  queued: { label: '排队中', className: toneInfo },
  pending_enrollment: { label: '待绑定 MFA', className: toneWarning },
  pending_verification: { label: '待验证', className: toneWarning },
  awaiting_audit: { label: '执行回执待核验', className: toneWarning },
  reauthorize: { label: '需重新授权', className: toneWarning },
  cooldown: { label: '冷静期', className: toneWarning },
  cooldown_elapsed: { label: '冷静期届满', className: toneDanger },
  deleting: { label: '注销冷静期', className: toneWarning },
  deleted: { label: '已注销', className: toneNeutral },
  approved: { label: '已批准', className: toneSuccess },
  rejected: { label: '已驳回', className: toneDanger },
  resolved: { label: '已处理', className: toneSuccess },
  closed: { label: '已关闭', className: toneNeutral },
  merged: { label: '已合并', className: toneSuccess },
  ready: { label: '可下载', className: toneSuccess },
  downloaded: { label: '已下载', className: toneInfo },
  draft: { label: '草稿', className: toneNeutral },
  scheduled: { label: '待生效', className: toneInfo },
  published: { label: '已发布', className: toneSuccess },
  withdrawn: { label: '已撤回', className: toneNeutral },
  active: { label: '启用', className: toneSuccess },
  archived: { label: '已归档', className: toneNeutral },
  disabled: { label: '已禁用', className: toneDanger },
  revoked: { label: '已吊销', className: toneDanger },
  expired: { label: '已过期', className: toneNeutral },
  unbound: { label: '未绑定', className: toneNeutral },
  verified: { label: '已验证', className: toneSuccess },
  unverified: { label: '未验证', className: toneWarning },
  offline: { label: '已下线', className: toneNeutral },
  delivered: { label: '已送达', className: toneSuccess },
  sent: { label: '已发送', className: toneSuccess },
  success: { label: '成功', className: toneSuccess },
  failure: { label: '失败', className: toneDanger },
  failed: { label: '失败', className: toneDanger },
  denied: { label: '已拒绝', className: toneDanger },
  schema_validated: { label: '校验通过', className: toneSuccess },
  recorded: { label: '已记录', className: toneNeutral },
  unpaid: { label: '待收款', className: toneWarning },
  partial: { label: '部分结算', className: toneInfo },
  paid: { label: '已结清', className: toneSuccess },
  settled: { label: '已结清', className: toneSuccess },
  overdue: { label: '逾期', className: toneDanger },
  discrepancy: { label: '待核对', className: toneDanger },
  confirmed: { label: '已确认', className: toneSuccess },
  completed: { label: '已完成', className: toneSuccess },
  cancelled: { label: '已取消', className: toneNeutral },
  todo: { label: '待办', className: toneWarning },
  doing: { label: '进行中', className: toneInfo },
  done: { label: '已完成', className: toneSuccess },
  lead: { label: '线索', className: toneInfo },
  contacted: { label: '已联系', className: toneInfo },
  quoted: { label: '已报价', className: toneWarning },
  converted: { label: '已转化', className: toneSuccess },
  public: { label: '公开', className: toneSuccess },
  private: { label: '仅自己', className: toneNeutral },
  // Existing Chinese statuses for consistent badge colors
  已拦截: { label: '已拦截', className: toneDanger },
  已记录: { label: '已记录', className: toneNeutral },
  已确认: { label: '已确认', className: toneSuccess },
  待核对: { label: '待核对', className: toneDanger },
  待收款: { label: '待收款', className: toneWarning },
  部分结算: { label: '部分结算', className: toneInfo },
  已结清: { label: '已结清', className: toneSuccess },
  逾期: { label: '逾期', className: toneDanger },
  已取消: { label: '已取消', className: toneNeutral },
  查询正常: { label: '查询正常', className: toneSuccess },
  会话服务正常: { label: '会话服务正常', className: toneSuccess },
  已验证快照: { label: '已验证快照', className: toneSuccess },
  待验证快照: { label: '待验证快照', className: toneWarning },
  待登录: { label: '待登录', className: toneWarning },
  只读恢复中: { label: '只读恢复中', className: toneWarning },
  未接入监控: { label: '未接入监控', className: toneNeutral },
  暂无登记快照: { label: '暂无登记快照', className: toneNeutral },
  未连接微信网关: { label: '未连接微信网关', className: toneNeutral },
}

const scopedStatuses: Record<string, Record<string, StatusBadgeInfo>> = {
  'USER-001': userStatusInfo,
  'USER-003': { active: { label: '已绑定', className: toneSuccess }, unbound: { label: '未绑定', className: toneNeutral } },
  'USER-004': {
    active: { label: '活跃中', className: toneSuccess },
    expired: { label: '已过期', className: toneNeutral },
    revoked: { label: '已吊销', className: toneDanger },
  },
  'USER-007': {
    cooldown: { label: '冷静期', className: toneWarning },
    cooldown_elapsed: { label: '冷静期届满', className: toneDanger },
  },
  'USER-009': {
    pending: { label: '待复核', className: toneWarning },
    approved: { label: '已批准', className: toneSuccess },
    rejected: { label: '已拒绝', className: toneDanger },
    awaiting_audit: { label: '执行回执待核验', className: toneWarning },
  },
  'BIZ-001': {
    pending: { label: '待确认', className: toneWarning },
    confirmed: { label: '已确认', className: toneInfo },
    completed: { label: '已完成', className: toneSuccess },
    cancelled: { label: '已取消', className: toneNeutral },
  },
  'BIZ-004': {
    active: { label: '有效', className: toneSuccess },
    archived: { label: '已归档', className: toneNeutral },
  },
  'SYS-001': {
    active: { label: '正常', className: toneSuccess },
    disabled: { label: '已禁用', className: toneDanger },
    pending_enrollment: { label: '待绑定 MFA', className: toneWarning },
  },
  'AG-008': {
    active: { label: '已连接', className: toneSuccess },
    reauthorize: { label: '需重新授权', className: toneWarning },
    revoked: { label: '已断开', className: toneDanger },
  },
}

export function formatStatusInfo(value: unknown, scope?: string): StatusBadgeInfo {
  const key = typeof value === 'string' ? value.trim() : ''
  if (!key) return { label: '—', className: toneNeutral }
  const scoped = scope ? scopedStatuses[scope]?.[key] : undefined
  return scoped ?? generalStatuses[key] ?? { label: key, className: toneNeutral }
}

const requestKindLabels: Record<string, string> = {
  export: '数据导出',
  deletion: '账号注销',
  erase: '数据删除',
  anonymization: '匿名化',
}

const eventLabels: Record<string, string> = {
  inactive_login_denied: '非活跃账户登录被拦截',
  phone_bind_conflict: '手机号绑定冲突',
  account_disabled: '账户已禁用',
  account_restored: '账户已恢复',
  admin_session_revoked: '管理员撤销单个会话',
  admin_sessions_revoked: '管理员撤销全部会话',
  deletion_cooling: '进入注销冷静期',
  account_anonymized: '账户已匿名化',
  login: '登录',
  login_failed: '登录失败',
  suspicious_login: '异常登录',
  password_change: '修改密码',
  mfa_verified: 'MFA 验证',
}

const severityLabels: Record<string, string> = {
  critical: '严重',
  high: '高',
  medium: '中',
  low: '低',
}

const directionLabels: Record<string, string> = {
  deduction: '扣减待收',
  addition: '增加待收',
}

const policyLabels: Record<string, string> = {
  read: '只读',
  confirm: '二次确认',
  deny: '禁止',
}

const financeTermLabels: Record<string, string> = {
  income: '收入',
  expense: '支出',
  adjustment: '调整',
  deposit: '定金',
  installment: '分期款',
  final: '尾款',
  other: '其他',
  tax: '税费',
  commission: '佣金',
  overtime: '加班',
  instalment: '分期款',
}

const priorityLabels: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
  urgent: '紧急',
}

const statusFields = new Set(['状态', 'status', 'outcome', '绑定状态', '结算状态', '维护状态'])
const platformFields = new Set(['登录平台', '首次注册渠道', '最近登录平台', '平台', '渠道', 'channel'])
const moduleFields = new Set(['模块', 'module'])
const roleFields = new Set(['角色', 'actor_role', 'role'])
const actionFields = new Set(['操作', 'action', '操作内容'])

export function formatEnumValue(
  field: string,
  value: unknown,
  scope?: string,
  actionLabels?: Record<string, string>,
): string | undefined {
  if (typeof value !== 'string') return undefined
  const key = value.trim()
  if (!key) return undefined
  if (statusFields.has(field)) return formatStatusInfo(key, scope).label
  if (platformFields.has(field)) return readablePlatforms[key] ?? undefined
  if (moduleFields.has(field)) return moduleLabels[key] ?? undefined
  if (roleFields.has(field)) return formatRole(key) !== key ? formatRole(key) : undefined
  if (field === '请求类型' || field === 'kind') return requestKindLabels[key] ?? undefined
  if (field === '事件' || field === 'event_type') return eventLabels[key] ?? undefined
  if (field === '等级' || field === 'severity') return severityLabels[key] ?? undefined
  if (field === '优先级' || field === 'priority') return priorityLabels[key] ?? undefined
  if (field === '方向' || field === 'direction') return directionLabels[key] ?? undefined
  if (field === '确认策略' || field === 'policy') return policyLabels[key] ?? undefined
  if (['类型', '款项阶段', '差异原因'].includes(field)) return financeTermLabels[key] ?? undefined
  if (['permission', 'approve_permission', '权限键', '复核权限'].includes(field)) {
    const formatted = formatPermission(key)
    return formatted !== key ? formatted : undefined
  }
  if (actionFields.has(field)) {
    if (scope === 'USER-009') {
      if (key === 'disable') return '禁用账户'
      if (key === 'restore') return '恢复账户'
    }
    if (actionLabels && Object.hasOwn(actionLabels, key)) return actionLabels[key]
    if (Object.hasOwn(eventLabels, key)) return eventLabels[key]
  }
  return undefined
}

export function formatShortTime(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(value)) return '—'
  const ts = Date.parse(value)
  if (!Number.isFinite(ts)) return '—'
  return new Date(ts).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export interface DesignProps {
  disabledFilters?: Record<string, string>
  nativeSessionRevocation?: boolean
  page: Page
  allowedPages: readonly Page[]
  children: ReactNode
  actions?: ReactNode
  period?: string
  channel?: string
  onChannelChange?: (channel: string) => void
  growth?: Result['growth']
  flagControls?: {
    rollout?: (row: Record<string, unknown>, percentage: number) => void
    rollback?: (row: Record<string, unknown>) => void
  }
  maintenanceAction?: (row: Record<string, unknown>, active: boolean) => void
  macClientConfig?: {
    value?: MacClientConfig
    pending: boolean
    saving: boolean
    canEdit: boolean
    error?: string
    onSave: (draft: Omit<MacClientConfig, 'updatedAt'> & { reason: string }) => Promise<void>
    onUploadAsset: (input: {
      contentType: 'image/png' | 'image/webp' | 'image/jpeg'
      dataBase64: string
    }) => Promise<MacClientAssetUpload>
  }
  appDetails?: {
    tab: AppTab
    preview: Result['appPreview']
    pending: boolean
    shareCovers?: {
      value?: AppShareCovers
      pending: boolean
      saving: boolean
      canEdit: boolean
      error?: string
      onSave: (draft: Pick<AppShareCovers, 'friendImageUrl' | 'timelineImageUrl' | 'revision'> & { reason: string }) => Promise<void>
    }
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
          className={`inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-1 rounded text-label-md font-label transition-colors duration-state-change whitespace-nowrap ${current === mode ? 'bg-primary text-on-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}`}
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
