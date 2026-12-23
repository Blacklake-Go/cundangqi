import { randomUUID, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, it, expect } from 'vitest'
import { grants, roles, pages, permissions, type AdminRole } from '@cundangqi/admin-permissions'
import { adjustedBalance, validAmount } from '@cundangqi/money'
import { readCore, writeCore, executeCore } from '../packages/domain/src/core'
import { type AdminRequest, requestApproval, decideApproval, audit } from '../apps/api/src/security'
import { startTest } from './support'
import { permitPage } from '../packages/domain/src/core/policy'

let t: Awaited<ReturnType<typeof startTest>>
let first: AdminRequest
let second: AdminRequest
let user: string
let other: string
let schedule: string
let settlement: string
async function actor() {
  const [admin] = await t.db.query(
    `INSERT INTO admin_users(email,name) VALUES ($1,'测试管理员') RETURNING id,name`,
    [randomUUID() + '@example.invalid'],
  )
  await t.db.query(`INSERT INTO admin_user_roles VALUES ($1,'role_super_admin')`, [admin.id])
  return {
    admin: { ...admin, roles: ['role_super_admin'], permissions, mfaAt: null, passwordVerifiedAt: new Date().toISOString() },
    requestId: randomUUID(),
  } as AdminRequest
}
async function newUser() {
  const [row] = await t.db.query('INSERT INTO users(wechat_openid) VALUES ($1) RETURNING id', [randomUUID()])
  return row.id as string
}
const get = (page: string, extra: Partial<Parameters<typeof readCore>[2]> = {}) =>
  readCore(t.db.manager, 'ADMIN-' + page, { page: 1, pageSize: 20, dir: 'desc', ...extra }, first.admin)
const write = (action: string, data: object, by = first, key: string = randomUUID()) =>
  t.db.transaction((tx) =>
    writeCore(tx, action, { ...data, reason: '工单复核' }, by.admin, key, (input) =>
      requestApproval(tx, by, input),
    ),
  )
const approve = (id: unknown, by = second) =>
  t.db.transaction(async (tx) => {
    const item = await decideApproval(tx, by, String(id), 'approved', '资料无误')
    const result = await executeCore(tx, item, by.admin)
    await audit(tx, by, {
      module: item.module,
      action: item.action + '.executed',
      resourceId: item.resource_id,
      approvalId: item.id,
      reason: '资料无误',
    })
    return result
  })
beforeAll(async () => {
  t = await startTest()
  first = await actor()
  second = await actor()
  user = await newUser()
  other = await newUser()
  const db = t.db
  await db.query(
    `INSERT INTO user_profiles(user_id,phone,email) VALUES ($1,'13912345678','user@example.invalid')`,
    [user],
  )
  await db.query(`INSERT INTO user_channel_accounts(user_id,channel_code,app_key) VALUES ($1,'ios','ios')`, [
    user,
  ])
  await db.query(
    `INSERT INTO refresh_tokens(user_id,token_hash,expires_at,channel_account_id)
    SELECT user_id,gen_random_uuid()::text,now()+interval '1 day',id FROM user_channel_accounts WHERE user_id=$1`,
    [user],
  )
  const [s] = await db.query(
    `INSERT INTO schedules(user_id,title,status,category,start_at,end_at,quote_amount)
    VALUES ($1,'档期甲','confirmed','A',now(),now()+interval '1 hour',1200.35) RETURNING id`,
    [user],
  )
  schedule = s.id
  const [b] = await db.query(
    `INSERT INTO settlements(user_id,schedule_id,receivable_amount,received_amount,outstanding_amount,status)
    VALUES ($1,$2,1000.35,100.10,900.25,'partial') RETURNING id`,
    [user, schedule],
  )
  settlement = b.id
  await db.query(
    `WITH txn AS (INSERT INTO transactions(user_id,schedule_id,type,category,amount,occurred_at)
    VALUES ($1,$2,'income','活动',100.10,now()) RETURNING id)
    INSERT INTO payment_records(user_id,schedule_id,transaction_id,stage,amount,paid_at,idempotency_key)
    SELECT $1,$2,id,'deposit',100.10,now(),'deposit' FROM txn`,
    [user, schedule],
  )
  await db.query(
    `INSERT INTO transactions(user_id,type,category,amount,currency,occurred_at) VALUES
    ($1,'income','无关联流水',10.00,'CNY',now()),($1,'expense','费用',30.11,'CNY',now()),($2,'expense','费用',1.25,'USD',now())`,
    [user, other],
  )
})
afterAll(async () => await t?.close())

