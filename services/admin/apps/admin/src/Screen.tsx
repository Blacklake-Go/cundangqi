import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { pages, href, allowed, validParameter } from '@cundangqi/admin-permissions'
import { hasRecentVerification, usesPasswordOnly, type Admin } from '@cundangqi/contracts'
import SignIn from './SignIn'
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
  if (!page) notFound()
  const jar = await cookies()
  const token = jar.get('__Host-cdq-admin')?.value
  if (!page.permission) {
    if (page.path === '/login/mfa' && !jar.has('__Host-cdq-mfa') && !token) redirect('/look-login')
    if (page.path === '/403' && !token) redirect('/look-login')
    return <SignIn path={page.path} />
  }
  const param = Object.values(await params)[0]
  if (page.path.includes('[') && (!param || !validParameter(page, param))) notFound()
  const path = href(page, param)
  const login = '/look-login?redirect=' + encodeURIComponent(path)
  if (!token || !/^[-\w]{43}$/.test(token)) redirect(login)
  const result = await fetch(
    (process.env.ADMIN_API_URL || 'http://127.0.0.1:4100') + '/api/v1/admin/auth/me',
    { headers: { cookie: '__Host-cdq-admin=' + token }, cache: 'no-store' },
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
