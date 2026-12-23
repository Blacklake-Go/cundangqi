'use client'
import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { auth } from '@cundangqi/api-client/admin'
import { matchAdminRoute, pages } from '@cundangqi/admin-permissions'
import { Icon, ThemeToggle } from './design/primitives'
import Image from 'next/image'
import logo from './design/logo-128.webp'

async function offerPasswordSave(email: string, password: string) {
  const PasswordCredential = (window as Window & {
    PasswordCredential?: new (data: { id: string; password: string }) => Credential
  }).PasswordCredential
  if (!PasswordCredential || !navigator.credentials?.store) return
  try {
    await navigator.credentials.store(new PasswordCredential({ id: email, password }))
  } catch {
    // Browser preferences may prevent saving. The sign-in session is already valid.
  }
}

export default function SignIn({ path }: { path: string }) {
  const search = useSearchParams(),
    current = usePathname()
  const change = path === '/login' && search.has('change')
  const confirm = path === '/login' && search.has('confirm')
  const login = path === '/login' && !change,
    mfa = path === '/login/mfa',
    reset = path === '/reset-password',
    denied = path === '/403'
  const [corporate, setCorporate] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [recovery, setRecovery] = useState(false)
  const [isSubmitting, setSubmitting] = useState(false)
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const target = search.get('redirect') || ''
  const next = matchAdminRoute(target)?.permission ? target : '/dashboard'
  const title = change ? '修改密码' : confirm ? '重新确认身份' : pages.find((p) => p.path === path)?.title
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmitting) return
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '').trim().toLowerCase()
    const password = String(form.get('password') ?? '')
    const code = String(form.get('code') ?? '')
    setSubmitting(true)
    setMessage('')
    setError('')
    try {
      if (change) {
        const currentPassword = String(form.get('currentPassword') ?? '')
        await auth('/auth/password/change', { currentPassword, password })
        location.assign('/look-login?changed=1')
      } else if (login) {
        const { data } = await auth('/auth/login', { email, password })
        if (!data.mfaRequired && !confirm) await offerPasswordSave(email, password)
        location.assign(data.mfaRequired ? '/look-login/mfa?redirect=' + encodeURIComponent(next) : next)
      } else if (mfa) {
        await auth('/auth/mfa', { code })
        location.assign(next)
      } else if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'send') {
        await auth('/auth/reset/request', { email })
        setMessage('若账户有效，验证码将发送到企业邮箱。')
      } else {
        await auth('/auth/reset', { email, password, code })
        location.assign('/look-login?reset=1')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '服务连接失败')
    } finally {
      setSubmitting(false)
    }
  }
  return (
    <main className="min-h-screen bg-background grid place-items-center p-6">
      <div className="absolute right-6 top-6">
        <ThemeToggle />
      </div>
      <section className="w-full max-w-[432px] p-8 rounded-lg border border-border bg-surface flex flex-col gap-6">
        <div className="flex items-center gap-3 font-headline text-title-lg">
          <Image src={logo} alt="" width={40} height={40} unoptimized />
          存档期 Admin
        </div>
        <div>
          <h1 className="text-headline-lg font-headline">{title}</h1>
          {denied && (
            <p>
              角色 {search.get('roles')} 缺少权限 {search.get('required')}。
            </p>
          )}
          {path === '/404' && <p className="break-all">未找到路径 {current}</p>}
          {mfa && (
            <p className="text-body-sm text-on-surface-variant mt-2">
              {recovery ? '输入未使用的单次恢复码。' : '请从身份验证器输入 6 位动态口令。'}
            </p>
          )}
        </div>
        {login && !confirm && (
          <div className="flex border-b border-border gap-6">
            {['密码登录', '企业微信'].map((t, i) => (
              <button
                key={t}
                onClick={() => setCorporate(!!i)}
                className={
                  'pb-2 text-title-md ' + (corporate === !!i ? 'text-primary border-b-2 border-primary' : '')
                }
              >
                {t}
              </button>
            ))}
          </div>
        )}
        {login && corporate ? (
          <p role="status">企业微信 SSO 未配置，请使用密码登录。</p>
        ) : login || mfa || reset || change ? (
          <form id={login ? 'admin-sign-in' : undefined} method="post" onSubmit={submit}>
            <fieldset className="flex flex-col gap-4" disabled={!ready}>
              {(login || reset) && (
                <label className="field text-on-surface">
                  企业邮箱
                  <input id="admin-email" name="email" required type="email" autoComplete="username" />
                </label>
              )}
              {(mfa || reset) && (
                <label className="field text-on-surface">
                  {recovery ? '恢复码' : mfa ? '动态口令' : '邮箱验证码'}
                  <input
                    required
                    autoComplete="one-time-code"
                    inputMode={recovery ? 'text' : 'numeric'}
                    pattern={recovery ? '[A-Za-z0-9_\\-]{22,64}' : mfa ? '[0-9]{6}' : '[0-9]{8}'}
                    name="code"
                  />
                </label>
              )}
              {reset && (
                <button type="submit" value="send" formNoValidate disabled={isSubmitting} className="button bg-surface text-on-surface">
                  发送验证码
                </button>
              )}
              {change && (
                <label className="field text-on-surface">
                  当前密码
                  <input type="password" autoComplete="current-password" required name="currentPassword" />
                </label>
              )}
              {(login || reset || change) && (
                <label className="field text-on-surface">
                  {reset || change ? '新密码' : '密码'}
                  <input
                    type="password"
                    autoComplete={reset || change ? 'new-password' : 'current-password'}
                    minLength={reset || change ? 8 : 1}
                    maxLength={128}
                    required
                    id="admin-password"
                    name="password"
                  />
                  {(reset || change) && <small className="text-on-surface-variant">至少 8 个字符，可以使用一句好记的短语。</small>}
                </label>
              )}
              {error && (
                <p role="alert" className="text-danger text-body-sm">
                  {error}
                </p>
              )}
              {(message || search.has('reset') || search.has('changed')) && (
                <p role="status">{message || '密码已更新，请重新登录。'}</p>
              )}
              <button type="submit" className="button primary" disabled={isSubmitting}>
                {isSubmitting ? '正在验证…' : change ? '保存新密码' : confirm ? '确认身份' : login ? '登录' : mfa ? '验证并继续' : '重置密码'}
                <Icon name="arrow_forward" />
              </button>
            </fieldset>
          </form>
        ) : (
          <Link href="/dashboard" className="button primary">
            返回工作台
          </Link>
        )}
        <div className="flex justify-between gap-2 text-label-lg text-primary">
          {change ? <Link href="/dashboard">返回工作台</Link> : !login && <Link href="/look-login">{denied ? '切换账号' : '返回登录'}</Link>}
          {mfa && !search.has('stepUp') && (
            <button onClick={() => setRecovery(!recovery)}>{recovery ? '使用动态口令' : '使用恢复码'}</button>
          )}
          {(login || mfa) && <Link href="/reset-password">忘记密码</Link>}
        </div>
      </section>
    </main>
  )
}
