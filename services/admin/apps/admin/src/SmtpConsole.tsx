'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { allowed, pages, type Page } from '@cundangqi/admin-permissions'
import type { Admin } from '@cundangqi/contracts'
import { auth } from '@cundangqi/api-client/admin'
import { Icon, SectionTabs, Shell } from './design'
import { verificationPath } from './verification'

type SmtpEncryption = 'tls' | 'starttls' | 'none'
type ConfigSource = 'database' | 'env' | 'unconfigured'

interface SmtpAuditItem {
  id: string
  action: string
  actorName: string
  createdAt: string | null
  summary: Record<string, unknown>
}

interface SmtpSettingsView {
  source: ConfigSource
  enabled: boolean
  host: string
  port: number
  encryption: SmtpEncryption
  username: string
  hasPassword: boolean
  maskedPassword: string
  fromEmail: string
  fromName: string
  lastVerifiedAt: string | null
  lastTestStatus: string | null
  lastTestMessage: string | null
  updatedAt: string | null
  recentAudit: SmtpAuditItem[]
}

interface VerifyResult {
  ok: boolean
  latencyMs: number
  host: string
  port: number
  encryption: SmtpEncryption
  fromEmail: string
  message: string
  verifiedAt: string
}

interface TestSendResult {
  ok: boolean
  to: string
  latencyMs: number
  sentAt: string
  message: string
}

