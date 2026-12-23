import { randomBytes, randomUUID } from 'node:crypto'
import { ForbiddenException, HttpException, UnauthorizedException, type ExecutionContext } from '@nestjs/common'
import type { Reflector } from '@nestjs/core'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { invalidateRolePermissionsCache, resolveSessionAdmin } from '../apps/api/src/security/access'
import { digest, token } from '../apps/api/src/security/crypto'
import { AdminAuthGuard, invalidateAllowlistCache, throttleLocal } from '../apps/api/src/security/guard'
import { startTest } from './support'

let test: Awaited<ReturnType<typeof startTest>>
const envKeys = ['ADMIN_ALLOWLIST_CACHE_TTL_MS', 'ADMIN_ROLE_CACHE_TTL_MS', 'ADMIN_AUDIT_READ_MODE'] as const
const origEnv = new Map<string, string | undefined>()

function restoreEnv() {
  for (const key of envKeys) {
    const prev = origEnv.get(key)
    if (prev === undefined) delete process.env[key]
    else process.env[key] = prev
  }
}

beforeAll(async () => {
  for (const key of envKeys) origEnv.set(key, process.env[key])
  test = await startTest()
}, 120000)

afterEach(() => {
  restoreEnv()
  invalidateAllowlistCache(test.db)
  invalidateRolePermissionsCache(test.db)
  invalidateAllowlistCache(test.runtime)
  invalidateRolePermissionsCache(test.runtime)
})

afterAll(async () => {
  restoreEnv()
  await test?.close()
})

function makeContext(controller: string, handler: string, method: string, req: Record<string, unknown>): ExecutionContext {
  const res = { set: () => undefined }
  return {
    getClass: () => ({ name: controller }),
    getHandler: () => ({ name: handler }),
    switchToHttp: () => ({ getRequest: () => ({ method, requestId: randomUUID(), ip: '127.0.0.1', get: () => 'vitest', headers: {}, ...req }), getResponse: () => res }),
  } as unknown as ExecutionContext
}

it('caches empty and CIDR IP allowlist lookups and honors invalidation', async () => {
  process.env.ADMIN_ALLOWLIST_CACHE_TTL_MS = '60000'
  const reflector = { getAllAndOverride: () => 'public' } as unknown as Reflector
  const guard = new AdminAuthGuard(test.db, reflector)
  await expect(guard.canActivate(makeContext('AdminAuthController', 'login', 'GET', {}))).resolves.toBe(true)

  await test.db.query("INSERT INTO admin_ip_allowlist(network) VALUES ('10.0.0.0/8')")
  // Cached allow-all holds until invalidated.
  await expect(guard.canActivate(makeContext('AdminAuthController', 'login', 'GET', { ip: '192.0.2.1' }))).resolves.toBe(true)

  invalidateAllowlistCache(test.db)
  await expect(guard.canActivate(makeContext('AdminAuthController', 'login', 'GET', { ip: '192.0.2.1' }))).rejects.toBeInstanceOf(ForbiddenException)
  await expect(guard.canActivate(makeContext('AdminAuthController', 'login', 'GET', { ip: '10.1.2.3' }))).resolves.toBe(true)
  await test.db.query('DELETE FROM admin_ip_allowlist')
  invalidateAllowlistCache(test.db)
})

it('resolves session admins in one query, caches role permissions, and preserves 401/403 semantics', async () => {
  process.env.ADMIN_ROLE_CACHE_TTL_MS = '60000'
  const id = randomUUID()
  const raw = token()
  await test.db.query('INSERT INTO admin_users(id,email,name,status) VALUES($1,$2,$3,$4)', [id, `perf-${id}@example.test`, 'Perf Admin', 'active'])
  await test.db.query('INSERT INTO admin_user_roles(admin_id,role) VALUES($1,$2)', [id, 'role_support'])
  await test.db.query("INSERT INTO admin_sessions(admin_id,token_hash,expires_at,mfa_at) VALUES($1,$2,now()+interval '1 hour',now())", [id, digest(raw)])

  const first = await resolveSessionAdmin(test.db, digest(raw))
  expect(first.permissions).toContain('dashboard:view')

  await test.db.query("DELETE FROM admin_role_permissions WHERE role='role_support' AND permission='dashboard:view'")
  // Cached role matrix holds until invalidated.
  expect((await resolveSessionAdmin(test.db, digest(raw))).permissions).toContain('dashboard:view')
  invalidateRolePermissionsCache(test.db)
  expect((await resolveSessionAdmin(test.db, digest(raw))).permissions).not.toContain('dashboard:view')

  await test.db.query("INSERT INTO admin_role_permissions(role,permission) VALUES('role_support','dashboard:view')")
  invalidateRolePermissionsCache(test.db)
  await expect(resolveSessionAdmin(test.db, digest(token()))).rejects.toBeInstanceOf(UnauthorizedException)

  await test.db.query("UPDATE admin_users SET status='disabled' WHERE id=$1", [id])
  await expect(resolveSessionAdmin(test.db, digest(raw))).rejects.toBeInstanceOf(ForbiddenException)
})

it('enforces per-process local rate limits without database writes', () => {
  const key = 'perf-local:' + randomBytes(8).toString('hex')
  throttleLocal(key, 2, 60)
  throttleLocal(key, 2, 60)
  expect(() => throttleLocal(key, 2, 60)).toThrow(HttpException)
})

it('converges routine GET audits over HTTP while preserving sensitive reads, denied outcomes, and mode overrides', async () => {
  const id = randomUUID()
  const raw = token()
  await test.db.query('INSERT INTO admin_users(id,email,name,status) VALUES($1,$2,$3,$4)', [id, `audit-${id}@example.test`, 'Audit Admin', 'active'])
  await test.db.query('INSERT INTO admin_user_roles(admin_id,role) VALUES($1,$2)', [id, 'role_super_admin'])
  await test.db.query("INSERT INTO admin_sessions(admin_id,token_hash,expires_at,password_verified_at) VALUES($1,$2,now()+interval '1 hour',now())", [id, digest(raw)])
  const cookie = `__Host-cdq-admin=${raw}`
  const api = () => request(test.app.getHttpServer())
  const countFor = async (requestId: string) =>
    Number((await test.db.query('SELECT count(*)::int AS cnt FROM admin_audit_events WHERE request_id=$1', [requestId]))[0].cnt)

  delete process.env.ADMIN_AUDIT_READ_MODE
  const routineMe = await api().get('/api/v1/admin/auth/me').set('Cookie', cookie).expect(200)
  expect(await countFor(routineMe.headers['x-request-id'])).toBe(0)

  const routineCaps = await api().get('/api/v1/admin/capabilities').set('Cookie', cookie).expect(200)
  expect(await countFor(routineCaps.headers['x-request-id'])).toBe(0)

  const sensitive = await api().get('/api/v1/admin/smtp/settings').set('Cookie', cookie).expect(200)
  expect(await countFor(sensitive.headers['x-request-id'])).toBe(1)

  const denied = await api().get('/api/v1/admin/auth/me').expect(401)
  expect(await countFor(denied.headers['x-request-id'])).toBe(1)

  process.env.ADMIN_AUDIT_READ_MODE = 'all'
  const legacyMe = await api().get('/api/v1/admin/auth/me').set('Cookie', cookie).expect(200)
  expect(await countFor(legacyMe.headers['x-request-id'])).toBe(1)

  process.env.ADMIN_AUDIT_READ_MODE = 'none'
  const muted = await api().get('/api/v1/admin/smtp/settings').set('Cookie', cookie).expect(200)
  expect(await countFor(muted.headers['x-request-id'])).toBe(0)
})
