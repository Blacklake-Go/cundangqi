import { randomBytes, randomUUID } from 'node:crypto'
import { beforeAll, afterAll, expect, it } from 'vitest'
import request from 'supertest'
import { pages, roles, type AdminRole } from '@cundangqi/admin-permissions'
import { provisionAdmin, totp } from '../apps/api/src/security'
import { enabledFor } from '../packages/domain/src/products'
import { startTest } from './support'

let test: Awaited<ReturnType<typeof startTest>>
let owner: string, reviewer: string, observer: string, product: string, userId: string
const path = '/api/v1/admin'
const api = () => request(test.app.getHttpServer())
const post = (route: string, cookie: string) =>
  api()
    .post(path + route)
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .set('Cookie', cookie)
const read = (route: string, cookie = owner) =>
  api()
    .get(path + route)
    .set('Cookie', cookie)
function cookies(headers: Record<string, unknown>): string[] {
  const value = headers['set-cookie']
  if (!Array.isArray(value)) throw new Error('expected a session cookie')
  return value
}
async function login(role: AdminRole) {
  const email = randomUUID() + '@example.invalid',
    password = randomBytes(20).toString('base64url') + '#3r'
  const secret = randomBytes(16)
    .toString('hex')
    .toUpperCase()
    .replace(/[0189]/g, 'M')
  await provisionAdmin(test.db, { email, password, role, name: '独立验收', totpSecret: secret })
  const challenge = await post('/auth/login', '').send({ email, password }).expect(200)
  let session = challenge
  if (challenge.body.data.mfaRequired) {
    const mfa = cookies(challenge.headers).find((h) => h.startsWith('__Host-cdq-mfa='))!
    session = await post('/auth/mfa', mfa.split(';')[0]).send({ code: totp(secret) }).expect(200)
  }
  return cookies(session.headers)
    .find((h) => h.startsWith('__Host-cdq-admin='))!
    .split(';')[0]
}
beforeAll(async () => {
  test = await startTest()
  owner = await login('role_super_admin')
  reviewer = await login('role_super_admin')
  observer = await login('role_readonly_auditor')
  product = await login('role_product_admin')
  const [user] = await test.db.query('INSERT INTO users(wechat_openid) VALUES($1) RETURNING id', [
    randomUUID(),
  ])
  userId = user.id
})
afterAll(async () => await test?.close())

const command = (action: string, input: object, session = owner, key: string = randomUUID()) =>
  post('/actions/' + action, session)
    .set('Idempotency-Key', key)
    .send({ ...input, reason: '本地独立验收' })
async function ok(action: string, input: object, session = owner, key: string = randomUUID()) {
  const res = await command(action, input, session, key)
  expect([200, 201], action + ' ' + res.status + ' ' + (res.body.error?.code ?? '')).toContain(res.status)
  expect(res.body.meta.requestId).toBe(res.headers['x-request-id'])
  return res.body.data
}
async function pending(action: string, input: object) {
  const value = await ok(action, input)
  expect(value).toMatchObject({ id: expect.any(String), status: 'pending' })
  return value.id as string
}
const approve = (id: string) => ok('decide', { id, decision: 'approved' }, reviewer)

async function list(route: string) {
  const res = await read(route).expect(200)
  expect(res.body.meta.requestId).toBe(res.headers['x-request-id'])
  expect(res.body.data.rows).toBeInstanceOf(Array)
  return res.body.data.rows as Record<string, unknown>[]
}

