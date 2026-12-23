import { cookies, headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { pages, href, allowed, validParameter } from '@cundangqi/admin-permissions'
import { hasRecentVerification, usesPasswordOnly, type Admin } from '@cundangqi/contracts'
import Console from './Console'
import { verificationPath } from './verification'
export default async function Screen({
  id,
  params,
}: {
  id: string
  params: Promise<Record<string, string>>
}) {
  const page = pages.find((p) => p.id === id)
  if (!page || !page.permission) notFound()
  const jar = await cookies()
  const incoming = await headers()
  const forwardedFor = incoming.get('x-forwarded-for')
  const userAgent = incoming.get('user-agent')?.slice(0, 200)
  const token = jar.get('__Host-cdq-admin')?.value
  const param = Object.values(await params)[0]
  if (page.path.includes('[') && (!param || !validParameter(page, param))) notFound()
  const path = href(page, param)
  const login = '/look-login?redirect=' + encodeURIComponent(path)
  if (!token || !/^[-\w]{43}$/.test(token)) redirect(login)
  const result = await fetch(
    (process.env.ADMIN_API_URL || 'http://127.0.0.1:4100') + '/api/v1/admin/auth/me',
    { headers: { cookie: '__Host-cdq-admin=' + token, ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}), ...(userAgent ? { 'user-agent': userAgent } : {}) }, cache: 'no-store', signal: AbortSignal.timeout(5000) },
  )
  if (result.status === 401 || result.status === 403) redirect(login)
  if (!result.ok) throw Error('管理员服务暂不可用')
  const admin: Admin = (await result.json()).data
  if (!allowed(page, admin))
    redirect('/403?required=' + encodeURIComponent(page.permission) + '&roles=' + admin.roles.join(','))
  if (page.stepUp && !hasRecentVerification(admin))
    redirect(verificationPath(path, usesPasswordOnly(admin.roles)))
  return <Console key={path} id={id} path={path} admin={admin} />
}
