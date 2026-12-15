import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import request from 'supertest'
import type { AdminRole } from '@cundangqi/admin-permissions'
import { provisionAdmin, totp } from '../apps/api/src/security'
import { startTest } from './support'

let test: Awaited<ReturnType<typeof startTest>>
let owner: string, product: string, reviewer: string
const root = '/api/v1/admin'
const api = () => request(test.app.getHttpServer())
const post = (path: string, cookie: string) =>
  api()
    .post(root + path)
    .set('Cookie', cookie)
    .set('Origin', process.env.ADMIN_ORIGIN!)
async function signIn(role: AdminRole) {
  const email = randomUUID() + '@example.invalid',
    password = randomBytes(20).toString('base64url') + '#3s'
  const secret = randomBytes(16)
    .toString('hex')
    .toUpperCase()
    .replace(/[0189]/g, 'T')
  await provisionAdmin(test.db, { email, password, name: '权限边界测试', role, totpSecret: secret })
  const cookie = (res: request.Response, name: string) =>
    [res.headers['set-cookie']]
      .flat()
      .find((v) => v.startsWith('__Host-cdq-' + name + '='))!
      .split(';')[0]
  const login = await post('/auth/login', '').send({ email, password }).expect(200)
  if (!login.body.data.mfaRequired) return cookie(login, 'admin')
  const session = await post('/auth/mfa', cookie(login, 'mfa'))
    .send({ code: totp(secret) })
    .expect(200)
  return cookie(session, 'admin')
}
const act = (action: string, input: object, by = owner) =>
  post('/actions/' + action, by)
    .set('Idempotency-Key', randomUUID())
    .send({ ...input, reason: '隔离复核测试' })
const decide = (id: string, by = reviewer, decision = 'approved') => act('decide', { id, decision }, by)
const get = (path: string, cookie = owner) =>
  api()
    .get(root + path)
    .set('Cookie', cookie)
const submit = async (action: string, input: object) =>
  (await act(action, input).expect(200)).body.data.id as string
beforeAll(async () => {
  test = await startTest()
  owner = await signIn('role_super_admin')
  reviewer = await signIn('role_super_admin')
  product = await signIn('role_product_admin')
})
afterAll(async () => await test?.close())

it('does not expose or decide a restricted approval through a shared module permission', async () => {
  const id = await submit('agent.config', { env: 'DEV', qps: 17, enabled: true, readonly: true })
  await get('/agent-hub/settings', product).expect(403)
  expect(
    (await get('/approvals', product).expect(200)).body.data.some((x: { id: string }) => x.id === id),
  ).toBe(false)
  expect(
    (await get('/dashboard/tasks', product).expect(200)).body.data.rows.some(
      (x: { id: string }) => x.id === id,
    ),
  ).toBe(false)
  expect(
    (await get('/dashboard/tasks', reviewer).expect(200)).body.data.rows.some(
      (x: { id: string }) => x.id === id,
    ),
  ).toBe(true)
  await decide(id, product).expect(403)
  await decide(id, product, 'rejected').expect(403)
  expect(
    (await get('/approvals', reviewer).expect(200)).body.data.some((x: { id: string }) => x.id === id),
  ).toBe(true)
  await decide(id).expect(200)
})

it('refuses stale tool gateway settings and release metadata approvals', async () => {
  const settings = { env: 'STAGING', qps: 17, enabled: true, readonly: true }
  const first = await submit('agent.config', settings)
  const second = await submit('agent.config', { ...settings, qps: 20 })
  await decide(second).expect(200)
  await decide(first).expect(409)
  const create = async (version: string) =>
    submit('release', { id: await submit('version', { version, notes: '测试', app: 'ios' }) })
  const v1 = await create('1.0.0')
  const v2 = await create('2.0.0')
  await decide(v2).expect(200)
  await decide(v1).expect(409)
  expect((await get('/apps/ios').expect(200)).body.data.rows[0]['当前版本']).toBe('2.0.0')
})