it('exercises all 29 product, operations, analytics and hub read APIs, including role and session boundaries', async () => {
  const routes = pages.filter((p) => /^ADMIN-(APP|OPS|DATA|AG)-/.test(p.id))
  expect(routes).toHaveLength(29)
  for (const route of routes) {
    const suffix = route.path.replace('[appId]', 'web').replace('[id]', 'new')
    await list(suffix)
  }
  await api()
    .get(path + '/apps')
    .expect(401)
  await api()
    .get(path + '/apps')
    .set('Cookie', 'user_session=test')
    .expect(403)
  await read('/agent-hub/cli', product).expect(403)
  await read('/agent-hub/platforms', observer).expect(403)
  await command('cli', { name: '拒绝登记', version: '1.0.0', ttl: 600 }, product).expect(403)
  await command('version', { app: 'ios', version: '1.0.0', notes: '测试' }, observer).expect(403)
  await read('/apps?page=0').expect(400)
  await read('/operations/announcements/' + randomUUID()).expect(404)
  await read('/apps/web').expect(200)
  expect(await list('/apps')).toHaveLength(5)
})
it('applies reviewed release metadata, rejects self-approval and stale commands, rolls back only to previous version', async () => {
  const key = randomUUID(),
    input = { app: 'web', version: '1.0.0', notes: '首版登记' }
  const a = await ok('version', input, owner, key)
  expect((await ok('version', input, owner, key)).id).toBe(a.id)
  await command('version', { ...input, notes: '变更' }, owner, key).expect(409)
  await command('version', { ...input, version: '1.x' }).expect(400)
  const first = await pending('release', { id: a.id })
  await command('decide', { id: first, decision: 'approved' }).expect(403)
  expect((await list('/apps/web'))[0]['当前版本']).toBeNull()
  await approve(first)
  expect((await list('/apps/web'))[0]['当前版本']).toBe('1.0.0')
  const next = await ok('version', { ...input, version: '1.1.0' })
  await approve(await pending('release', { id: next.id }))
  const release = (await list('/apps/releases')).find((x) => x.版本 === '1.1.0')!
  await approve(await pending('rollback', { id: release.id }))
  expect((await list('/apps/web'))[0]['当前版本']).toBe('1.0.0')
  await approve(await pending('minimum', { app: 'web', version: '1.0.0' }))
  expect((await list('/apps/web'))[0]['最低版本']).toBe('1.0.0')
})
it('uses deterministic targeting and atomically rolls back a flag, then records a DEV maintenance window', async () => {
  const input = { app: 'ios', key: 'queue', env: 'DEV', percentage: 5, whitelist: [userId] }
  expect(enabledFor(input.key, userId, 0, [userId])).toBe(true)
  expect(enabledFor(input.key, userId, 0, [])).toBe(false)
  expect(enabledFor(input.key, userId, 100, [])).toBe(true)
  expect(enabledFor(input.key, userId, 40, [])).toBe(enabledFor(input.key, userId, 40, []))
  expect(() => enabledFor(input.key, userId, 101, [])).toThrow()
  await command('flag', { ...input, percentage: 101 }).expect(400)
  await approve(await pending('flag', input))
  const [flag] = await list('/apps/feature-flags')
  expect(flag.灰度比例).toBe(5)
  await approve(await pending('flag', { ...input, percentage: 70 }))
  expect((await list('/apps/feature-flags'))[0].灰度比例).toBe(70)
  await approve(await pending('flag.rollback', { id: flag.id }))
  expect((await list('/apps/feature-flags'))[0].灰度比例).toBe(5)
  const maintenance = { app: 'ios', env: 'DEV', notice: '本地测试', active: true }
  await approve(await pending('maintenance', maintenance))
  expect(await list('/apps/maintenance')).toMatchObject([{ 环境: 'DEV', 状态: '维护中' }])
})
it('invalidates approval after draft edits and handles rejected, published and withdrawn announcements', async () => {
  const input = { title: '操作通知', body: '独立验收初稿', app: 'ios' }
  const { id } = await ok('announcement', input)
  const stale = await pending('publish', { id })
  await ok('edit', { id, ...input, body: '已修改' })
  await command('decide', { id: stale, decision: 'approved' }, reviewer).expect(409)
  expect((await list('/operations/announcements/' + id))[0].状态).toBe('draft')
  await ok('decide', { id: stale, decision: 'rejected' }, reviewer)
  await approve(await pending('publish', { id }))
  expect((await list('/operations/announcements/' + id))[0].状态).toBe('published')
  await command('edit', { id, ...input }).expect(409)
  await approve(await pending('withdraw', { id }))
  expect((await list('/operations/announcements/' + id))[0].状态).toBe('revoked')
})
it('requires channel consent, never reports queued messages as delivered, and enforces template quotas', async () => {
  const templateId = 'quota'
  await ok('template', { templateId, title: '测试模板', quota: 1 })
  const msg = { userId, templateId, channel: 'wechat', body: '订阅通知' }
  await command('notify', msg).expect(403)
  await test.db.query("INSERT INTO notification_consents VALUES ($1,'wechat',now()+interval '1 hour',NULL)", [
    userId,
  ])
  const concurrent = await Promise.all([command('notify', msg), command('notify', msg)])
  expect(concurrent.filter((r) => r.status === 409)).toHaveLength(1)
  expect(concurrent.filter((r) => [200, 201].includes(r.status))).toHaveLength(1)
  expect(await list('/operations/notifications')).toMatchObject([
    { 渠道: 'wechat', 状态: 'queued', 送达回执: 0 },
  ])
  expect((await list('/operations/wechat-subscribe'))[0].登记配额).toBe(0)
  await test.db.query('UPDATE notification_consents SET revoked_at=now() WHERE user_id=$1', [userId])
  await command('notify', msg).expect(403)
})
it('versions legal texts and restricts ticket replies to the assignee', async () => {
  await approve(await pending('legal', { title: '测试政策', body: '本地第 1 版', version: '1.0.0' }))
  expect(await list('/operations/agreements')).toMatchObject([{ 版本: '1.0.0', 同意用户数: 0 }])
  const { id } = await ok('ticket', { title: '本地工单', userId })
  await ok('claim', { id })
  const reply = { id, body: '已核对', close: true }
  await command('reply', reply, reviewer).expect(403)
  await ok('reply', reply)
  expect((await list('/operations/tickets'))[0]).toMatchObject({
    状态: 'closed',
    回复记录: [{ 回复: '已核对' }],
  })
})
it('deduplicates growth and cross-platform feature counts and checks the six analytical resources', async () => {
  const db = test.db
  await db.query("INSERT INTO user_channel_accounts(user_id,channel_code,app_key) VALUES($1,'ios','ios')", [
    userId,
  ])
  await db.query(
    "INSERT INTO analytics_events(user_id,feature,channel) VALUES($1,'new','ios'),($1,'new','wechat_miniprogram')",
    [userId],
  )
  expect(await list('/analytics/growth')).toMatchObject([
    { 首触平台: '微信小程序', 新增注册: 1, 获客渠道: null },
  ])
  expect(await list('/analytics/multi-platform')).toMatchObject([{ 去重人数: 1 }])
  expect(await list('/analytics/features')).toMatchObject([{ '30日活跃用户': 1, 使用次数: 2 }])
  expect(await list('/analytics/retention')).toMatchObject([{ 注册用户: 1 }])
  expect(await list('/analytics/schedules')).toHaveLength(0)
  expect(await list('/analytics/finance')).toHaveLength(0)
})
it('keeps unverified platforms and inactive services distinct and validates a sandbox tool before reviewed metadata publication', async () => {
  const { id: platformId, status } = await ok('platform', { name: '本地测试平台' })
  expect(status).toBe('pending')
  expect(
    await test.db.query(
      "SELECT id FROM admin_audit_events WHERE module='agent_hub' AND action='platform' AND resource_id=$1 AND outcome='success'",
      [platformId],
    ),
  ).toHaveLength(1)
  const server = await ok('mcp', {
    platformId,
    name: '隔离服务',
    endpoint: 'https://service.example.invalid/mcp',
    transport: 'Streamable HTTP',
  })
  expect(server.enabled).toBe(false)
  const fields = { serverId: server.id, name: 'qa.tool', scope: 'schedules:write', fields: ['title'] }
  await command('tool', { ...fields, policy: 'read' }).expect(400)
  const { id } = await ok('tool', { ...fields, policy: 'confirm' })
  const data = { id, env: 'SANDBOX', scope: fields.scope, confirmed: true, input: { title: '仅校验结构' } }
  await command('sandbox', { ...data, env: 'PROD' }).expect(400)
  await command('sandbox', { ...data, scope: 'schedules:read' }).expect(403)
  await command('sandbox', { ...data, confirmed: false }).expect(403)
  await command('sandbox', { ...data, input: {} }).expect(422)
  expect(await ok('sandbox', data)).toMatchObject({ status: 'schema_validated', externalCall: false })
  expect(await list('/agent-hub/audit-logs')).toMatchObject([{ 环境: 'SANDBOX', 状态: 'schema_validated' }])
  expect((await list('/agent-hub'))[0].生产调用).toBe(0)
  expect(await list('/agent-hub/analytics')).toEqual([])
  expect(await test.db.query('SELECT id FROM schedules')).toHaveLength(0)
  await approve(await pending('tool.publish', { id }))
  await approve(await pending('skill', { name: '验收组合', version: '1.0.0', tools: [id] }))
  expect(await list('/agent-hub/skills')).toMatchObject([{ 工具链: ['qa.tool'] }])
  await approve(await pending('tool.offline', { id }))
  expect((await list('/agent-hub/tools'))[0].状态).toBe('offline')
})
it('rejects wildcard and insecure OAuth redirects and revokes live tokens after approved scope changes', async () => {
  const { id: platformId } = await ok('platform', { name: '本地授权平台' })
  const input = {
    name: '本地客户端',
    platformId,
    uri: 'https://client.example.invalid/oauth',
    secretRef: 'sec_ref://vault/local',
  }
  await command('oauth', { ...input, uri: 'https://*.example.invalid/cb' }).expect(400)
  await command('oauth', { ...input, uri: 'http://client.example.invalid/cb' }).expect(400)
  await command('oauth', { ...input, secretRef: 'inline-value' }).expect(400)
  await approve(await pending('oauth', input))
  const [client] = await list('/agent-hub/oauth')
  expect(client).toMatchObject({ 密钥引用: input.secretRef, '强制 PKCE': true })
  const [connection] = await test.db.query(
    "INSERT INTO user_agent_connections(user_id,client_id,status) VALUES ($1,$2,'active') RETURNING id",
    [userId, client.id],
  )
  const hash = randomBytes(32).toString('hex')
  await test.db.query(
    "INSERT INTO agent_tokens(connection_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
    [connection.id, hash],
  )
  await approve(await pending('scopes', { id: client.id, scopes: ['schedules:read'] }))
  expect(await list('/agent-hub/connections')).toMatchObject([{ 状态: 'reauthorize' }])
  const [token] = await test.db.query('SELECT revoked_at FROM agent_tokens WHERE connection_id=$1', [
    connection.id,
  ])
  expect(token.revoked_at).toBeTruthy()
  await ok('disconnect', connection)
  expect((await list('/agent-hub/connections'))[0].状态).toBe('revoked')
  expect(JSON.stringify(await list('/agent-hub/connections'))).not.toContain(hash)
})
it('revokes CLI authorizations and applies only reviewed DEV agent settings', async () => {
  const { id } = await ok('cli', { name: '本地终端', version: '1.0.0', ttl: 600 })
  const [device] = await test.db.query(
    "INSERT INTO device_authorizations(client_id,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour') RETURNING id",
    [id, userId],
  )
  await ok('cli.revoke', device)
  expect((await list('/agent-hub/cli'))[0].设备授权).toBeNull()
  const config = await pending('agent.config', { env: 'DEV', qps: 10, enabled: true, readonly: true })
  expect(await list('/agent-hub/settings')).toHaveLength(0)
  await approve(config)
  expect(await list('/agent-hub/settings')).toMatchObject([{ 环境: 'DEV', 每秒上限: 10, 只读: true }])
})

