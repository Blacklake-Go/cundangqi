'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { allowed, pages, type Page } from '@cundangqi/admin-permissions'
import type { Admin } from '@cundangqi/contracts'
import { auth } from '@cundangqi/api-client/admin'
import { Icon, SectionTabs, Shell } from './design'
import { verificationPath } from './verification'

type ConfigSource = 'database' | 'env' | 'unconfigured'

interface SmsAuditItem {
  id: string
  action: string
  actorName: string
  createdAt: string | null
  summary: Record<string, unknown>
}

interface SmsSettingsView {
  source: ConfigSource
  enabled: boolean
  provider: 'volcengine'
  hasAccessKeyId: boolean
  accessKeyIdHint: string
  hasSecretAccessKey: boolean
  hasSessionToken: boolean
  smsAccount: string
  templateCodeKey: string
  cnSign: string
  cnLoginTemplateId: string
  cnFirstLoginTemplateId: string
  cnChangeCurrentTemplateId: string
  cnChangeNewTemplateId: string
  cnLinkTemplateId: string
  cnUnlinkTemplateId: string
  cnMergeTemplateId: string
  intlSign: string
  intlLoginTemplateId: string
  intlFirstLoginTemplateId: string
  intlChangeCurrentTemplateId: string
  intlChangeNewTemplateId: string
  intlLinkTemplateId: string
  intlUnlinkTemplateId: string
  intlMergeTemplateId: string
  cnReady: boolean
  intlReady: boolean
  regions: string[]
  lastVerifiedAt: string | null
  lastSendStatus: 'ok' | 'error' | null
  lastSendMessage: string | null
  updatedAt: string | null
  recentAudit: SmsAuditItem[]
}