it('pins the rollback to the reviewed rule and validates the whitelist again', async () => {
  const [user] = await test.db.query('INSERT INTO users(wechat_openid) VALUES ($1) RETURNING id', [
    randomUUID(),
  ])
  const flag = (percentage: number, whitelist: string[]) =>
    submit('flag', { app: 'android', key: 'qa', env: 'DEV', percentage, whitelist })
  await decide(await flag(10, [user.id])).expect(200)
  await decide(await flag(20, [])).expect(200)
  const id = (await get('/apps/feature-flags').expect(200)).body.data.rows[0].id
  const stale = await submit('flag.rollback', { id })
  await decide(await flag(30, [user.id])).expect(200)
  await decide(stale).expect(409)
  await decide(await flag(40, [])).expect(200)
  const restore = await submit('flag.rollback', { id })
  await test.db.query("UPDATE users SET status='disabled' WHERE id=$1", [user.id])
  await decide(restore).expect(409)
})

it('masks contact details before ticket matching and presentation', async () => {
  const [user] = await test.db.query('INSERT INTO users(wechat_openid) VALUES ($1) RETURNING id', [
    randomUUID(),
  ])
  const id = await submit('ticket', { title: '联系 13912345678', userId: user.id })
  await act('claim', { id }).expect(200)
  await act('reply', { id, body: 'qa@example.invalid', close: false }).expect(200)
  const tickets = (await get('/operations/tickets').expect(200)).body.data.rows
  expect(JSON.stringify(tickets)).not.toMatch(/13912345678|qa@example\.invalid/)
  expect((await get('/operations/tickets?q=13912345678').expect(200)).body.data.rows).toHaveLength(0)
})

it('binds scope approval to the observed client authorization set and checks the reviewer page', async () => {
  const platformId = await submit('platform', { name: '授权变更复核' })
  const client = await submit('oauth', {
    platformId,
    name: '受限客户端',
    uri: 'https://review.invalid/auth',
    secretRef: 'sec_ref://vault/test',
  })
  await decide(client, product).expect(403)
  await decide(client).expect(200)
  const id = (await get('/agent-hub/oauth').expect(200)).body.data.rows[0].id
  const application = await submit('scopes', { id, scopes: ['schedules:read'] })
  const [user] = await test.db.query('INSERT INTO users(wechat_openid) VALUES ($1) RETURNING id', [
    randomUUID(),
  ])
  await test.db.query("INSERT INTO user_agent_connections(user_id,client_id,status) VALUES($1,$2,'active')", [
    user.id,
    id,
  ])
  await decide(application).expect(409)
  const [connection] = await test.db.query('SELECT status FROM user_agent_connections WHERE client_id=$1', [
    id,
  ])
  expect(connection.status).toBe('active')
})

it('allows support to inspect the risk timeline but not to resolve events', async () => {
  const support = await signIn('role_support')
  const [user] = await test.db.query('INSERT INTO users(wechat_openid) VALUES($1) RETURNING id', [
    randomUUID(),
  ])
  const [event] = await test.db.query(
    "INSERT INTO user_security_events(user_id,event_type,severity) VALUES($1,'device_blocked','high') RETURNING id",
    [user.id],
  )
  expect((await get('/users/security', support).expect(200)).body.data.rows).toContainEqual(
    expect.objectContaining({ id: event.id, 状态: 'open' }),
  )
  expect((await get('/capabilities', support).expect(200)).body.data).not.toContain('resolve')
  await act('resolve', { id: event.id }, support).expect(403)
  expect((await get('/capabilities').expect(200)).body.data).toContain('resolve')
  await act('resolve', { id: event.id }).expect(200)
  expect((await get('/users/security', support).expect(200)).body.data.rows).toContainEqual(
    expect.objectContaining({ id: event.id, 状态: 'resolved' }),
  )
  const approval = await submit('disable', { id: user.id })
  await decide(approval).expect(200)
  expect(
    (await get('/users/security', support).expect(200)).body.data.disableHistory[0].reviewNote,
  ).toBeNull()
  expect((await get('/users/security').expect(200)).body.data.disableHistory[0].reviewNote).toBe(
    '隔离复核测试',
  )
})
