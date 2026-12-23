import { randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { hasRecentVerification, newPasswordSchema } from '@cundangqi/contracts'
import {
  audit,
  decideApproval,
  provisionAdmin,
  requestApproval,
  requireAccess,
  totp,
  type AdminRequest,
} from '../apps/api/src/security'
import { digest, resetHash, token } from '../apps/api/src/security/crypto'
import { startTest } from './support'

let test: Awaited<ReturnType<typeof startTest>>
beforeAll(async () => {
  test = await startTest()
}, 120000)
afterAll(async () => {
  await test?.close()
})

const path = '/api/v1/admin/auth/'
const password = () => randomBytes(16).toString('base64url') + '#a1'
const api = () => request(test.app.getHttpServer())
const write = (route: string, cookie = '') =>
  api()
    .post(path + route)
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .set('Cookie', cookie)
const session = (cookie: string) =>
  api()
    .get(path + 'me')
    .set('Cookie', cookie)
function extract(headers: Record<string, unknown>, challenge = false) {
  const name = challenge ? '__Host-cdq-mfa' : '__Host-cdq-admin'
  const entry = (headers['set-cookie'] as string[]).find((h) => h.startsWith(name + '='))
  if (
    !entry ||
    !entry.includes('Secure') ||
    !entry.includes('HttpOnly') ||
    !entry.includes('SameSite=Strict')
  ) {
    throw new Error('missing secured cookie')
  }
  return entry.split(';')[0]
}

async function create(role: 'role_support' | 'role_super_admin' = 'role_support') {
  const credentials = { email: randomUUID() + '@example.invalid', password: password() }
  const secret = randomBytes(16)
    .toString('hex')
    .toUpperCase()
    .replace(/[0189]/g, 'Z')
  const recovery = randomBytes(24).toString('base64url')
  const id = await provisionAdmin(test.db, {
    ...credentials,
    role,
    name: '测试管理员',
    totpSecret: secret,
    recoveryCodes: [recovery],
  })
  async function login() {
    const response = await write('login').send(credentials).expect(200)
    expect(response.body.data).toEqual({ mfaRequired: role !== 'role_super_admin' })
    return extract(response.headers, role !== 'role_super_admin')
  }
  return { credentials, id, secret, recovery, login }
}

it('TOTP matches the 6-digit truncation of RFC 6238 at t=59 seconds', () => {
  expect(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59000)).toBe('287082')
})

it('requires at least eight password characters without character-class restrictions', () => {
  for (const value of ['1234567', ' '.repeat(8), '😀'.repeat(7), 'a'.repeat(129)]) {
    expect(newPasswordSchema.safeParse(value).success).toBe(false)
  }
  for (const value of ['12345678', 'abcdefgh', '😀'.repeat(8), 'a'.repeat(128), '123456789012345']) {
    expect(newPasswordSchema.safeParse(value).success).toBe(true)
  }
})

it('isolates user tokens, rejects cross-site writes, requires MFA and permits only one concurrent exchange', async () => {
  await api()
    .get(path + 'me')
    .expect(401)
  await api()
    .get(path + 'me')
    .set('Authorization', 'Bearer user-token')
    .expect(403)
  const user = await create()
  await api()
    .post(path + 'login')
    .set('Origin', 'https://example.invalid')
    .send(user.credentials)
    .expect(403)
  const challenge = await user.login()
  await session(challenge).expect(401)
  await session(challenge.replace('__Host-cdq-mfa', '__Host-cdq-admin')).expect(401)
  const code = totp(user.secret)
  const results = await Promise.all([1, 2].map(() => write('mfa', challenge).send({ code })))
  expect(results.map((x) => x.status).sort()).toEqual([200, 401])
  const cookie = extract(results.find((x) => x.status === 200)!.headers)
  const { body } = await session(cookie).expect(200)
  expect(body.data.id).toBe(user.id)
  expect(body.data.permissions).toContain('dashboard:view')
  expect(body.data).not.toHaveProperty('email')
  expect(() => requireAccess(body.data, 'unknown:view')).toThrow()
  expect(() =>
    requireAccess({ ...body.data, mfaAt: new Date(Date.now() - 900001).toISOString() }, 'dashboard:view', true),
  ).toThrow()
  await write('mfa', cookie).send({ code }).expect(401)
  const replacement = extract((await write('refresh', cookie).send({}).expect(200)).headers)
  await session(cookie).expect(401)
  await write('logout', replacement).send({}).expect(200)
  await session(replacement).expect(401)
})