it('checks all 66 console GET routes against each of the eight roles over authenticated HTTP', async () => {
  const [schedule] = await test.db.query(
    `INSERT INTO schedules(user_id,title,category,status,start_at,end_at)
    VALUES ($1,'权限矩阵测试','检查','pending',now(),now()+interval '30 minutes') RETURNING id`,
    [userId],
  )
  const routes = pages.filter((p) => p.permission)
  expect(routes).toHaveLength(66)
  const sessions: Partial<Record<AdminRole, string>> = {
    role_super_admin: owner,
    role_product_admin: product,
    role_readonly_auditor: observer,
  }
  const mistakes: string[] = []
  for (const role of roles) {
    const cookie = sessions[role] ?? (await login(role))
    for (const route of routes) {
      const suffix = route.path
        .replace('[appId]', 'web')
        .replace('[userId]', userId)
        .replace('[id]', route.id === 'ADMIN-BIZ-002' ? schedule.id : 'new')
      const res = await read(suffix, cookie)
      const expected = route.roles.includes(role) ? 200 : 403
      if (res.status !== expected) mistakes.push([role, route.id, res.status, expected].join(' / '))
      else if (expected === 200 && !Array.isArray(res.body.data?.rows))
        mistakes.push(role + ' / ' + route.id + ' / missing rows')
      else if (expected === 403 && res.body.data)
        mistakes.push(role + ' / ' + route.id + ' / forbidden with data')
    }
  }
  expect(mistakes).toEqual([])
}, 120000)

