'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { allowed, pages, type Page } from '@cundangqi/admin-permissions'
import type { Admin } from '@cundangqi/contracts'
import { auth } from '@cundangqi/api-client/admin'
import { Icon, SectionTabs, Shell } from './design'
import { SocialProviderBrandIcon, SocialProviderIcon } from './SocialProviderIcons'
import { verificationPath } from './verification'

type Region = 'cn' | 'intl'
type Status = 'unconfigured' | 'credentials_required' | 'ready' | 'online' | 'unsupported'

interface ProviderAdmin {
  id: string
  name: string
  platform: string
  region: Region
  icon: string
  isMiniProgramQr?: boolean
  enabled: boolean
  status: Status
  statusLabel: string
  hasCredentials: boolean
  usingEnvFallback?: boolean
  maskedClientId: string
  maskedSecret: string
  callbackUrl: string
  customRedirectUrl: string
  scopes: string[]
  requestUnionId?: boolean
  docUrl: string
  iconLightUrl: string
  iconDarkUrl: string
  qrPage?: string
  qrEnvVersion?: 'release' | 'trial' | 'develop'
  verifiedLoginAt: string | null
}

interface AdminSettingsView {
  revision: string
  platformAvailable: boolean
  clientIp: string
  detectedRegion: Region
  detectedRegionLabel: string
  ipSourceHeader: string
  defaultFallbackRegion: Region
  mainlandProviders: ProviderAdmin[]
  intlProviders: ProviderAdmin[]
  cnCount: number
  intlCount: number
  onlineCount: number
  updatedAt: string
}

interface ProviderTestResult {
  provider: string
  revision: string
  status: 'reachable' | 'degraded' | 'error'
  latencyMs: number
  message: string
  testedAt: string
}

interface OperationsOverview {
  revision: string
  policies: {
    autoDirectRegistration: boolean
    mandatoryEmailOnboarding: boolean
    signupBonusCredits: number
    orphanAccountSafety: boolean
  }
  providerDistribution: Record<string, number>
  providerLoginCounts: Record<string, number>
  totalBindings: number
  dailyActiveTrend: { date: string; count: number }[]
  totalLogins30d: number
}

interface UserBindingItem {
  userId: string
  username: string
  displayName: string
  createdAt: string
  identities: { id: string; provider: string; providerName: string; boundAt: string }[]
}

interface LoginLogItem {
  id: string
  userId: string
  username: string
  method: string
  result: string
  requestId: string
  createdAt: string
}