it('hashes session and recovery credentials, refuses recovery replay and invalidates all sessions on reset', async () => {
  const user = await create()
  const result = await write('mfa', await user.login())
    .send({ code: user.recovery })
    .expect(200)
  expect(() => requireAccess(result.body.data, 'dashboard:view', true)).toThrow()
  const cookie = extract(result.headers)
  const rows = await test.db.query(
    `SELECT password_hash,encrypted_secret,code_hash,token_hash FROM admin_credentials
    JOIN admin_recovery_codes USING(admin_id) JOIN admin_sessions USING(admin_id) JOIN admin_mfa_credentials USING(admin_id)
    WHERE admin_id=$1`,
    [user.id],
  )
  expect(rows.length).toBeGreaterThan(0)
  for (const value of [user.credentials.password, user.secret, user.recovery, cookie.split('=')[1]]) {
    expect(JSON.stringify(rows)).not.toContain(value)
  }
  const second = await user.login()
  await write('mfa', second).send({ code: user.recovery }).expect(401)
  // Insert a test-only hashed reset challenge. This does not exercise external delivery.
  const input = { email: user.credentials.email, code: '12345678', password: 'reset123' }
  await test.db.query("INSERT INTO admin_password_resets VALUES($1,$2,now()+interval '10 minutes')", [
    user.id,
    resetHash(user.id, input.code),
  ])
  await write('reset').send(input).expect(200)
  await write('reset').send(input).expect(401)
  await session(cookie).expect(401)
  await write('mfa', second)
    .send({ code: totp(user.secret) })
    .expect(401)
  await write('login').send(user.credentials).expect(401)
  await write('login').send({ email: input.email, password: input.password }).expect(200)
})

it('enforces two-person decisions, idempotency, redaction and append-only history', async () => {
  async function actor() {
    const user = await create('role_super_admin')
    const result = await session(await user.login()).expect(200)
    return { admin: result.body.data, requestId: randomUUID() } as AdminRequest
  }
  const first = await actor()
  const second = await actor()
  const application = {
    module: 'users',
    action: 'view_phone',
    resourceId: randomUUID(),
    reason: '合规复核',
    permission: 'users:decrypt_sensitive',
    approvePermission: 'privacy:approve',
    idempotencyKey: randomUUID(),
  }
  const db = test.db
  await expect(db.transaction((tx) => requestApproval(tx, first, application))).rejects.toThrow()
  const input = { ...application, ticket: 'case-12' }
  const item = await db.transaction((tx) => requestApproval(tx, first, input))
  const duplicate = await db.transaction((tx) => requestApproval(tx, first, input))
  expect(item.id).toBe(duplicate.id)
  await expect(
    db.transaction((tx) => requestApproval(tx, first, { ...input, resourceId: randomUUID() })),
  ).rejects.toThrow()
  const decide = (actor: AdminRequest) =>
    db.transaction((tx) => decideApproval(tx, actor, item.id, 'approved', '核实通过'))
  await expect(decide(first)).rejects.toThrow()
  await db
    .transaction(async (tx) => {
      await decideApproval(tx, second, item.id, 'approved', '核实通过')
      throw new Error('业务写入失败')
    })
    .catch((error) => expect(error.message).toBe('业务写入失败'))
  expect((await decide(second)).status).toBe('approved')
  await expect(decide(second)).rejects.toThrow()
  await audit(db.manager, first, {
    module: 'users',
    action: 'redaction',
    after: { phone: '12345678901', profile: { accessToken: randomUUID() } },
  })
  const [row] = await db.query("SELECT after_diff FROM admin_audit_events WHERE action='redaction'")
  expect(row.after_diff).toEqual({ phone: '***', profile: { accessToken: '***' } })
  await expect(db.query("UPDATE admin_audit_events SET reason='changed' WHERE false")).rejects.toThrow()
  await expect(db.query('DELETE FROM admin_approval_decisions WHERE false')).rejects.toThrow()
})