it('scopes detail tabs and linked lists to the selected application and keeps their existing permissions', async () => {
  await ok('version', { app: 'ios', version: '98.10.1', notes: '隔离 iOS 详情样本' })
  await ok('version', { app: 'web', version: '98.10.2', notes: '隔离 Web 详情样本' })
  const web = (await read('/apps/web?appTab=versions', product).expect(200)).body.data
  expect(web.rows[0]['最新版本']).toBe('98.10.2')
  expect(web.appPreview.rows).toContainEqual(expect.objectContaining({ 应用: 'web', 版本: '98.10.2' }))
  expect(web.appPreview.rows.every((row: { 应用: string }) => row.应用 === 'web')).toBe(true)
  const ios = await list('/apps/versions?app=ios')
  expect(ios).toContainEqual(expect.objectContaining({ 应用: 'ios', 版本: '98.10.1' }))
  expect(ios.every((row) => row.应用 === 'ios')).toBe(true)
  await read('/apps/web?appTab=maintenance', product).expect(403)
  await read('/apps/web?appTab=invalid').expect(400)
  await read('/dashboard?app=web').expect(400)
})

it('keeps flag environment and app exact and preserves the approved whitelist when adjusting rollout', async () => {
  const flag = { app: 'web', key: 'approved.rollout', env: 'DEV', percentage: 25, whitelist: [userId] }
  await approve(await pending('flag', flag))
  await approve(await pending('flag', { ...flag, env: 'STAGING', percentage: 100, whitelist: [] }))
  await approve(await pending('flag', { ...flag, app: 'android', percentage: 100, whitelist: [] }))

  const dev = '/apps/feature-flags?app=web&env=DEV&q=approved.rollout'
  const [rule] = await list(dev)
  expect(rule).toMatchObject({ 应用: 'web', 环境: 'DEV', 灰度比例: 25, 白名单人数: 1 })
  expect(await list(dev.replace('DEV', 'STAGING'))).toMatchObject([
    { 应用: 'web', 环境: 'STAGING', 灰度比例: 100 },
  ])
  await read('/apps/feature-flags?env=development').expect(400)
  await read('/apps/releases?env=DEV').expect(400)

  const proposal = { id: rule.id, ruleVersion: rule.规则版本, percentage: 45 }
  await command('flag.rollout', { ...proposal, ruleVersion: randomUUID() }).expect(409)
  const stale = await pending('flag.rollout', { ...proposal, percentage: 60 })
  const request = await pending('flag.rollout', proposal)
  expect((await list(dev))[0].灰度比例).toBe(25)
  await command('decide', { id: request, decision: 'approved' }).expect(403)
  await approve(request)
  await command('decide', { id: stale, decision: 'approved' }, reviewer).expect(409)
  const [current] = await list(dev)
  expect(current).toMatchObject({ 灰度比例: 45, 白名单人数: 1, 可回滚: true })
  expect(current.规则版本).not.toBe(rule.规则版本)
  const [saved] = await test.db.query('SELECT whitelist FROM feature_flag_rules WHERE id=$1', [
    current.规则版本,
  ])
  expect(saved.whitelist).toEqual([userId])
  await approve(await pending('flag.rollback', { id: rule.id }))
  expect((await list(dev))[0]).toMatchObject({ 灰度比例: 25, 白名单人数: 1 })
})