it('strictly validates decimal text and works above JS integer precision', () => {
  for (const amount of ['0', '-1', '0.001', '1e2', ' 1', '00', 'NaN', '10000000000000000'])
    expect(validAmount(amount)).toBe(false)
  expect(adjustedBalance('9999999999999999.99', '0', '0.01', 'deduction')).toEqual({
    outstanding: '9999999999999999.98',
    approved: '0.01',
  })
  expect(() => adjustedBalance('0.1', '0', '0.11', 'deduction')).toThrow()
  expect(adjustedBalance('9', '1', '2.30', 'addition')).toEqual({ outstanding: '11.30', approved: '-1.30' })
})
it('reads 28 pages and all 9 user tabs on PostgreSQL, with server-side scope and authorization', async () => {
  const core = pages.filter((p) => /^ADMIN-(DASH|USER|BIZ|FIN)-/.test(p.id))
  expect(core).toHaveLength(28)
  for (const page of core) {
    const result = await get(page.id.slice(6), { id: page.id === 'ADMIN-BIZ-002' ? schedule : user })
    expect(result.total).toBeGreaterThanOrEqual(0)
    expect(JSON.stringify(result)).not.toMatch(/13912345678|user@example.invalid|token_hash|wechat_openid/)
  }
  for (let i = 1; i <= 16; i++)
    expect((await get('USER-002', { id: user, tab: String(i) })).rows).toBeInstanceOf(Array)
  expect((await get('USER-002', { id: other, tab: '4' })).rows).toEqual([])
  expect((await get('USER-002', { id: other, tab: '7' })).rows).toMatchObject([
    { 币种: 'USD', 净现金流: '-1.25' },
  ])
  expect((await get('USER-002', { id: other, tab: '10' })).rows).toEqual([])
  expect((await get('USER-002', { id: other, tab: '12' })).rows).toBeInstanceOf(Array)
  const support = {
    ...first.admin,
    roles: ['role_support'] as AdminRole[],
    permissions: ['users:view'] as const,
  }
  await expect(
    readCore(
      t.db.manager,
      'ADMIN-USER-002',
      { id: user, tab: '7', page: 1, pageSize: 20, dir: 'desc' },
      support,
    ),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    readCore(
      t.db.manager,
      'ADMIN-USER-002',
      { id: user, tab: '12', page: 1, pageSize: 20, dir: 'desc' },
      support,
    ),
  ).rejects.toMatchObject({ status: 403 })
  await expect(get('USER-002', { id: randomUUID() })).rejects.toMatchObject({ status: 404 })
  await expect(get('USER-002', { id: user, tab: '17' })).rejects.toMatchObject({ status: 400 })
  await expect(get('BIZ-002', { id: 'x' })).rejects.toMatchObject({ status: 400 })
})
it('counts a two-channel user once, masks phone, searches channel code and keeps root IDs immutable', async () => {
  const dash = await get('DASH-001')
  expect(dash.metrics).toMatchObject({ 用户总数: 2, 微信小程序: 2, iOS: 1, DAU: 1, WAU: 1, MAU: 1 })
  const iosDash = await get('DASH-001', { channel: 'ios' })
  expect(iosDash.metrics).toMatchObject({
    用户总数: 1,
    今日新增: 0,
    微信小程序: 2,
    iOS: 1,
    Android: 0,
    DAU: 1,
    WAU: 1,
    MAU: 1,
  })
  const wechatDash = await get('DASH-001', { channel: 'wechat_miniprogram' })
  expect(wechatDash.metrics).toMatchObject({ 用户总数: 2, DAU: 1, WAU: 1, MAU: 1 })
  const androidDash = await get('DASH-001', { channel: 'android' })
  expect(androidDash.metrics).toMatchObject({ 用户总数: 0, 今日新增: 0, DAU: 0, WAU: 0, MAU: 0 })
  const [channel] = await t.db.query(
    `SELECT channel_account_code FROM user_channel_accounts WHERE channel_code='ios'`,
  )
  expect(channel.channel_account_code).toMatch(/^apple_[A-Z0-9]{8}$/)
  const filtered = await get('USER-001', { q: channel.channel_account_code })
  expect(filtered.rows).toMatchObject([
    { id: user, 手机号: '139****5678', 手机号绑定状态: '未绑定', 已绑定平台数: 2 },
  ])
  expect(filtered.rows[0]['Root ID']).toMatch(/^[A-Z0-9]{8}$/)
  expect((await get('USER-002', { id: String(filtered.rows[0]['Root ID']) })).rows[0].id).toBe(user)
  const empty = await get('USER-001', { page: 3, pageSize: 1, sort: "id' DESC; DROP TABLE users; --" })
  expect(empty).toMatchObject({ rows: [], total: 2 })
  await expect(t.db.query(`UPDATE users SET root_code='XXXXXXXX' WHERE id=$1`, [user])).rejects.toThrow()
  await expect(
    t.db.query(`INSERT INTO tasks(user_id,schedule_id,title,category) VALUES ($1,$2,'跨账户','其他')`, [
      other,
      schedule,
    ]),
  ).rejects.toThrow()
})
it('enforces verified phone uniqueness without blocking reuse after revocation', async () => {
  const lookup = randomBytes(32)
  const bind = (id: string) =>
    t.db.query(
      `INSERT INTO user_identity_credentials(user_id,provider,identifier_encrypted,identifier_lookup_hash,status,verified_at)
    VALUES ($1,'phone',$2,$3,'verified',now())`,
      [id, randomBytes(40), lookup],
    )
  await bind(user)
  await expect(bind(other)).rejects.toThrow()
  await t.db.query(
    "UPDATE user_identity_credentials SET status='revoked',revoked_at=now() WHERE user_id=$1",
    [user],
  )
  await bind(other)
})
it('separates currencies and receipts, rejects ledger changes, and only applies approved adjustments once', async () => {
  const summary = () => get('FIN-001').then((p) => p.rows.find((r) => r.id === 'CNY'))
  expect(await summary()).toMatchObject({
    实际到账: '100.10',
    待收款: '900.25',
    净现金流: '69.99',
    合作总报价: '1200.35',
    应收金额: '1000.35',
  })
  await expect(t.db.query('UPDATE transactions SET amount=99')).rejects.toThrow()
  await expect(t.db.query('DELETE FROM payment_records')).rejects.toThrow()
  await expect(t.db.query("UPDATE reconciliation_statements SET immutable_snapshot='{}'")).rejects.toThrow()
  const input = { id: settlement, amount: '500.01', direction: 'deduction' }
  const key = randomUUID()
  const request = await write('adjust', input, first, key)
  expect((await write('adjust', input, first, key)).id).toBe(request.id)
  await expect(approve(request.id, first)).rejects.toThrow()
  expect(await summary()).toMatchObject({ 待收款: '900.25' })
  const conflict = await write('adjust', { ...input, amount: '123.45' })
  expect(await approve(request.id)).toMatchObject({ outstanding: '400.24', approved: '500.01' })
  await expect(approve(request.id)).rejects.toThrow()
  await expect(approve(conflict.id)).rejects.toThrow()
  expect(await summary()).toMatchObject({ 实际到账: '100.10', 待收款: '400.24', 净现金流: '69.99' })
  await expect(write('adjust', input)).rejects.toThrow()
})
it('binds one-time sensitive access and export downloads to requester and live case', async () => {
  const [ticket] = await t.db.query(
    `INSERT INTO support_tickets(user_id,title) VALUES ($1,'核验') RETURNING id`,
    [user],
  )
  await t.db.query('INSERT INTO profile_measurements(user_id,height_cm) VALUES ($1,178)', [user])
  await expect(write('sensitive', { id: user })).rejects.toThrow()
  await expect(write('sensitive', { id: other, ticket: ticket.id })).rejects.toThrow()
  const access = await write('sensitive', { id: user, ticket: ticket.id })
  await expect(write('reveal', { id: user })).rejects.toThrow()
  await approve(access.id)
  await expect(write('reveal', { id: user }, second)).rejects.toThrow()
  expect(await write('reveal', { id: user })).toMatchObject({ height_cm: '178.0' })
  await expect(write('reveal', { id: user })).rejects.toThrow()
  const job = await approve((await write('export', { ids: [user] })).id)
  await expect(write('download', { id: job.jobId }, second)).rejects.toThrow()
  expect(await write('download', { id: job.jobId })).toMatchObject({ rows: [{ status: 'active' }] })
  await expect(write('download', { id: job.jobId })).rejects.toThrow()
})
it('preserves credentials when a session is revoked and enforces dual control on disable and restore', async () => {
  const session = (await get('USER-004')).rows[0]
  await write('revoke', { id: session.id })
  expect((await get('USER-004', { status: 'active' })).total).toBe(1)
  const channels = await get('USER-002', { id: user, tab: '2' })
  expect(channels.total).toBe(4)
  expect(channels.rows.filter((r) => r.绑定状态 === 'active')).toHaveLength(2)
  const [connection] = await t.db.query(
    `WITH platform AS (INSERT INTO ai_platforms(name) VALUES ('测试平台') RETURNING id),
    client AS (INSERT INTO oauth_clients(name,platform_id,secret_ref) SELECT '测试应用',id,'sec_ref://vault/test' FROM platform RETURNING id)
    INSERT INTO user_agent_connections(user_id,client_id,status) SELECT $1,id,'active' FROM client RETURNING id`,
    [user],
  )
  await t.db.query(
    `INSERT INTO agent_tokens(connection_id,token_hash,expires_at) VALUES ($1,$2,now()+interval '1 day')`,
    [connection.id, randomBytes(32).toString('hex')],
  )
  await t.db.query(
    `WITH cli AS (INSERT INTO cli_clients(name,min_version,ttl) VALUES ('测试 CLI','1.0.0',60) RETURNING id)
    INSERT INTO device_authorizations(client_id,user_id,expires_at) SELECT id,$1,now()+interval '1 day' FROM cli`,
    [user],
  )
  await approve((await write('disable', { id: user })).id)
  const [access] = await t.db.query(
    `SELECT status,t.revoked_at IS NOT NULL AS token_revoked,d.revoked_at IS NOT NULL AS cli_revoked
    FROM user_agent_connections c JOIN agent_tokens t ON c.id=t.connection_id JOIN device_authorizations d ON d.user_id=c.user_id
    WHERE c.id=$1`,
    [connection.id],
  )
  expect(access).toEqual({ status: 'revoked', token_revoked: true, cli_revoked: true })
  expect((await get('USER-004', { status: 'active' })).total).toBe(0)
  await approve((await write('restore', { id: user })).id)
  expect((await get('USER-002', { id: user })).rows[0].状态).toBe('active')
})
it('blocks unverified mergers and pending finances, preserves mapping, and starts 15-day deletion cooldown', async () => {
  const source = await newUser()
  const [merge] = await t.db.query(
    'INSERT INTO user_merge_records(source_user_id,target_user_id) VALUES ($1,$2) RETURNING id',
    [source, other],
  )
  await expect(write('merge', merge)).rejects.toThrow()
  await t.db.query(
    'UPDATE user_merge_records SET source_verified_at=now(),target_verified_at=now(),confirmed_at=now() WHERE id=$1',
    [merge.id],
  )
  await approve((await write('merge', merge)).id)
  const [alias] = await t.db.query('SELECT status,canonical_user_id FROM users WHERE id=$1', [source])
  expect(alias).toEqual({ status: 'disabled', canonical_user_id: other })
  await expect(write('restore', { id: source })).rejects.toThrow()
  const [blocked, ok] = await t.db.query(
    `INSERT INTO user_data_requests(user_id,kind,verified_at,confirmed_at)
    VALUES ($1,'deletion',now(),now()),($2,'deletion',now(),now()) RETURNING id`,
    [user, other],
  )
  await expect(write('delete', blocked)).rejects.toThrow()
  await approve((await write('delete', ok)).id)
  const [row] = await t.db.query(
    "SELECT status,delete_after>now()+interval '14 days' AS cooldown FROM users WHERE id=$1",
    [other],
  )
  expect(row).toEqual({ status: 'deleting', cooldown: true })
})