const SMS_PAGE: Page = {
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

async function apiJson<T>(path: string, method: 'GET' | 'PUT' = 'GET', body?: object): Promise<T> {
  const res = await fetch('/api/v1/admin/sms' + path, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (res.status === 401) {
    window.location.replace('/look-login?redirect=' + encodeURIComponent('/system/sms'))
    throw new Error('登录状态已失效，请重新登录')
  }
  if (res.status === 403) {
    const data = await res.json().catch(() => null)
    const code = data?.error?.code
    if (code === 'MFA_REQUIRED' || code === 'PASSWORD_REQUIRED') {
      window.location.replace(verificationPath('/system/sms', code === 'PASSWORD_REQUIRED'))
    }
    throw new Error(data?.error?.message || '需要重新完成安全验证')
  }
  const payload = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(payload?.error?.message || `请求失败（${res.status}）`)
  }
  return (payload?.data ?? payload) as T
}

function formatTime(value: string | null) {
  if (!value) return '尚未记录'
  const ts = Date.parse(value)
  if (!Number.isFinite(ts)) return value
  return new Date(ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

const inputClass =
  'w-full h-10 px-3 rounded border border-border bg-surface text-body-md text-on-surface focus:outline-none focus:border-primary'

export default function SmsConsole({ admin }: { admin: Admin }) {
  const nav = useMemo(() => pages.filter((p) => allowed(p, admin)), [admin])
  const [settings, setSettings] = useState<SmsSettingsView | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [enabled, setEnabled] = useState(false)
  const [accessKeyId, setAccessKeyId] = useState('')
  const [secretAccessKey, setSecretAccessKey] = useState('')
  const [sessionToken, setSessionToken] = useState('')
  const [clearSessionToken, setClearSessionToken] = useState(false)
  const [smsAccount, setSmsAccount] = useState('')
  const [templateCodeKey, setTemplateCodeKey] = useState('code')
  const [cnSign, setCnSign] = useState('')
  const [cnLoginTemplateId, setCnLoginTemplateId] = useState('')
  const [cnFirstLoginTemplateId, setCnFirstLoginTemplateId] = useState('')
  const [cnChangeCurrentTemplateId, setCnChangeCurrentTemplateId] = useState('')
  const [cnChangeNewTemplateId, setCnChangeNewTemplateId] = useState('')
  const [cnLinkTemplateId, setCnLinkTemplateId] = useState('')
  const [cnUnlinkTemplateId, setCnUnlinkTemplateId] = useState('')
  const [cnMergeTemplateId, setCnMergeTemplateId] = useState('')
  const [intlSign, setIntlSign] = useState('')
  const [intlLoginTemplateId, setIntlLoginTemplateId] = useState('')
  const [intlFirstLoginTemplateId, setIntlFirstLoginTemplateId] = useState('')
  const [intlChangeCurrentTemplateId, setIntlChangeCurrentTemplateId] = useState('')
  const [intlChangeNewTemplateId, setIntlChangeNewTemplateId] = useState('')
  const [intlLinkTemplateId, setIntlLinkTemplateId] = useState('')
  const [intlUnlinkTemplateId, setIntlUnlinkTemplateId] = useState('')
  const [intlMergeTemplateId, setIntlMergeTemplateId] = useState('')

  const hydrate = useCallback((data: SmsSettingsView) => {
    setSettings(data)
    setEnabled(data.enabled)
    setAccessKeyId('')
    setSecretAccessKey('')
    setSessionToken('')
    setClearSessionToken(false)
    setSmsAccount(data.smsAccount)
    setTemplateCodeKey(data.templateCodeKey || 'code')
    setCnSign(data.cnSign)
    setCnLoginTemplateId(data.cnLoginTemplateId)
    setCnFirstLoginTemplateId(data.cnFirstLoginTemplateId)
    setCnChangeCurrentTemplateId(data.cnChangeCurrentTemplateId)
    setCnChangeNewTemplateId(data.cnChangeNewTemplateId)
    setCnLinkTemplateId(data.cnLinkTemplateId)
    setCnUnlinkTemplateId(data.cnUnlinkTemplateId)
    setCnMergeTemplateId(data.cnMergeTemplateId)
    setIntlSign(data.intlSign)
    setIntlLoginTemplateId(data.intlLoginTemplateId)
    setIntlFirstLoginTemplateId(data.intlFirstLoginTemplateId)
    setIntlChangeCurrentTemplateId(data.intlChangeCurrentTemplateId)
    setIntlChangeNewTemplateId(data.intlChangeNewTemplateId)
    setIntlLinkTemplateId(data.intlLinkTemplateId)
    setIntlUnlinkTemplateId(data.intlUnlinkTemplateId)
    setIntlMergeTemplateId(data.intlMergeTemplateId)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await apiJson<SmsSettingsView>('/settings')
      hydrate(data)
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载短信配置失败')
    } finally {
      setLoading(false)
    }
  }, [hydrate])

  useEffect(() => {
    void load()
  }, [load])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const updated = await apiJson<SmsSettingsView>('/settings', 'PUT', {
        enabled,
        ...(accessKeyId.trim() ? { accessKeyId: accessKeyId.trim() } : {}),
        ...(secretAccessKey.trim() ? { secretAccessKey: secretAccessKey.trim() } : {}),
        ...(sessionToken.trim() ? { sessionToken: sessionToken.trim() } : {}),
        ...(clearSessionToken ? { clearSessionToken: true } : {}),
        smsAccount: smsAccount.trim(),
        templateCodeKey: templateCodeKey.trim() || 'code',
        cnSign: cnSign.trim(),
        cnLoginTemplateId: cnLoginTemplateId.trim(),
        cnFirstLoginTemplateId: cnFirstLoginTemplateId.trim(),
        cnChangeCurrentTemplateId: cnChangeCurrentTemplateId.trim(),
        cnChangeNewTemplateId: cnChangeNewTemplateId.trim(),
        cnLinkTemplateId: cnLinkTemplateId.trim(),
        cnUnlinkTemplateId: cnUnlinkTemplateId.trim(),
        cnMergeTemplateId: cnMergeTemplateId.trim(),
        intlSign: intlSign.trim(),
        intlLoginTemplateId: intlLoginTemplateId.trim(),
        intlFirstLoginTemplateId: intlFirstLoginTemplateId.trim(),
        intlChangeCurrentTemplateId: intlChangeCurrentTemplateId.trim(),
        intlChangeNewTemplateId: intlChangeNewTemplateId.trim(),
        intlLinkTemplateId: intlLinkTemplateId.trim(),
        intlUnlinkTemplateId: intlUnlinkTemplateId.trim(),
        intlMergeTemplateId: intlMergeTemplateId.trim(),
      })
      hydrate(updated)
      setNotice(
        updated.enabled
          ? `已保存并启用（支持号段：${updated.regions.join('、') || '无'}），约 15 秒内自动同步至 Web、App、小程序和 Mac。`
          : '已保存配置，当前已停用短信登录。',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存短信配置失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Shell
      page={SMS_PAGE}
      allowedPages={nav}
      adminName={admin.name}
      role={admin.roles[0]}
      onLogout={async () => {
        await auth('/auth/logout', {}).catch(() => null)
        location.replace('/look-login')
      }}
      onRefresh={() => void load()}
    >
      <main className="flex-1 p-6 flex flex-col gap-6 max-w-[1600px] w-full mx-auto min-w-0" data-page-id={SMS_PAGE.id}>
        <SectionTabs page={SMS_PAGE} allowedPages={nav} />

        <section className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-headline text-headline-lg text-on-surface flex items-center gap-2">
              <Icon name="sms" size={24} />
              <span>火山引擎短信服务配置</span>
            </h1>
            <p className="font-body text-body-sm text-on-surface-variant">
              在后台填写密钥、消息组 ID、签名和模板并开启后，Web、App、小程序、Mac 四端将自动启用短信验证码登录，无需修改各端 .env 或重新发版。
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-label-sm">
            <span
              className={
                settings?.enabled
                  ? 'px-2.5 py-1 rounded-full bg-success-container text-on-success-container'
                  : 'px-2.5 py-1 rounded-full bg-surface-container text-on-surface-variant'
              }
            >
              {settings?.enabled ? '已启用' : '未启用'}
            </span>
            <span
              className={
                settings?.cnReady
                  ? 'px-2.5 py-1 rounded-full bg-primary-container text-on-primary-container'
                  : 'px-2.5 py-1 rounded-full bg-warning-container text-on-warning-container'
              }
            >
              国内 +86：{settings?.cnReady ? '就绪' : '待完善'}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-surface-container text-on-surface-variant">
              来源：{settings?.source === 'database' ? '后台数据库' : settings?.source === 'env' ? '环境变量' : '未配置'}
            </span>
          </div>
        </section>

        {error && (
          <div role="alert" className="rounded-lg border border-danger bg-danger-container text-on-danger-container px-4 py-3 text-body-sm">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="rounded-lg border border-success bg-success-container text-on-success-container px-4 py-3 text-body-sm">
            {notice}
          </div>
        )}

        {loading ? (
          <div className="rounded-lg border border-border bg-surface p-8 text-center text-body-md text-on-surface-variant">
            正在加载短信服务配置…
          </div>
        ) : (
          <form onSubmit={handleSave} className="flex flex-col gap-5">
            <div className="rounded-lg border border-border bg-surface p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-4 border-b border-border pb-3">
                <div>
                  <h2 className="font-title text-title-md text-on-surface">核心开关与火山引擎凭据</h2>
                  <p className="text-body-sm text-on-surface-variant">
                    密钥均使用 AES-256-GCM 加密写入管理库，前端不回显明文；留空保存则保留现有密钥。
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-body-md cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span className="font-label">全端启用短信登录</span>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5 text-body-sm">
                  <span className="font-label text-on-surface">
                    AccessKey ID {settings?.hasAccessKeyId ? `（当前：${settings.accessKeyIdHint}）` : ''}
                  </span>
                  <input
                    type="password"
                    autoComplete="off"
                    value={accessKeyId}
                    onChange={(e) => setAccessKeyId(e.target.value)}
                    placeholder={settings?.hasAccessKeyId ? '留空保留现有 AccessKey ID' : '填写火山引擎 IAM AccessKey ID'}
                    className={inputClass}
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-body-sm">
                  <span className="font-label text-on-surface">
                    Secret Access Key {settings?.hasSecretAccessKey ? '（已加密保存）' : ''}
                  </span>
                  <input
                    type="password"
                    autoComplete="off"
                    value={secretAccessKey}
                    onChange={(e) => setSecretAccessKey(e.target.value)}
                    placeholder={settings?.hasSecretAccessKey ? '留空保留现有 Secret Access Key' : '填写火山引擎 Secret Access Key'}
                    className={inputClass}
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-body-sm">
                  <span className="font-label text-on-surface">消息组 ID（SmsAccount）</span>
                  <input
                    type="text"
                    value={smsAccount}
                    onChange={(e) => setSmsAccount(e.target.value)}
                    placeholder="例如：89741847"
                    className={inputClass + ' font-mono'}
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-body-sm">
                  <span className="font-label text-on-surface">验证码变量名（TemplateCodeKey）</span>
                  <input
                    type="text"
                    value={templateCodeKey}
                    onChange={(e) => setTemplateCodeKey(e.target.value)}
                    placeholder="默认 code"
                    className={inputClass + ' font-mono'}
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-body-sm md:col-span-2">
                  <span className="font-label text-on-surface">
                    Session Token（可选，仅 STS 临时凭据使用）{settings?.hasSessionToken ? '（已保存）' : ''}
                  </span>
                  <div className="flex items-center gap-3">
                    <input
                      type="password"
                      autoComplete="off"
                      value={sessionToken}
                      onChange={(e) => {
                        setSessionToken(e.target.value)
                        if (e.target.value) setClearSessionToken(false)
                      }}
                      placeholder={settings?.hasSessionToken ? '留空保留现有 Token' : '永久子账号 AK/SK 可留空'}
                      className={inputClass}
                    />
                    {settings?.hasSessionToken && (
                      <label className="inline-flex items-center gap-1.5 text-body-sm whitespace-nowrap cursor-pointer">
                        <input
                          type="checkbox"
                          checked={clearSessionToken}
                          onChange={(e) => setClearSessionToken(e.target.checked)}
                        />
                        清除
                      </label>
                    )}
                  </div>
                </label>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-surface p-5 flex flex-col gap-4">
              <h2 className="font-title text-title-md text-on-surface border-b border-border pb-3">
                中国大陆（+86）短信签名与登录模板
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5 text-body-sm">
                  <span className="font-label text-on-surface">国内短信签名</span>
                  <input
                    type="text"
                    value={cnSign}
                    onChange={(e) => setCnSign(e.target.value)}
                    placeholder="例如：青杉文媛"
                    className={inputClass}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-body-sm">
                  <span className="font-label text-on-surface">国内登录 / 注册模板 ID</span>
                  <input
                    type="text"
                    value={cnLoginTemplateId}
                    onChange={(e) => setCnLoginTemplateId(e.target.value)}
                    placeholder="例如：S1T_1y2pbw59qn5du"
                    className={inputClass + ' font-mono'}
                  />
                </label>
              </div>

              <details className="rounded border border-border bg-surface-container-low p-3">
                <summary className="cursor-pointer font-label text-body-sm text-on-surface">
                  国内其他用途模板（可选：首登 / 换绑 / 绑定 / 解绑 / 合并冲突）
                </summary>
                <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 text-body-sm">
                    <span>首登模板 ID</span>
                    <input className={inputClass + ' font-mono'} value={cnFirstLoginTemplateId} onChange={(e) => setCnFirstLoginTemplateId(e.target.value)} />
                  </label>
                  <label className="flex flex-col gap-1 text-body-sm">
                    <span>换绑验证原手机模板 ID</span>
                    <input className={inputClass + ' font-mono'} value={cnChangeCurrentTemplateId} onChange={(e) => setCnChangeCurrentTemplateId(e.target.value)} />
                  </label>
                  <label className="flex flex-col gap-1 text-body-sm">
                    <span>换绑验证新手机模板 ID</span>
                    <input className={inputClass + ' font-mono'} value={cnChangeNewTemplateId} onChange={(e) => setCnChangeNewTemplateId(e.target.value)} />
                  </label>
                  <label className="flex flex-col gap-1 text-body-sm">
                    <span>绑定手机模板 ID</span>
                    <input className={inputClass + ' font-mono'} value={cnLinkTemplateId} onChange={(e) => setCnLinkTemplateId(e.target.value)} />
                  </label>
                  <label className="flex flex-col gap-1 text-body-sm">
                    <span>解绑验证模板 ID</span>
                    <input className={inputClass + ' font-mono'} value={cnUnlinkTemplateId} onChange={(e) => setCnUnlinkTemplateId(e.target.value)} />
                  </label>
                  <label className="flex flex-col gap-1 text-body-sm">
                    <span>账号冲突合并模板 ID</span>
                    <input className={inputClass + ' font-mono'} value={cnMergeTemplateId} onChange={(e) => setCnMergeTemplateId(e.target.value)} />
                  </label>
                </div>
              </details>
            </div>

            <details className="rounded-lg border border-border bg-surface p-5">
              <summary className="cursor-pointer font-title text-title-md text-on-surface">
                国际 / 港澳台（+852 / +853 / +886 / +1，可选暂缓）
              </summary>
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-body-sm">
                  <span>国际短信签名</span>
                  <input className={inputClass} value={intlSign} onChange={(e) => setIntlSign(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-body-sm">
                  <span>国际登录模板 ID</span>
                  <input className={inputClass + ' font-mono'} value={intlLoginTemplateId} onChange={(e) => setIntlLoginTemplateId(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-body-sm">
                  <span>国际首登模板 ID</span>
                  <input className={inputClass + ' font-mono'} value={intlFirstLoginTemplateId} onChange={(e) => setIntlFirstLoginTemplateId(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-body-sm">
                  <span>国际换绑原手机模板 ID</span>
                  <input className={inputClass + ' font-mono'} value={intlChangeCurrentTemplateId} onChange={(e) => setIntlChangeCurrentTemplateId(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-body-sm">
                  <span>国际换绑新手机模板 ID</span>
                  <input className={inputClass + ' font-mono'} value={intlChangeNewTemplateId} onChange={(e) => setIntlChangeNewTemplateId(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-body-sm">
                  <span>国际绑定模板 ID</span>
                  <input className={inputClass + ' font-mono'} value={intlLinkTemplateId} onChange={(e) => setIntlLinkTemplateId(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-body-sm">
                  <span>国际解绑模板 ID</span>
                  <input className={inputClass + ' font-mono'} value={intlUnlinkTemplateId} onChange={(e) => setIntlUnlinkTemplateId(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-body-sm">
                  <span>国际合并冲突模板 ID</span>
                  <input className={inputClass + ' font-mono'} value={intlMergeTemplateId} onChange={(e) => setIntlMergeTemplateId(e.target.value)} />
                </label>
              </div>
            </details>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="text-body-sm text-on-surface-variant">
                最近真实发送校验：{formatTime(settings?.lastVerifiedAt ?? null)}
                {settings?.lastSendMessage ? `（${settings.lastSendStatus === 'ok' ? '成功' : '失败'}：${settings.lastSendMessage}）` : ''}
              </div>
              <button
                type="submit"
                disabled={saving}
                className="h-10 px-5 rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-50"
              >
                {saving ? '保存中…' : '保存并应用到全端'}
              </button>
            </div>
          </form>
        )}

        {settings && settings.recentAudit.length > 0 && (
          <div className="rounded-lg border border-border bg-surface p-5">
            <h2 className="font-title text-title-md text-on-surface mb-3">最近配置审计</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-body-sm">
                <thead>
                  <tr className="border-b border-border text-left text-on-surface-variant">
                    <th className="py-2 pr-4">时间</th>
                    <th className="py-2 pr-4">操作人</th>
                    <th className="py-2 pr-4">动作</th>
                    <th className="py-2">摘要</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {settings.recentAudit.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-4 font-mono whitespace-nowrap">{formatTime(row.createdAt)}</td>
                      <td className="py-2 pr-4">{row.actorName}</td>
                      <td className="py-2 pr-4 font-mono">{row.action}</td>
                      <td className="py-2 text-on-surface-variant">
                        启用：{row.summary.enabled ? '是' : '否'} / 国内：{row.summary.cnReady ? '就绪' : '未就绪'}
                        {row.summary.credentialsRotated ? ' / 已更新密钥' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </Shell>
  )
}