it('keeps approved maintenance policy auditable and rejects stale changes in the same application and environment', async () => {
  const path = '/apps/maintenance?app=web&env=STAGING'
  expect(await list(path)).toMatchObject([{ 应用: 'web', 环境: 'STAGING', 状态: '未设置', 窗口版本: null }])
  await read(path, product).expect(403)
  const policy = {
    app: 'web',
    env: 'STAGING',
    notice: '维护测试',
    active: true,
    expectedWindow: 'none',
    expectedRecoveryAt: '2027-01-13T04:00:00.000Z',
    allowExistingSessions: true,
  }
  const id = await pending('maintenance', policy)
  expect((await list(path))[0].状态).toBe('未设置')
  await approve(id)
  const [active] = await list(path)
  expect(active).toMatchObject({ 状态: '维护中', 公告: policy.notice, 允许已有会话: true })
  expect(new Date(String(active.预计恢复时间)).toISOString()).toBe(policy.expectedRecoveryAt)
  expect((await list(path.replace('STAGING', 'DEV')))[0].状态).toBe('未设置')
  await command('maintenance', policy).expect(409)

  const change = { ...policy, expectedWindow: active.窗口版本 }
  const stale = await pending('maintenance', { ...change, allowExistingSessions: false })
  const closing = await pending('maintenance', { ...change, active: false })
  await command('decide', { id: closing, decision: 'approved' }).expect(403)
  await approve(closing)
  await command('decide', { id: stale, decision: 'approved' }, reviewer).expect(409)
  expect((await list(path))[0]).toMatchObject({ 状态: '关闭', 预计恢复时间: null, 允许已有会话: null })
  const [prior] = await test.db.query(
    'SELECT active,allow_existing_sessions FROM maintenance_windows WHERE id=$1',
    [active.窗口版本],
  )
  expect(prior).toEqual({ active: true, allow_existing_sessions: true })
  await expect(
    test.db.query('UPDATE maintenance_windows SET active=false WHERE id=$1', [active.窗口版本]),
  ).rejects.toThrow()
})