const SMTP_PAGE: Page = {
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

const AUTH_CODE_HINT = '输入邮箱授权码或客户端专用密码'

const PRESETS: { label: string; host: string; port: number; encryption: SmtpEncryption; note: string }[] = [
  {
    label: '腾讯企业邮（与 www.supdance.com 同源）',
    host: 'smtp.exmail.qq.com',
    port: 465,
    encryption: 'tls',
    note: '隐式 TLS 465',
  },
  {
    label: '阿里云邮件推送',
    host: 'smtpdm.aliyun.com',
    port: 465,
    encryption: 'tls',
    note: '隐式 TLS 465',
  },
  {
    label: 'SendGrid',
    host: 'smtp.sendgrid.net',
    port: 587,
    encryption: 'starttls',
    note: 'STARTTLS 587',
  },
  {
    label: 'Resend',
    host: 'smtp.resend.com',
    port: 465,
    encryption: 'tls',
    note: '隐式 TLS 465',
  },
]

async function apiJson<T>(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', body?: object): Promise<T> {
  const res = await fetch('/api/v1/admin/smtp' + path, {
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

function formatTime(value: string | null): string {
  if (!value) return '暂无记录'
  const ts = Date.parse(value)
  if (Number.isNaN(ts)) return value
  return new Date(ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

function sourceLabel(source: ConfigSource): string {
  if (source === 'database') return '数据库托管配置'
  if (source === 'env') return '服务端环境变量'
  return '尚未配置'
}

function auditActionLabel(action: string): string {
  if (action === 'smtp.settings.update') return '更新 SMTP 参数'
  if (action === 'smtp.verify') return '连接握手校验'
  if (action === 'smtp.test_send') return '发送测试邮件'
  return action
}

function summarizeAudit(item: SmtpAuditItem): string {
  const data = item.summary || {}
  if (item.action === 'smtp.settings.update') {
    const host = typeof data.host === 'string' ? data.host : ''
    const port = typeof data.port === 'number' ? data.port : ''
    const enabled = data.enabled === true ? '启用' : '停用'
    const rotated = data.authRotated === true ? '，已更新授权码' : ''
    return `${enabled} · ${host}:${port}${rotated}`
  }
  if (item.action === 'smtp.verify') {
    const ok = data.ok === true ? '成功' : '失败'
    const ms = typeof data.latencyMs === 'number' ? `${data.latencyMs}ms` : ''
    const msg = typeof data.detail === 'string' ? data.detail : ''
    return `${ok} ${ms ? `(${ms}) ` : ''}${msg}`.trim()
  }
  if (item.action === 'smtp.test_send') {
    const ok = data.ok === true ? '已投递' : '失败'
    const domain = typeof data.recipientDomain === 'string' && data.recipientDomain ? `@${data.recipientDomain}` : ''
    const ms = typeof data.latencyMs === 'number' ? `${data.latencyMs}ms` : ''
    return `${ok} ${domain} ${ms ? `(${ms})` : ''}`.trim()
  }
  return JSON.stringify(data)
}

export default function SmtpConsole({ admin }: { admin: Admin }) {
  const permitted = useMemo(() => pages.filter((p) => allowed(p, admin)), [admin])
  const [settings, setSettings] = useState<SmtpSettingsView | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [sending, setSending] = useState(false)
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const [enabled, setEnabled] = useState(true)
  const [host, setHost] = useState('smtp.exmail.qq.com')
  const [port, setPort] = useState('465')
  const [encryption, setEncryption] = useState<SmtpEncryption>('tls')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [fromEmail, setFromEmail] = useState('')
  const [fromName, setFromName] = useState('存档期')

  const [testTo, setTestTo] = useState('')
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null)
  const [sendResult, setSendResult] = useState<TestSendResult | null>(null)

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text })
  }, [])

  const hydrateForm = useCallback((view: SmtpSettingsView) => {
    setSettings(view)
    setEnabled(view.enabled)
    setHost(view.host)
    setPort(String(view.port))
    setEncryption(view.encryption)
    setUsername(view.username)
    setPassword('')
    setFromEmail(view.fromEmail)
    setFromName(view.fromName)
    setTestTo((prev) => prev || view.fromEmail || '')
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const view = await apiJson<SmtpSettingsView>('/settings', 'GET')
      hydrateForm(view)
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '加载 SMTP 配置失败')
    } finally {
      setLoading(false)
    }
  }, [hydrateForm, notify])

  useEffect(() => {
    void load()
  }, [load])

  const logout = async () => {
    await auth('/auth/logout', {}).catch(() => null)
    location.replace('/look-login')
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setToast(null)
    try {
      const updated = await apiJson<SmtpSettingsView>('/settings', 'PUT', {
        enabled,
        host: host.trim(),
        port: Number(port),
        encryption,
        username: username.trim(),
        password: password.trim() || undefined,
        fromEmail: fromEmail.trim(),
        fromName: fromName.trim(),
      })
      hydrateForm(updated)
      notify('ok', 'SMTP 发信配置已加密保存并即时生效')
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '保存 SMTP 配置失败')
    } finally {
      setSaving(false)
    }
  }

  const handleVerify = async (useDraft: boolean) => {
    setVerifying(true)
    setToast(null)
    try {
      const body = useDraft
        ? {
            host: host.trim(),
            port: Number(port),
            encryption,
            username: username.trim(),
            password: password.trim() || undefined,
            fromEmail: fromEmail.trim() || undefined,
            fromName: fromName.trim() || undefined,
          }
        : {}
      const result = await apiJson<VerifyResult>('/verify', 'POST', body)
      setVerifyResult(result)
      notify(result.ok ? 'ok' : 'err', result.ok ? `连接校验成功 (${result.latencyMs}ms)` : `连接校验失败：${result.message}`)
      const refreshed = await apiJson<SmtpSettingsView>('/settings', 'GET')
      setSettings(refreshed)
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '连接校验请求失败')
    } finally {
      setVerifying(false)
    }
  }

  const handleTestSend = async (e: React.FormEvent) => {
    e.preventDefault()
    setSending(true)
    setToast(null)
    try {
      const result = await apiJson<TestSendResult>('/test-send', 'POST', { to: testTo.trim() })
      setSendResult(result)
      notify(result.ok ? 'ok' : 'err', result.ok ? `测试邮件已投递至 ${result.to} (${result.latencyMs}ms)` : `发送失败：${result.message}`)
      const refreshed = await apiJson<SmtpSettingsView>('/settings', 'GET')
      setSettings(refreshed)
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '测试发信请求失败')
    } finally {
      setSending(false)
    }
  }

  const statusTone = !settings
    ? 'bg-surface-container text-on-surface-variant'
    : settings.source === 'unconfigured'
      ? 'bg-warning-container text-on-warning-container'
      : settings.enabled
        ? 'bg-success-container text-on-success-container'
        : 'bg-surface-container text-on-surface-variant'

  const statusText = !settings
    ? '加载中'
    : settings.source === 'unconfigured'
      ? '未配置'
      : settings.enabled
        ? '已启用'
        : '已停用'

  return (
    <Shell
      page={SMTP_PAGE}
      allowedPages={permitted}
      adminName={admin.name}
      role={admin.roles[0]}
      onLogout={logout}
      onRefresh={() => void load()}
      actions={
        <button
          type="button"
          onClick={() => void handleVerify(false)}
          disabled={verifying || loading}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded bg-primary px-3 text-xs font-medium text-on-primary hover:opacity-95 disabled:opacity-50"
        >
          <Icon name="verified_user" size={16} />
          {verifying ? '正在握手校验...' : '校验线上连接'}
        </button>
      }
    >
      <main className="flex-1 p-6 flex flex-col gap-6 max-w-[1600px] w-full mx-auto min-w-0" data-page-id={SMTP_PAGE.id}>
        <SectionTabs page={SMTP_PAGE} allowedPages={permitted} />
        {toast && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 rounded border px-4 py-2.5 text-sm ${
              toast.kind === 'ok'
                ? 'border-success/30 bg-success-container text-on-success-container'
                : 'border-error/30 bg-error-container text-on-error-container'
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="shrink-0 text-xs underline opacity-80 hover:opacity-100"
            >
              关闭
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="min-w-0 rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center justify-between text-xs text-on-surface-variant">
              <span>发信服务状态</span>
              <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${statusTone}`}>{statusText}</span>
            </div>
            <div className="mt-2 text-lg font-semibold text-on-surface">
              {settings ? sourceLabel(settings.source) : '—'}
            </div>
            <div className="mt-1 text-xs text-on-surface-variant">
              {settings?.updatedAt ? `最近保存 ${formatTime(settings.updatedAt)}` : '沿用服务端初始环境参数'}
            </div>
          </div>

          <div className="min-w-0 rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center justify-between text-xs text-on-surface-variant">
              <span>SMTP 服务器</span>
              <span className="rounded bg-surface-container px-2 py-0.5 text-[11px] uppercase text-on-surface-variant">
                {settings?.encryption || encryption}
              </span>
            </div>
            <div className="mt-2 truncate font-mono text-base font-semibold text-on-surface">
              {settings ? `${settings.host}:${settings.port}` : '—'}
            </div>
            <div className="mt-1 text-xs text-on-surface-variant">非本机地址强制 TLS / STARTTLS</div>
          </div>

          <div className="min-w-0 rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center justify-between text-xs text-on-surface-variant">
              <span>默认发件身份</span>
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  settings?.hasPassword
                    ? 'bg-info-container text-on-info-container'
                    : 'bg-warning-container text-on-warning-container'
                }`}
              >
                {settings?.hasPassword ? '授权码已配置' : '缺少授权码'}
              </span>
            </div>
            <div className="mt-2 truncate text-base font-semibold text-on-surface">
              {settings?.fromName || '—'}
            </div>
            <div className="mt-1 truncate font-mono text-xs text-on-surface-variant">
              {settings?.fromEmail || settings?.username || '未填写发件邮箱'}
            </div>
          </div>

          <div className="min-w-0 rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center justify-between text-xs text-on-surface-variant">
              <span>最近连通检测</span>
              {settings?.lastTestStatus && (
                <span
                  className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                    settings.lastTestStatus === 'ok'
                      ? 'bg-success-container text-on-success-container'
                      : 'bg-error-container text-on-error-container'
                  }`}
                >
                  {settings.lastTestStatus === 'ok' ? '正常' : '异常'}
                </span>
              )}
            </div>
            <div className="mt-2 text-base font-semibold text-on-surface">
              {formatTime(settings?.lastVerifiedAt ?? verifyResult?.verifiedAt ?? null)}
            </div>
            <div className="mt-1 truncate text-xs text-on-surface-variant">
              {settings?.lastTestMessage || verifyResult?.message || '点击右上角“校验线上连接”立即检测'}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <form
            onSubmit={handleSave}
            className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface p-5 xl:col-span-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div>
                <h2 className="text-base font-semibold text-on-surface">SMTP 服务器与发件配置</h2>
                <p className="mt-0.5 text-xs text-on-surface-variant">
                  用于管理员密码重置验证码及系统通知邮件，保存后以 AES-256-GCM 密文落库并覆盖默认环境变量。
                </p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded border border-border bg-surface-container-low px-3 py-1.5 text-xs font-medium text-on-surface">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                <span>启用发信服务</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-on-surface-variant">常用预设</span>
              {PRESETS.map((preset) => (
                <button
                  key={preset.host}
                  type="button"
                  onClick={() => {
                    setHost(preset.host)
                    setPort(String(preset.port))
                    setEncryption(preset.encryption)
                  }}
                  className="max-w-full rounded border border-border bg-surface-container-low px-2.5 py-1 text-left text-xs text-on-surface hover:bg-surface-container"
                  title={preset.note}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <label className="flex flex-col gap-1.5 md:col-span-2">
                <span className="text-xs font-medium text-on-surface-variant">SMTP 主机地址</span>
                <input
                  type="text"
                  required
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="smtp.exmail.qq.com"
                  className="h-9 rounded border border-border bg-surface-container-low px-3 font-mono text-sm text-on-surface"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-on-surface-variant">端口</span>
                <input
                  type="number"
                  required
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="h-9 rounded border border-border bg-surface-container-low px-3 font-mono text-sm text-on-surface"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-on-surface-variant">传输加密</span>
                <select
                  value={encryption}
                  onChange={(e) => {
                    const next = e.target.value as SmtpEncryption
                    setEncryption(next)
                    if (next === 'tls' && port === '587') setPort('465')
                    if (next === 'starttls' && port === '465') setPort('587')
                  }}
                  className="h-9 rounded border border-border bg-surface-container-low px-3 text-sm text-on-surface"
                >
                  <option value="tls">TLS / SSL（推荐 465）</option>
                  <option value="starttls">STARTTLS（推荐 587）</option>
                  <option value="none">不加密（仅限本机联调）</option>
                </select>
              </label>
              <label className="flex flex-col gap-1.5 md:col-span-2">
                <span className="text-xs font-medium text-on-surface-variant">SMTP 登录账号</span>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="support@supdance.com"
                  className="h-9 rounded border border-border bg-surface-container-low px-3 font-mono text-sm text-on-surface"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-on-surface-variant">
                  SMTP 授权码 / 密码 {settings?.hasPassword ? '（留空则沿用已保存授权码）' : '（必填）'}
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={settings?.hasPassword ? settings.maskedPassword : AUTH_CODE_HINT}
                  className="h-9 rounded border border-border bg-surface-container-low px-3 font-mono text-sm text-on-surface"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-on-surface-variant">发件人邮箱（From）</span>
                <input
                  type="email"
                  required
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  placeholder="support@supdance.com"
                  className="h-9 rounded border border-border bg-surface-container-low px-3 font-mono text-sm text-on-surface"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-on-surface-variant">发件人显示名称</span>
                <input
                  type="text"
                  required
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  placeholder="存档期"
                  className="h-9 rounded border border-border bg-surface-container-low px-3 text-sm text-on-surface"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                disabled={verifying || loading}
                onClick={() => void handleVerify(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded border border-border bg-surface px-3.5 text-xs font-medium text-on-surface hover:bg-surface-container-low disabled:opacity-50"
              >
                <Icon name="network_check" size={16} />
                {verifying ? '检测中...' : '测试表单参数连接'}
              </button>
              <button
                type="submit"
                disabled={saving || loading}
                className="inline-flex h-9 items-center gap-1.5 rounded bg-primary px-4 text-xs font-medium text-on-primary hover:opacity-95 disabled:opacity-50"
              >
                <Icon name="save" size={16} />
                {saving ? '保存中...' : '保存并启用配置'}
              </button>
            </div>
          </form>

          <div className="flex min-w-0 flex-col gap-4">
            <form onSubmit={handleTestSend} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
              <div className="border-b border-border pb-2.5">
                <h2 className="text-base font-semibold text-on-surface">发送测试邮件</h2>
                <p className="mt-0.5 text-xs text-on-surface-variant">
                  使用当前已生效的 SMTP 配置发送一封真实测试邮件，验证发件身份和投递链路。
                </p>
              </div>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-on-surface-variant">收件人邮箱</span>
                <input
                  type="email"
                  required
                  value={testTo}
                  onChange={(e) => setTestTo(e.target.value)}
                  placeholder="admin@supdance.com"
                  className="h-9 rounded border border-border bg-surface-container-low px-3 font-mono text-sm text-on-surface"
                />
              </label>
              <button
                type="submit"
                disabled={sending || loading}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded bg-primary px-4 text-xs font-medium text-on-primary hover:opacity-95 disabled:opacity-50"
              >
                <Icon name="send" size={16} />
                {sending ? '正在投递测试邮件...' : '发送测试邮件'}
              </button>

              {verifyResult && (
                <div
                  className={`rounded border p-3 text-xs ${
                    verifyResult.ok
                      ? 'border-success/30 bg-success-container text-on-success-container'
                      : 'border-error/30 bg-error-container text-on-error-container'
                  }`}
                >
                  <div className="font-medium">
                    最近连接握手 · {verifyResult.ok ? '通过' : '失败'}（{verifyResult.latencyMs}ms）
                  </div>
                  <div className="mt-1 opacity-90">
                    {verifyResult.host}:{verifyResult.port} ({verifyResult.encryption.toUpperCase()})
                  </div>
                  <div className="mt-0.5 opacity-90">{verifyResult.message}</div>
                </div>
              )}

              {sendResult && (
                <div
                  className={`rounded border p-3 text-xs ${
                    sendResult.ok
                      ? 'border-success/30 bg-success-container text-on-success-container'
                      : 'border-error/30 bg-error-container text-on-error-container'
                  }`}
                >
                  <div className="font-medium">
                    测试邮件 · {sendResult.ok ? '已投递' : '失败'}（{sendResult.latencyMs}ms）
                  </div>
                  <div className="mt-1 opacity-90">收件人 {sendResult.to}</div>
                  <div className="mt-0.5 opacity-90">{sendResult.message}</div>
                </div>
              )}
            </form>

            <div className="rounded-lg border border-border bg-surface p-4 text-xs text-on-surface-variant">
              <div className="font-semibold text-on-surface">安全与权限说明</div>
              <ul className="mt-2 list-disc space-y-1.5 pl-4">
                <li>超级管理员在登录会话内无需重复验证；其他角色按敏感操作策略确认身份。</li>
                <li>授权码以 AES-256-GCM 密文存储于数据库，接口永不回传明文。</li>
                <li>管理员登录页“找回密码”会自动读取此处生效的 SMTP 配置发送验证码。</li>
                <li>修改参数、握手校验与发送测试邮件均写入不可篡改审计日志。</li>
              </ul>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-on-surface">最近 SMTP 操作审计</h2>
            <span className="text-xs text-on-surface-variant">最近 10 条记录</span>
          </div>
          {!settings || settings.recentAudit.length === 0 ? (
            <div className="rounded border border-dashed border-border py-6 text-center text-xs text-on-surface-variant">
              暂无 SMTP 操作审计记录
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-on-surface-variant">
                    <th className="py-2 pr-4 font-medium">时间</th>
                    <th className="py-2 pr-4 font-medium">操作</th>
                    <th className="py-2 pr-4 font-medium">管理员</th>
                    <th className="py-2 font-medium">详情摘要</th>
                  </tr>
                </thead>
                <tbody>
                  {settings.recentAudit.map((item) => (
                    <tr key={item.id} className="border-b border-border/60 last:border-0">
                      <td className="whitespace-nowrap py-2 pr-4 font-mono text-on-surface-variant">
                        {formatTime(item.createdAt)}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-4 font-medium text-on-surface">
                        {auditActionLabel(item.action)}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-4 text-on-surface">{item.actorName}</td>
                      <td className="py-2 text-on-surface-variant">{summarizeAudit(item)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </Shell>
  )
}