const SOCIAL_AUTH_PAGE: Page = {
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

const KEY_LABELS: Record<string, { id: string; secret: string }> = {
  wechat_miniprogram: { id: '小程序 AppID', secret: '小程序 AppSecret' },
  qq: { id: 'App ID', secret: 'App Key' },
  wechat: { id: 'AppID', secret: 'AppSecret' },
  douyin: { id: 'Client Key', secret: 'Client Secret' },
  bilibili: { id: 'App ID', secret: 'App Secret' },
  tiktok: { id: 'Client Key', secret: 'Client Secret' },
}

function keyLabels(providerId: string) {
  return KEY_LABELS[providerId] ?? { id: 'Client ID', secret: 'Client Secret' }
}

async function apiJson<T>(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', body?: object): Promise<T> {
  const res = await fetch('/api/v1/admin/social-auth' + path, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const payload = await res.json().catch(() => null)
  if (res.status === 401) {
    location.replace('/look-login?redirect=' + encodeURIComponent(location.pathname))
    throw new Error('管理员登录已失效')
  }
  const code = payload?.error?.code
  if (res.status === 403 && (code === 'MFA_REQUIRED' || code === 'PASSWORD_REQUIRED')) {
    location.replace(verificationPath(location.pathname, code === 'PASSWORD_REQUIRED'))
  }
  if (!res.ok) {
    throw new Error(payload?.error?.message || `请求失败 (${res.status})`)
  }
  return payload.data as T
}

function formatAuthTime(value: string): string {
  const ts = Date.parse(value)
  if (!Number.isFinite(ts)) return value
  return new Date(ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

function statusBadgeClass(status: Status): string {
  switch (status) {
    case 'online':
      return 'bg-success-container text-on-success-container'
    case 'ready':
      return 'bg-info-container text-on-info-container'
    case 'credentials_required':
      return 'bg-warning-container text-on-warning-container'
    default:
      return 'bg-surface-container text-on-surface-variant'
  }
}

export default function SocialAuthConsole({
  admin,
  mode,
}: {
  admin: Admin
  mode: 'settings' | 'operations'
}) {
  const permitted = useMemo(() => pages.filter((p) => allowed(p, admin)), [admin])
  const [toast, setToast] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [settings, setSettings] = useState<AdminSettingsView | null>(null)
  const [overview, setOverview] = useState<OperationsOverview | null>(null)
  const [logs, setLogs] = useState<LoginLogItem[]>([])
  const [users, setUsers] = useState<UserBindingItem[]>([])
  const [userQuery, setUserQuery] = useState('')
  const [region, setRegion] = useState<Region>('cn')
  const [busyProvider, setBusyProvider] = useState<string | null>(null)
  const [probes, setProbes] = useState<Record<string, ProviderTestResult>>({})
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [credentialTarget, setCredentialTarget] = useState<ProviderAdmin | null>(null)
  const [iconTarget, setIconTarget] = useState<ProviderAdmin | null>(null)

  const notify = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ tone, text })
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3500)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      if (mode === 'settings') {
        const data = await apiJson<AdminSettingsView>('/settings')
        setSettings(data)
      } else {
        const [ov, lg, us] = await Promise.all([
          apiJson<OperationsOverview>('/operations/overview'),
          apiJson<LoginLogItem[]>('/operations/logs?limit=50'),
          apiJson<UserBindingItem[]>('/operations/users?limit=20'),
        ])
        setOverview(ov)
        setLogs(lg)
        setUsers(us)
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载失败', 'err')
    } finally {
      setLoading(false)
    }
  }, [mode, notify])

  useEffect(() => {
    void load()
  }, [load])

  const logout = async () => {
    await auth('/auth/logout', {})
    location.replace('/look-login')
  }

  const handleFallbackChange = async (value: Region) => {
    if (!settings) return
    try {
      const updated = await apiJson<AdminSettingsView>('/settings', 'PUT', {
        revision: settings.revision,
        defaultFallbackRegion: value,
      })
      setSettings(updated)
      notify('已更新未知 IP 回退策略')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'err')
    }
  }

  const handleToggle = async (provider: ProviderAdmin, enabled: boolean) => {
    if (!settings) return
    setBusyProvider(provider.id)
    try {
      const updated = await apiJson<AdminSettingsView>('/settings', 'PUT', {
        revision: settings.revision,
        providers: { [provider.id]: { enabled } },
      })
      setSettings(updated)
      notify(`${provider.name}已${enabled ? '启用' : '停用'}`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '切换状态失败', 'err')
    } finally {
      setBusyProvider(null)
    }
  }

  const handleProbe = async (provider: ProviderAdmin) => {
    setBusyProvider(provider.id)
    try {
      const result = await apiJson<ProviderTestResult>(`/test/${encodeURIComponent(provider.id)}`, 'POST', {})
      setProbes((prev) => ({ ...prev, [provider.id]: result }))
      notify(result.message, result.status === 'error' ? 'err' : 'ok')
    } catch (err) {
      notify(err instanceof Error ? err.message : '连通性测试失败', 'err')
    } finally {
      setBusyProvider(null)
    }
  }

  const handleCopy = (text: string, id: string) => {
    void navigator.clipboard.writeText(text)
    setCopiedId(id)
    notify('已复制到剪贴板')
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000)
  }

  const handleSearchUsers = async () => {
    try {
      const rows = await apiJson<UserBindingItem[]>(
        `/operations/users?q=${encodeURIComponent(userQuery.trim())}&limit=20`,
      )
      setUsers(rows)
    } catch (err) {
      notify(err instanceof Error ? err.message : '查询失败', 'err')
    }
  }

  const handleTogglePolicy = async (key: 'autoDirectRegistration' | 'mandatoryEmailOnboarding') => {
    if (!overview) return
    try {
      const next = await apiJson<OperationsOverview>('/operations/policies', 'PUT', {
        ...overview.policies,
        [key]: !overview.policies[key],
        revision: overview.revision,
      })
      setOverview(next)
      notify('运营与安全控制策略已保存')
    } catch (err) {
      notify(err instanceof Error ? err.message : '策略保存失败', 'err')
    }
  }

  const providers = settings
    ? region === 'cn'
      ? settings.mainlandProviders
      : settings.intlProviders
    : []

  return (
    <Shell
      page={SOCIAL_AUTH_PAGE}
      allowedPages={permitted}
      adminName={admin.name}
      role={admin.roles[0]}
      onLogout={logout}
      onRefresh={() => void load()}
    >
      <main className="flex-1 p-6 flex flex-col gap-6 max-w-[1600px] w-full mx-auto min-w-0" data-page-id={SOCIAL_AUTH_PAGE.id}>
        <SectionTabs page={SOCIAL_AUTH_PAGE} allowedPages={permitted} />
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">第三方登录配置</h1>
          <p className="text-body-sm text-on-surface-variant">
            第三方凭证、微信小程序码登录、IP 分区与即时启停；渠道可用性以真实授权验收为准
          </p>
        </div>

        <nav className="flex items-center gap-6 border-b border-border overflow-x-auto" aria-label="第三方登录配置导航">
          <Link
            href="/system/social-auth"
            aria-current={mode === 'settings' ? 'page' : undefined}
            className={`pb-2.5 text-label-lg border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              mode === 'settings'
                ? 'border-primary text-on-surface font-semibold'
                : 'border-transparent text-on-surface-variant hover:text-on-surface'
            }`}
          >
            渠道凭证配置
          </Link>
          <Link
            href="/system/social-auth/operations"
            aria-current={mode === 'operations' ? 'page' : undefined}
            className={`pb-2.5 text-label-lg border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              mode === 'operations'
                ? 'border-primary text-on-surface font-semibold'
                : 'border-transparent text-on-surface-variant hover:text-on-surface'
            }`}
          >
            运营控制与大盘
          </Link>
        </nav>

        {toast && (
          <div
            role="status"
            className={`px-4 py-2.5 rounded border text-body-sm ${
              toast.tone === 'err'
                ? 'bg-danger-container text-on-danger-container border-danger'
                : 'bg-success-container text-on-success-container border-success'
            }`}
          >
            {toast.text}
          </div>
        )}

        {mode === 'settings' ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 bg-surface border border-border rounded-lg px-4 py-3">
              <div className="inline-flex flex-wrap max-w-full items-center rounded bg-surface-container p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setRegion('cn')}
                  className={`px-3 py-1.5 rounded text-label-md whitespace-nowrap transition-colors ${
                    region === 'cn'
                      ? 'bg-surface text-on-surface font-semibold shadow-sm'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  中国大陆渠道 ({settings?.cnCount ?? 5})
                </button>
                <button
                  type="button"
                  onClick={() => setRegion('intl')}
                  className={`px-3 py-1.5 rounded text-label-md whitespace-nowrap transition-colors ${
                    region === 'intl'
                      ? 'bg-surface text-on-surface font-semibold shadow-sm'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  海外渠道 ({settings?.intlCount ?? 4})
                </button>
              </div>

              {settings && (
                <div className="flex flex-wrap items-center gap-3 text-body-sm min-w-0 max-w-full">
                  <span className="font-mono text-on-surface-variant">{settings.clientIp}</span>
                  <span className="px-2 py-0.5 rounded bg-surface-container text-on-surface-variant text-label-sm">
                    来访：{settings.detectedRegionLabel}
                  </span>
                  <label className="inline-flex flex-wrap items-center gap-2 text-on-surface-variant max-w-full">
                    <span>未知 IP 回退：</span>
                    <select
                      aria-label="未知 IP 回退策略"
                      className="cdq-input h-8 text-body-sm min-w-0 max-w-full"
                      value={settings.defaultFallbackRegion}
                      onChange={(e) => void handleFallbackChange(e.target.value as Region)}
                    >
                      <option value="cn">回退到中国大陆渠道</option>
                      <option value="intl">回退到海外渠道</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => void load()}
                    className="h-8 px-2.5 rounded border border-border bg-surface hover:bg-surface-container-low inline-flex items-center gap-1"
                    aria-label="刷新配置"
                  >
                    <Icon name="refresh" size={16} />
                  </button>
                </div>
              )}
            </div>

            <div className="bg-surface border border-border rounded-lg overflow-hidden">
              <div className="hidden lg:grid lg:grid-cols-12 gap-3 px-4 py-2.5 border-b border-border bg-surface-container-low text-label-sm text-on-surface-variant font-medium">
                <div className="col-span-3">渠道平台</div>
                <div className="col-span-2">凭证状态与标识</div>
                <div className="col-span-3">授权回调地址 (Redirect URI) / 扫码落地页</div>
                <div className="col-span-4 text-right">操作与启用</div>
              </div>

              {loading ? (
                <div className="p-8 text-center text-body-sm text-on-surface-variant">正在加载第三方登录渠道配置...</div>
              ) : (
                <div className="divide-y divide-border">
                  {providers.map((provider) => {
                    const unsupported = provider.status === 'unsupported'
                    const canToggle = !unsupported && provider.hasCredentials
                    const probe = probes[provider.id]
                    const validProbe = probe && settings && probe.revision === settings.revision ? probe : null
                    return (
                      <div
                        key={provider.id}
                        className="flex flex-col gap-3 px-4 py-3.5 lg:grid lg:grid-cols-12 lg:items-center hover:bg-surface-container-low/50 transition-colors"
                      >
                        <div className="lg:col-span-3 flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-lg border border-border bg-surface-container-low flex items-center justify-center shrink-0">
                            <SocialProviderBrandIcon
                              provider={provider.id}
                              iconLightUrl={provider.iconLightUrl}
                              iconDarkUrl={provider.iconDarkUrl}
                              className="w-5 h-5"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="font-label text-label-lg text-on-surface truncate">{provider.name}</div>
                            <div className="text-body-sm text-on-surface-variant truncate">{provider.platform}</div>
                          </div>
                        </div>

                        <div className="lg:col-span-2 flex flex-col gap-1 items-start min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`px-2 py-0.5 rounded text-label-sm ${statusBadgeClass(provider.status)}`}>
                              {provider.statusLabel}
                            </span>
                            <span className="font-mono text-body-sm text-on-surface-variant break-all">
                              {provider.maskedClientId || '未录入凭证'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {provider.hasCredentials && (
                              <span
                                className={`px-2 py-0.5 rounded text-label-sm ${
                                  provider.verifiedLoginAt
                                    ? 'bg-success-container text-on-success-container'
                                    : 'bg-surface-container text-on-surface-variant'
                                }`}
                              >
                                {provider.verifiedLoginAt ? '登录已验证' : '登录待验证'}
                              </span>
                            )}
                            {provider.usingEnvFallback && (
                              <span className="px-2 py-0.5 rounded text-label-sm bg-info-container text-on-info-container">
                                环境变量生效中
                              </span>
                            )}
                            {provider.id === 'qq' && provider.requestUnionId && (
                              <span className="px-2 py-0.5 rounded text-label-sm bg-info-container text-on-info-container">
                                UnionID 已启用
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="lg:col-span-3 flex flex-col gap-1 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <code className="px-2.5 py-1 rounded bg-surface-container-low border border-border font-mono text-body-sm text-on-surface truncate flex-1 min-w-0">
                              {provider.isMiniProgramQr
                                ? `${provider.qrPage || 'pages/auth/login/index'} (${provider.qrEnvVersion || 'release'})`
                                : provider.callbackUrl}
                            </code>
                            <button
                              type="button"
                              onClick={() => handleCopy(provider.callbackUrl, provider.id)}
                              className="w-7 h-7 rounded border border-border bg-surface hover:bg-surface-container-low inline-flex items-center justify-center shrink-0"
                              title="复制回调地址"
                              aria-label={`复制 ${provider.name} 回调地址`}
                            >
                              <Icon name={copiedId === provider.id ? 'check' : 'content_copy'} size={15} />
                            </button>
                            {provider.docUrl && (
                              <a
                                href={provider.docUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="w-7 h-7 rounded border border-border bg-surface hover:bg-surface-container-low inline-flex items-center justify-center shrink-0"
                                title="打开开放平台文档"
                              >
                                <Icon name="open_in_new" size={15} />
                              </a>
                            )}
                          </div>
                          {validProbe && (
                            <span
                              className={`text-label-sm ${
                                validProbe.status === 'error'
                                  ? 'text-danger'
                                  : validProbe.status === 'degraded'
                                    ? 'text-warning'
                                    : 'text-success'
                              }`}
                            >
                              {validProbe.message} · {validProbe.latencyMs}ms
                            </span>
                          )}
                        </div>

                        <div className="lg:col-span-4 flex flex-wrap xl:flex-nowrap items-center lg:justify-end gap-2">
                          <button
                            type="button"
                            disabled={unsupported}
                            onClick={() => setCredentialTarget(provider)}
                            className="h-8 px-2.5 rounded border border-border bg-surface hover:bg-surface-container-low text-label-sm inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                          >
                            <Icon name="key" size={15} />
                            <span>配置密钥</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setIconTarget(provider)}
                            className="h-8 px-2.5 rounded border border-border bg-surface hover:bg-surface-container-low text-label-sm inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Icon name="image" size={15} />
                            <span>品牌图标</span>
                          </button>
                          <button
                            type="button"
                            disabled={unsupported || busyProvider === provider.id}
                            onClick={() => void handleProbe(provider)}
                            className="w-8 h-8 rounded border border-border bg-surface hover:bg-surface-container-low inline-flex items-center justify-center shrink-0 disabled:opacity-40"
                            title="测试连通性"
                            aria-label={`测试 ${provider.name} 连通性`}
                          >
                            <Icon name="sync" size={16} />
                          </button>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={provider.enabled}
                            aria-label={`${provider.name} 启用开关`}
                            disabled={!canToggle || busyProvider === provider.id}
                            onClick={() => void handleToggle(provider, !provider.enabled)}
                            className={`relative inline-flex h-6 w-11 items-center rounded-full shrink-0 transition-colors disabled:opacity-40 ${
                              provider.enabled ? 'bg-success' : 'bg-border'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                provider.enabled ? 'translate-x-6' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-surface border border-border rounded-lg p-4">
                <div className="text-body-sm text-on-surface-variant">第三方身份总绑定数</div>
                <div className="mt-1 font-headline text-headline-lg text-on-surface tabular-nums">
                  {overview?.totalBindings ?? 0}
                </div>
              </div>
              <div className="bg-surface border border-border rounded-lg p-4">
                <div className="text-body-sm text-on-surface-variant">近 30 日第三方 / 扫码登录</div>
                <div className="mt-1 font-headline text-headline-lg text-on-surface tabular-nums">
                  {overview?.totalLogins30d ?? 0}
                </div>
              </div>
              <div className="bg-surface border border-border rounded-lg p-4">
                <div className="text-body-sm text-on-surface-variant">渠道分布项</div>
                <div className="mt-1 font-headline text-headline-lg text-on-surface tabular-nums">
                  {Object.keys(overview?.providerDistribution ?? {}).length}
                </div>
              </div>
            </div>

            {overview && (
              <div className="bg-surface border border-border rounded-lg p-5 flex flex-col gap-4">
                <h2 className="font-title text-title-md text-on-surface">注册与绑定安全策略</h2>
                <div className="flex flex-wrap gap-6">
                  <label className="inline-flex items-center gap-2.5 text-body-md cursor-pointer">
                    <input
                      type="checkbox"
                      checked={overview.policies.autoDirectRegistration}
                      onChange={() => void handleTogglePolicy('autoDirectRegistration')}
                    />
                    <span>新身份扫码/授权后自动建立统一账号</span>
                  </label>
                  <label className="inline-flex items-center gap-2.5 text-body-md cursor-pointer">
                    <input
                      type="checkbox"
                      checked={overview.policies.mandatoryEmailOnboarding}
                      onChange={() => void handleTogglePolicy('mandatoryEmailOnboarding')}
                    />
                    <span>新用户入站需补全资料</span>
                  </label>
                </div>
              </div>
            )}

            <div className="bg-surface border border-border rounded-lg p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-title text-title-md text-on-surface">用户第三方绑定查询</h2>
                <div className="flex w-full sm:w-auto items-center gap-2">
                  <input
                    type="search"
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSearchUsers()
                    }}
                    placeholder="输入 Root ID、姓名或艺名/昵称检索"
                    className="cdq-input h-9 flex-1 min-w-0 sm:w-64"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSearchUsers()}
                    className="h-9 px-3 rounded bg-primary text-on-primary text-label-md whitespace-nowrap shrink-0"
                  >
                    检索
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-body-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-on-surface-variant">
                      <th className="py-2 pr-4">Root ID</th>
                      <th className="py-2 pr-4">姓名 / 艺名/昵称</th>
                      <th className="py-2 pr-4">已绑定渠道</th>
                      <th className="py-2">注册时间</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {users.length ? (
                      users.map((u) => (
                        <tr key={u.userId}>
                          <td className="py-2.5 pr-4 font-mono">{u.username}</td>
                          <td className="py-2.5 pr-4">{u.displayName}</td>
                          <td className="py-2.5 pr-4">
                            <div className="flex flex-wrap gap-1.5">
                              {u.identities.map((id) => (
                                <span
                                  key={id.id}
                                  className="px-2 py-0.5 rounded bg-surface-container text-label-sm"
                                >
                                  {id.providerName}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-2.5 font-mono text-on-surface-variant whitespace-nowrap">
                            {formatAuthTime(u.createdAt)}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-on-surface-variant">
                          暂无匹配的用户绑定记录
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-surface border border-border rounded-lg p-5 flex flex-col gap-3">
              <h2 className="font-title text-title-md text-on-surface">最近第三方 / 扫码登录审计</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-body-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-on-surface-variant">
                      <th className="py-2 pr-4">时间</th>
                      <th className="py-2 pr-4">Root ID</th>
                      <th className="py-2 pr-4">方式</th>
                      <th className="py-2 pr-4">结果</th>
                      <th className="py-2">Request ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {logs.length ? (
                      logs.map((log) => (
                        <tr key={log.id}>
                          <td className="py-2 pr-4 font-mono text-on-surface-variant whitespace-nowrap">
                            {formatAuthTime(log.createdAt)}
                          </td>
                          <td className="py-2 pr-4 font-mono">{log.username}</td>
                          <td className="py-2 pr-4 font-mono">{log.method}</td>
                          <td className="py-2 pr-4">
                            <span
                              className={`px-2 py-0.5 rounded text-label-sm ${
                                log.result === 'success'
                                  ? 'bg-success-container text-on-success-container'
                                  : 'bg-danger-container text-on-danger-container'
                              }`}
                            >
                              {log.result === 'success' ? '成功' : log.result === 'failure' ? '失败' : log.result}
                            </span>
                          </td>
                          <td className="py-2 font-mono text-on-surface-variant">{log.requestId}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-on-surface-variant">
                          暂无登录审计日志
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>

      {settings && credentialTarget && (
        <CredentialModal
          provider={credentialTarget}
          revision={settings.revision}
          onClose={() => setCredentialTarget(null)}
          onSaved={(updated) => {
            setSettings(updated)
            setCredentialTarget(null)
            notify(`${credentialTarget.name}凭证已加密保存`)
          }}
        />
      )}

      {settings && iconTarget && (
        <BrandIconModal
          provider={iconTarget}
          revision={settings.revision}
          onClose={() => setIconTarget(null)}
          onSaved={(updated) => {
            setSettings(updated)
            setIconTarget(null)
            notify(`${iconTarget.name}品牌图标已更新`)
          }}
        />
      )}
    </Shell>
  )
}

function CredentialModal({
  provider,
  revision,
  onClose,
  onSaved,
}: {
  provider: ProviderAdmin
  revision: string
  onClose: () => void
  onSaved: (view: AdminSettingsView) => void
}) {
  const labels = keyLabels(provider.id)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [customRedirectUrl, setCustomRedirectUrl] = useState(provider.customRedirectUrl || '')
  const [requestUnionId, setRequestUnionId] = useState(Boolean(provider.requestUnionId))
  const [qrPage, setQrPage] = useState(provider.qrPage || 'pages/auth/login/index')
  const [qrEnvVersion, setQrEnvVersion] = useState<'release' | 'trial' | 'develop'>(
    provider.qrEnvVersion || 'release',
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const id = clientId.trim()
    const secret = clientSecret.trim()
    if (provider.id === 'qq' && id && !/^\d+$/.test(id)) {
      setError('QQ App ID 必须为开放平台提供的数字')
      return
    }
    if ((id || secret) && !(id || provider.maskedClientId) && !(secret || provider.maskedSecret)) {
      setError(`请完整填写 ${labels.id} 与 ${labels.secret}`)
      return
    }
    setSaving(true)
    try {
      const patch: Record<string, unknown> = {}
      if (id) patch.clientId = id
      if (secret) patch.clientSecret = secret
      if (provider.isMiniProgramQr) {
        patch.qrPage = qrPage.trim() || 'pages/auth/login/index'
        patch.qrEnvVersion = qrEnvVersion
      } else if (customRedirectUrl.trim() !== (provider.customRedirectUrl || '')) {
        patch.customRedirectUrl = customRedirectUrl.trim()
      }
      if (provider.id === 'qq') {
        patch.requestUnionId = requestUnionId
      }
      const updated = await apiJson<AdminSettingsView>('/settings', 'PUT', {
        revision,
        providers: { [provider.id]: patch },
      })
      onSaved(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <form
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-[500px] bg-surface border border-border rounded-lg shadow-xl flex flex-col"
      >
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <SocialProviderIcon provider={provider.id} className="w-5 h-5" />
            <div>
              <h2 className="font-title text-title-md text-on-surface">{provider.name} · 密钥配置</h2>
              <p className="text-body-sm text-on-surface-variant">密钥将使用 AES-256-GCM 加密保存，留空保留原值</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-surface-container">
            <Icon name="close" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4">
          {error && (
            <div className="px-3 py-2 rounded bg-danger-container text-on-danger-container text-body-sm">{error}</div>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-label-md text-on-surface">{labels.id}</span>
            <input
              type="text"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder={provider.maskedClientId ? `已配置 (${provider.maskedClientId})，留空保持不变` : `请输入 ${labels.id}`}
              className="cdq-input h-10 font-mono"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-label-md text-on-surface">{labels.secret}</span>
            <input
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder={provider.maskedSecret ? `已加密保存 (${provider.maskedSecret})，留空保持不变` : `请输入 ${labels.secret}`}
              className="cdq-input h-10 font-mono"
            />
          </label>

          {provider.isMiniProgramQr ? (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-label-md text-on-surface">小程序扫码落地页 (page)</span>
                <input
                  type="text"
                  value={qrPage}
                  onChange={(e) => setQrPage(e.target.value)}
                  placeholder="pages/auth/login/index"
                  className="cdq-input h-10 font-mono"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-label-md text-on-surface">小程序码版本 (env_version)</span>
                <select
                  value={qrEnvVersion}
                  onChange={(e) => setQrEnvVersion(e.target.value as 'release' | 'trial' | 'develop')}
                  className="cdq-input h-10"
                >
                  <option value="release">release（正式版，推荐）</option>
                  <option value="trial">trial（体验版）</option>
                  <option value="develop">develop（开发版）</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-label-md text-on-surface">自定义回调地址（选填，留空使用默认）</span>
                <input
                  type="url"
                  value={customRedirectUrl}
                  onChange={(e) => setCustomRedirectUrl(e.target.value)}
                  placeholder={provider.callbackUrl}
                  className="cdq-input h-10 font-mono text-body-sm"
                />
              </label>
              {provider.id === 'qq' && (
                <label className="flex items-start gap-2.5 rounded-md border border-border bg-surface-container-low p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requestUnionId}
                    onChange={(e) => setRequestUnionId(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="flex flex-col gap-1">
                    <span className="text-label-md text-on-surface">启用 UnionID 请求（跨 QQ 应用统一身份）</span>
                    <span className="text-body-sm text-on-surface-variant leading-relaxed">
                      仅在 QQ 互联已授予 UnionID 接口权限后开启。未获权限前保持关闭，避免返回 100048；开启后同时保存 OpenID 与 UnionID，避免多端生成重复账号。
                    </span>
                  </span>
                </label>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-border flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded border border-border bg-surface text-label-md"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-9 px-4 rounded bg-primary text-on-primary text-label-md disabled:opacity-50"
          >
            {saving ? '保存中...' : '保存凭证'}
          </button>
        </div>
      </form>
    </div>
  )
}

function BrandIconModal({
  provider,
  revision,
  onClose,
  onSaved,
}: {
  provider: ProviderAdmin
  revision: string
  onClose: () => void
  onSaved: (view: AdminSettingsView) => void
}) {
  const [lightUrl, setLightUrl] = useState(provider.iconLightUrl || '')
  const [darkUrl, setDarkUrl] = useState(provider.iconDarkUrl || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lightRef = useRef<HTMLInputElement>(null)
  const darkRef = useRef<HTMLInputElement>(null)

  const upload = async (slot: 'light' | 'dark', file: File) => {
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type)) {
      setError('仅支持 PNG、WebP 或 JPG 图片')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('图标文件不能超过 5MB')
      return
    }
    setBusy(true)
    setError('')
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('读取文件失败'))
        reader.readAsDataURL(file)
      })
      const res = await apiJson<{ url: string }>('/brand-icons', 'POST', {
        contentType: file.type,
        dataBase64,
      })
      if (slot === 'light') setLightUrl(res.url)
      else setDarkUrl(res.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : '图标上传失败')
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const updated = await apiJson<AdminSettingsView>('/settings', 'PUT', {
        revision,
        providers: {
          [provider.id]: { iconLightUrl: lightUrl, iconDarkUrl: darkUrl },
        },
      })
      onSaved(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-[480px] bg-surface border border-border rounded-lg shadow-xl flex flex-col">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <h2 className="font-title text-title-md text-on-surface">{provider.name} · 品牌图标</h2>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-surface-container">
            <Icon name="close" />
          </button>
        </div>
        <div className="p-5 flex flex-col gap-4">
          <p className="text-body-sm text-on-surface-variant">
            支持上传亮色与暗色两版品牌图标（建议 128×128 PNG/WebP，最大 5MB）；清除后恢复官方默认矢量图标。
          </p>
          {error && (
            <div className="px-3 py-2 rounded bg-danger-container text-on-danger-container text-body-sm">{error}</div>
          )}
          <div className="grid grid-cols-2 gap-3">
            {(['light', 'dark'] as const).map((slot) => {
              const url = slot === 'light' ? lightUrl : darkUrl
              const ref = slot === 'light' ? lightRef : darkRef
              return (
                <div key={slot} className="border border-border rounded-lg p-3 flex flex-col gap-2">
                  <span className="text-label-md">{slot === 'light' ? '亮色图标' : '暗色图标'}</span>
                  <div
                    className={`h-20 rounded border border-border flex items-center justify-center ${
                      slot === 'light' ? 'bg-white' : 'bg-[#121216]'
                    }`}
                  >
                    <SocialProviderBrandIcon
                      provider={provider.id}
                      iconLightUrl={url}
                      iconDarkUrl={url}
                      className="w-10 h-10"
                    />
                  </div>
                  <input
                    ref={ref}
                    type="file"
                    accept="image/png,image/webp,image/jpeg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) void upload(slot, f)
                    }}
                  />
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => ref.current?.click()}
                      className="h-8 px-2.5 rounded border border-border text-label-sm hover:bg-surface-container-low"
                    >
                      {url ? '替换文件' : '上传文件'}
                    </button>
                    {url && (
                      <button
                        type="button"
                        onClick={() => (slot === 'light' ? setLightUrl('') : setDarkUrl(''))}
                        className="h-8 px-2 rounded text-label-sm text-danger hover:bg-danger-container/40"
                      >
                        清除
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
        <div className="px-5 py-3.5 border-t border-border flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 px-4 rounded border border-border text-label-md">
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void save()}
            className="h-9 px-4 rounded bg-primary text-on-primary text-label-md disabled:opacity-50"
          >
            保存图标
          </button>
        </div>
      </div>
    </div>
  )
}
