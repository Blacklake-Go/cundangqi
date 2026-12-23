import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { pages } from '@cundangqi/admin-permissions'
import SignIn from './SignIn'

export default async function AuthScreen({ id }: { id: string }) {
  const page = pages.find((p) => p.id === id)
  if (!page || page.permission) notFound()
  const jar = await cookies()
  const token = jar.get('__Host-cdq-admin')?.value
  if (page.path === '/login/mfa' && !jar.has('__Host-cdq-mfa') && !token) redirect('/look-login')
  if (page.path === '/403' && !token) redirect('/look-login')
  return <SignIn path={page.path} />
}