it('scopes all-session revocation to one root user and audits the resolved account', async () => {
  const [target, other] = await test.db.query(`INSERT INTO users(wechat_openid)
    SELECT gen_random_uuid()::text FROM generate_series(1,2) RETURNING id,root_code`)
  await test.db.query(
    `INSERT INTO refresh_tokens(user_id,token_hash,expires_at)
    SELECT u,gen_random_uuid()::text,now()+(offset_days * interval '1 day')
    FROM (VALUES($1::uuid,1),($1,2),($1,-1),($2,1)) AS fixture(u,offset_days)`,
    [target.id, other.id],
  )
  const support = await login('role_support')
  await read('/users/sessions', support).expect(200)
  await command('revoke-all', { id: target.root_code }, support).expect(403)
  const key = randomUUID()
  const result = await ok('revoke-all', { id: target.root_code }, owner, key)
  expect(result).toEqual({ id: target.id, revoked: 2 })
  expect(await ok('revoke-all', { id: target.root_code }, owner, key)).toEqual(result)
  const targetSessions = (await read('/users/sessions?q=' + target.root_code).expect(200)).body.data.rows
  expect(targetSessions.map((row: { 状态: string }) => row.状态).sort()).toEqual([
    'expired',
    'revoked',
    'revoked',
  ])
  const audit = (await read('/users/' + target.id + '?tab=9').expect(200)).body.data.rows
  expect(audit).toEqual(
    expect.arrayContaining([expect.objectContaining({ 操作内容: 'revoke-all', 对象: target.id })]),
  )
  expect(await ok('revoke-all', { id: target.id })).toEqual({ id: target.id, revoked: 0 })
  const otherSessions = (await read('/users/sessions?q=' + other.root_code).expect(200)).body.data.rows
  expect(otherSessions).toEqual([expect.objectContaining({ 状态: 'active' })])
})