it('rejects single-channel unlink, executes a reviewed unlink without deleting the root user, and consumes an export revocation', async () => {
  const [wx] = await t.db.query(
    "SELECT id FROM user_channel_accounts WHERE user_id=$1 AND channel_code='wechat_miniprogram'",
    [user],
  )
  const [ios] = await t.db.query(
    "SELECT id FROM user_channel_accounts WHERE user_id=$1 AND channel_code='ios'",
    [user],
  )
  await approve((await write('unlink', ios)).id)
  await expect(write('unlink', wx)).rejects.toThrow()
  expect((await get('USER-002', { id: user })).rows[0].状态).toBe('active')
  const job = await approve((await write('export', { ids: [user] })).id)
  await write('revoke-download', { id: job.jobId })
  await expect(write('download', { id: job.jobId })).rejects.toThrow()
})

it('keeps the second authorization layer aligned to the registry for 28 pages × 8 roles', () => {
  for (const page of pages.filter((p) => /^ADMIN-(DASH|USER|BIZ|FIN)-/.test(p.id))) {
    for (const role of roles) {
      const check = () =>
        permitPage({ id: first.admin.id, roles: [role], permissions: grants[role] }, page.id)
      if (page.roles.includes(role)) expect(check).not.toThrow()
      else expect(check).toThrow()
    }
  }
})