it('uses passwords for super admins, rejects obsolete MFA sessions and revokes both sessions and reset codes on change', async () => {
  const user = await create('role_super_admin')
  const db = test.db
  expect(await db.query('SELECT FROM admin_mfa_credentials WHERE admin_id=$1', [user.id])).toHaveLength(0)
  const legacy = token()
  await db.query(
    `INSERT INTO admin_sessions(admin_id,token_hash,expires_at,mfa_at) VALUES($1,$2,now()+interval '1 hour',now())`,
    [user.id, digest(legacy)],
  )
  await session('__Host-cdq-admin=' + legacy).expect(401)
  await write('mfa', '__Host-cdq-admin=' + legacy).send({ code: totp(user.secret) }).expect(401)

  const cookie = await user.login()
  const second = await user.login()
  const { body } = await session(cookie).expect(200)
  expect(body.data.mfaAt).toBeNull()
  expect(body.data.passwordVerifiedAt).toBeTruthy()
  expect(() => requireAccess(body.data, 'roles:edit', true)).not.toThrow()
  expect(
    hasRecentVerification({
      ...body.data,
      passwordVerifiedAt: new Date(Date.now() - 8 * 3600000).toISOString(),
    }),
  ).toBe(true)
  expect(
    hasRecentVerification({
      roles: ['role_support'],
      mfaAt: new Date(Date.now() - 900001).toISOString(),
      passwordVerifiedAt: null,
    }),
  ).toBe(false)
  await db.query("UPDATE admin_sessions SET password_verified_at=now()-interval '16 minutes' WHERE token_hash=$1", [digest(cookie.split('=')[1])])
  const verifySmtp = (session: string) => api().post('/api/v1/admin/smtp/verify')
    .set('Origin', process.env.ADMIN_ORIGIN!).set('Cookie', session).send({})
  await verifySmtp(cookie).expect(503)
  const refreshed = await user.login()
  await write('mfa', refreshed).send({ code: user.recovery }).expect(401)

  const input = { currentPassword: user.credentials.password, password: 'change12' }
  await write('password/change').send(input).expect(401)
  await write('password/change', refreshed).send({ ...input, currentPassword: 'wrong' }).expect(401)
  await write('password/change', refreshed).send({ ...input, password: 'short12' }).expect(400)
  const resetCode = '12345678'
  await db.query("INSERT INTO admin_password_resets VALUES($1,$2,now()+interval '10 minutes')", [
    user.id, resetHash(user.id, resetCode),
  ])
  const changes = await Promise.all([cookie, refreshed].map((session) => write('password/change', session).send(input)))
  expect(changes.map((result) => result.status).sort()).toEqual([200, 401])
  for (const active of [cookie, second, refreshed]) await session(active).expect(401)
  await write('reset').send({ email: user.credentials.email, code: resetCode, password: password() }).expect(401)
  const wrong = await write('login').send(user.credentials).expect(401)
  expect(wrong.body.error.message).toBe('邮箱或密码不正确')
  const signedIn = await write('login').send({ email: user.credentials.email, password: input.password }).expect(200)
  await session(extract(signedIn.headers)).expect(200)
  const [rate] = await db.query('SELECT attempts FROM admin_rate_limits WHERE bucket=$1', [
    digest('login:' + user.credentials.email),
  ])
  expect(rate.attempts).toBe(0)
})

it('limits repeated requests to the same account before validating more MFA guesses', async () => {
  const user = await create()
  const challenge = await user.login()
  const badCode = randomBytes(24).toString('base64url')
  for (let n = 0; n < 6; n++) await write('mfa', challenge).send({ code: badCode }).expect(401)
  await write('mfa', challenge)
    .send({ code: totp(user.secret) })
    .expect(429)
})
