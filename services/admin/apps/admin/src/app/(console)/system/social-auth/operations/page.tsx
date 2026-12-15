import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { hasRecentVerification, usesPasswordOnly, type Admin } from '@cundangqi/contracts'
import { verificationPath } from '../../../../../verification'
import SocialAuthConsole from '../../../../../SocialAuthConsole'

export default async function SocialAuthOperationsPage() {
  const path = '/system/social-auth/operations'
  const login = '/look-login?redirect=' + encodeURIComponent(path)
  const jar = await cookies()
  const token = jar.get('__Host-cdq-admin')?.value
  if (!token || !/^[-\w]{43}$/.test(token)) redirect(login)
  const result = await fetch(
    (process.env.ADMIN_API_URL || 'http://127.0.0.1:4100') + '/api/v1/admin/auth/me',
    { headers: { cookie: '__Host-cdq-admin=' + token }, cache: 'no-store' },
  )
  if (result.status === 401 || result.status === 403) redirect(login)
  if (!result.ok) throw Error('管理员服务暂不可用')
  const admin: Admin = (await result.json()).data
  if (!admin.permissions.includes('settings:edit')) {
    redirect('/403?required=settings%3Aedit&roles=' + admin.roles.join(','))
  }
  if (!hasRecentVerification(admin)) {
    redirect(verificationPath(path, usesPasswordOnly(admin.roles)))
  }
  return <SocialAuthConsole admin={admin} mode="operations" />
}