it('uses the same DB predicates for KPI totals and filtered lists', async () => {
  await t.db.query(
    "INSERT INTO user_security_events(user_id,event_type,severity) VALUES($1,'login_anomaly','high')",
    [user],
  )
  for (const [page, label] of [
    ['DASH-002', '账号安全事件'],
    ['USER-001', '今日新增'],
    ['USER-007', '已批准 (冷静期)'],
    ['USER-008', '已通过'],
    ['USER-009', '已批准禁用'],
    ['USER-010', '失败 / 过期 / 撤销'],
  ]) {
    const result = await get(page, { status: label })
    expect(result.metrics?.[label]).toBe(result.total)
    expect(result.total).toBeGreaterThan(0)
  }
  const security = await get('USER-005')
  expect(security.metrics).toMatchObject({ 今日登录异常告警: 1, '近 7 日账号禁用记录': 1 })
  expect(security.disableHistory).toMatchObject([{ operator: '测试管理员', reviewNote: '资料无误' }])
})

it('limits dashboard approval visibility to permitted page actions and denies a missing action list', async () => {
  const item = await write('disable', { id: user })
  const queue = (approvalActions?: string[]) =>
    readCore(
      t.db.manager,
      'ADMIN-DASH-002',
      { page: 1, pageSize: 200, dir: 'desc' },
      { ...second.admin, approvalActions },
    )
  expect((await queue()).rows.some((r) => r.id === item.id)).toBe(false)
  expect((await queue(['adjust'])).rows.some((r) => r.id === item.id)).toBe(false)
  expect((await queue(['disable'])).rows.some((r) => r.id === item.id)).toBe(true)
})

it('applies dedicated filters to the full authorized collection before pagination', async () => {
  await t.db.query("UPDATE user_profiles SET profession_types=ARRAY['商业主持'] WHERE user_id=$1", [user])
  const users = await get('USER-001', { channel: 'wechat_miniprogram', profession: '商业主持', pageSize: 1 })
  expect(users.total).toBe(1)
  expect(users.rows[0].id).toBe(user)
  expect(users.facets?.professions).toContain('商业主持')
  expect((await get('USER-001', { channel: 'ios', profession: '商业主持' })).total).toBe(0)

  const ios = await get('USER-004', { q: String(users.rows[0]['Root ID']), channel: 'ios' })
  expect(ios.rows).toHaveLength(1)
  expect(ios.rows[0]['登录平台']).toBe('ios')

  const [crossing] = await t.db.query(
    `INSERT INTO schedules(user_id,title,status,category,start_at,end_at)
     VALUES ($1,'跨日档期','confirmed','验收专项','2026-05-01 23:00:00+08','2026-05-02 01:00:00+08')
     RETURNING id`,
    [user],
  )
  for (const date of ['2026-05-01', '2026-05-02']) {
    const view = await get('BIZ-001', { category: '验收专项', date })
    expect(view.total).toBe(1)
    expect(view.rows[0].id).toBe(crossing.id)
  }
  expect((await get('BIZ-001', { category: '验收专项', date: '2026-04-30' })).total).toBe(0)
  await t.db.query("INSERT INTO user_data_requests(user_id,kind) VALUES ($1,'consultation')", [user])
  expect((await get('USER-006', { requestKind: 'consultation' })).rows).toMatchObject([
    { 请求类型: 'consultation' },
  ])
})
