import 'reflect-metadata'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import request from 'supertest'
import { DataSource } from 'typeorm'
import { cluster } from './database.mjs'
import server from '../apps/api/dist/main.js'
import { createClientReleaseController } from '../apps/api/dist/client-release.js'
import security from '../apps/api/dist/security/index.js'

if (!process.env.CDQ_MINIAPP_ROOT) throw Error('Set CDQ_MINIAPP_ROOT to the locally built miniapp project')
const root = resolve(process.env.CDQ_MINIAPP_ROOT)
const source = readFileSync(join(root, 'database/migrations/0001_init.sql'), 'utf8')
assert.equal(
  source.replace(/^CREATE EXTENSION IF NOT EXISTS pgcrypto;\n/, '').trim(),
  readFileSync('database/00-baseline.up.sql', 'utf8').trim(),
  'Miniapp schema differs from Admin 00',
)
const load = createRequire(join(root, 'apps/api/package.json'))
const { AppModule } = load('./dist/app.module.js')
const { AllExceptionsFilter } = load('./dist/common/all-exceptions.filter.js')
const { hashToken } = load('./dist/auth/token.service.js')
const { NestFactory } = load('@nestjs/core')
const { Module } = load('@nestjs/common')

const pg = await cluster()
const secret = () => randomBytes(32).toString('hex')
const origin = 'http://localhost:3000'
Object.assign(process.env, {
  DATABASE_URL: pg.url,
  ADMIN_MFA_KEY: secret(),
  ADMIN_ORIGIN: origin,
  JWT_ACCESS_SECRET: secret(),
  JWT_REFRESH_SECRET: secret(),
  WECHAT_MINI_PROGRAM_APP_ID: 'shared-api-rehearsal',
  WECHAT_MINI_PROGRAM_APP_SECRET: secret(),
})
delete process.env.ADMIN_MAIL_URL
delete process.env.ADMIN_MAIL_TOKEN

const identityCodes = new Map([
  [randomUUID(), 'rehearsal-' + randomUUID()],
  [randomUUID(), 'rehearsal-' + randomUUID()],
])
const previousFetch = globalThis.fetch
globalThis.fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : input)
  const openid = identityCodes.get(url.searchParams.get('js_code'))
  if (url.origin !== 'https://api.weixin.qq.com' || url.pathname !== '/sns/jscode2session' || !openid)
    throw Error('Unexpected external call in shared API rehearsal')
  return Response.json({ openid, session_key: 'fixture' })
}

const db = new DataSource({ type: 'postgres', url: pg.url })
let mini, admin, releaseDb
let step = 'start both APIs'
try {
  await db.initialize()
  const readerPassword = secret()
  await db.query(
    `CREATE ROLE cdq_client_release LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS PASSWORD '${readerPassword}'`,
  )
  await db.query(readFileSync('infra/postgres/client-release-grants.sql', 'utf8'))
  const releaseUrl = new URL(pg.url)
  releaseUrl.username = 'cdq_client_release'
  releaseUrl.password = readerPassword
  releaseDb = await new DataSource({ type: 'postgres', url: releaseUrl.href }).initialize()
  for (const sql of [
    'SELECT email FROM admin_users WHERE false',
    'UPDATE feature_flag_rules SET percentage=0 WHERE false',
  ])
    await assert.rejects(releaseDb.query(sql), { code: '42501' })
  const releaseController = createClientReleaseController(
    { app: 'mini_program', environment: 'DEV' },
    (statement, params) => releaseDb.query(statement, params),
  )
  class MiniappRehearsalModule {}
  Module({ imports: [AppModule], controllers: [releaseController] })(MiniappRehearsalModule)
  mini = await NestFactory.create(MiniappRehearsalModule, { logger: false, abortOnError: false })
  mini.setGlobalPrefix('api/v1')
  mini.useGlobalFilters(new AllExceptionsFilter())
  await mini.listen(0, '127.0.0.1')
  admin = await server.createApp(db)
  await admin.listen(0, '127.0.0.1')
  const userApi = request(mini.getHttpServer())
  const adminApi = request(admin.getHttpServer())
  const userPath = '/api/v1'
  const adminPath = userPath + '/admin'
  const userHeaders = (user) => ({ Authorization: 'Bearer ' + user.accessToken })
  const cookie = (response, name) =>
    response.headers['set-cookie'].find((line) => line.startsWith(name + '=')).split(';', 1)[0]
  const post = (path, session = '') =>
    adminApi
      .post(adminPath + path)
      .set('Origin', origin)
      .set('Cookie', session)
  const login = async (name) => {
    const email = randomUUID() + '@example.invalid'
    const password = secret() + '@A9'
    const totpSecret = randomBytes(16)
      .toString('hex')
      .toUpperCase()
      .replace(/[0189]/g, 'M')
    await security.provisionAdmin(db, { email, password, totpSecret, role: 'role_super_admin', name })
    const challenge = await post('/auth/login').send({ email, password }).expect(200)
    const response = await post('/auth/mfa', cookie(challenge, '__Host-cdq-mfa'))
      .send({ code: security.totp(totpSecret) })
      .expect(200)
    return cookie(response, '__Host-cdq-admin')
  }
  step = 'register two users and admins through their separate gateways'
  const accounts = []
  for (const code of identityCodes.keys()) {
    accounts.push(
      (
        await userApi
          .post(userPath + '/auth/wechat/login')
          .send({ code })
          .expect(200)
      ).body,
    )
  }
  const [alice, bob] = accounts
  const owner = await login('隔离演练发起人')
  const reviewer = await login('隔离演练复核人')
  const get = async (path) =>
    (
      await adminApi
        .get(adminPath + path)
        .set('Cookie', owner)
        .expect(200)
    ).body.data
  const act = (name, body, session = owner) =>
    post('/actions/' + name, session)
      .set('Idempotency-Key', randomUUID())
      .send({ reason: '隔离 API 联调', ...body })

  const { rows } = await get('/users')
  assert.equal(rows.length, 2)
  const aliceRow = rows.find((row) => row.id === alice.user.id)
  const rootId = aliceRow?.['Root ID']
  assert.match(rootId, /^[A-Z0-9]{8}$/)
  assert.equal(aliceRow.首次注册渠道, 'wechat_miniprogram')
  assert.equal(aliceRow.已绑定平台数, 1)
  assert.equal((await get('/users/' + alice.user.id + '?tab=2')).rows[0]['Root ID'], rootId)
  const userSessions = await get('/users/' + alice.user.id + '?tab=3')
  assert.equal(userSessions.rows.length, 1)
  assert.equal(userSessions.rows[0].状态, 'active')
  assert(!JSON.stringify(userSessions).includes(alice.refreshToken))
  await adminApi
    .get(adminPath + '/users')
    .set(userHeaders(alice))
    .expect(403)
  await userApi
    .get(userPath + '/schedules')
    .set('Cookie', owner)
    .expect(401)
  console.log('PASS root ID, miniapp channel, session metadata and separate Admin authentication')

  step = 'consume reviewed release configuration through the isolated miniapp API'
  const releasePath = userPath + '/client/release-config'
  const clientConfig = async (user, version = '1.2.0') => {
    const response = await userApi.get(releasePath).query({ version }).set(userHeaders(user)).expect(200)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    return response.body
  }
  await userApi.get(releasePath).query({ version: '1.2.0' }).expect(401)
  await userApi.get(releasePath).query({ version: '1.2.0' }).set('Cookie', owner).expect(401)
  await userApi
    .get(releasePath)
    .query({ version: '1.2.0', environment: 'PROD', userId: bob.user.id })
    .set(userHeaders(alice))
    .expect(400)
  await userApi.get(releasePath).query({ version: '1.02.0' }).set(userHeaders(alice)).expect(400)
  await adminApi.get(releasePath).query({ version: '1.2.0' }).set('Cookie', owner).expect(404)
  const initialConfig = await clientConfig(alice)
  assert.equal(initialConfig.minimumVersion, null)
  assert.equal(initialConfig.registeredVersion, null)
  assert.deepEqual(initialConfig.features, {})

  const version = (
    await act('version', { app: 'mini_program', version: '1.10.0', notes: '隔离演练版本' }).expect(200)
  ).body.data
  const confirm = async (command, input, verifyPending) => {
    const item = (await act(command, input).expect(200)).body.data
    assert.equal(item.status, 'pending')
    if (verifyPending) await verifyPending()
    await act('decide', { id: item.id, decision: 'approved' }, reviewer).expect(200)
  }
  await confirm('release', { id: version.id }, async () => {
    assert.equal((await clientConfig(alice)).registeredVersion, null)
  })
  await confirm('minimum', { app: 'mini_program', version: '1.10.0' })
  assert.equal((await clientConfig(alice)).registeredVersion, '1.10.0')
  assert.equal((await clientConfig(alice)).upgradeRequired, true)
  assert.equal((await clientConfig(alice, '1.10.0')).upgradeRequired, false)
  assert.equal((await clientConfig(alice, '1.11.0')).upgradeRequired, false)
  const nextVersion = (
    await act('version', { app: 'mini_program', version: '1.11.0', notes: '隔离回滚演练' }).expect(200)
  ).body.data
  await confirm('release', { id: nextVersion.id })
  assert.equal((await clientConfig(alice)).registeredVersion, '1.11.0')
  const publication = (await get('/apps/releases')).rows.find(
    (r) => r.应用 === 'mini_program' && r.版本 === '1.11.0',
  )
  await confirm('rollback', { id: publication.id }, async () => {
    assert.equal((await clientConfig(alice)).registeredVersion, '1.11.0')
  })
  const rolledBack = await clientConfig(alice)
  assert.equal(rolledBack.registeredVersion, '1.10.0')
  assert.equal(rolledBack.minimumVersion, '1.10.0')

  const flag = {
    app: 'mini_program',
    key: 'flow.preview',
    env: 'DEV',
    percentage: 0,
    whitelist: [alice.user.id],
  }
  await confirm('flag', flag, async () => assert.deepEqual((await clientConfig(alice)).features, {}))
  assert.deepEqual((await clientConfig(alice)).features, { 'flow.preview': true })
  assert.deepEqual((await clientConfig(bob)).features, { 'flow.preview': false })
  await confirm('flag', { ...flag, env: 'STAGING', percentage: 100 })
  await confirm('flag', { ...flag, app: 'web', percentage: 100 })
  assert.equal((await clientConfig(bob)).features['flow.preview'], false)
  const rollout = (await get('/apps/feature-flags')).rows.find(
    (r) => r.应用 === 'mini_program' && r.环境 === 'DEV' && r.功能键 === flag.key,
  )
  await confirm(
    'flag.rollout',
    { id: rollout.id, ruleVersion: rollout.规则版本, percentage: 100 },
    async () => {
      assert.equal((await clientConfig(bob)).features['flow.preview'], false)
    },
  )
  assert.equal((await clientConfig(bob)).features['flow.preview'], true)
  const live = (await get('/apps/feature-flags?app=mini_program&env=DEV')).rows.find(
    (row) => row.id === rollout.id,
  )
  assert.equal(live.白名单人数, 1)
  await confirm('flag.rollback', { id: rollout.id })
  assert.equal((await clientConfig(alice)).features['flow.preview'], true)
  assert.equal((await clientConfig(bob)).features['flow.preview'], false)

  const maintenance = {
    app: 'mini_program',
    env: 'DEV',
    active: true,
    notice: '隔离演练维护',
    expectedRecoveryAt: '2027-01-13T04:00:00.000Z',
    allowExistingSessions: true,
    expectedWindow: 'none',
  }
  const inactive = { active: false, notice: null, expectedRecoveryAt: null, allowExistingSessions: null }
  await confirm('maintenance', { ...maintenance, env: 'STAGING', notice: '隔离 STAGING 维护' })
  assert.deepEqual((await clientConfig(alice)).maintenance, inactive)
  await confirm('maintenance', maintenance, async () => {
    assert.deepEqual((await clientConfig(alice)).maintenance, inactive)
  })
  const during = await clientConfig(alice)
  assert.deepEqual(during.maintenance, {
    active: true,
    notice: maintenance.notice,
    expectedRecoveryAt: maintenance.expectedRecoveryAt,
    allowExistingSessions: true,
  })
  const [devWindow] = (await get('/apps/maintenance?app=mini_program&env=DEV')).rows
  assert.equal(devWindow.环境, 'DEV')
  assert.equal(devWindow.允许已有会话, during.maintenance.allowExistingSessions)
  assert.equal(new Date(devWindow.预计恢复时间).toISOString(), during.maintenance.expectedRecoveryAt)
  assert.deepEqual(
    Object.keys(during).sort(),
    [
      'app',
      'features',
      'maintenance',
      'minimumVersion',
      'registeredVersion',
      'upgradeRequired',
      'version',
    ].sort(),
  )
  assert(!JSON.stringify(during).includes(alice.user.id))
  await confirm(
    'maintenance',
    { ...maintenance, active: false, expectedWindow: devWindow.窗口版本 },
    async () => {
      assert.deepEqual((await clientConfig(alice)).maintenance, during.maintenance)
    },
  )
  assert.deepEqual((await clientConfig(alice)).maintenance, inactive)
  const [staging] = (await get('/apps/maintenance?app=mini_program&env=STAGING')).rows
  assert.equal(staging.状态, '维护中')
  console.log(
    'PASS isolated miniapp client reads approved versions, maintenance and user-specific rollouts with rollback',
  )

  step = 'read miniapp schedule and followup writes through Admin with tenant separation'
  const scheduleTitle = '隔离演练档期'
  const schedule = (
    await userApi
      .post(userPath + '/schedules')
      .set(userHeaders(alice))
      .send({
        title: scheduleTitle,
        category: '拍摄',
        status: 'confirmed',
        timezone: 'Asia/Shanghai',
        currency: 'CNY',
        startAt: '2027-01-12T02:00:00Z',
        endAt: '2027-01-12T03:00:00Z',
      })
      .expect(201)
  ).body
  await userApi
    .get(userPath + '/schedules/' + schedule.id)
    .set(userHeaders(bob))
    .expect(404)
  const scheduleRows = (
    await get('/business/schedules?date=2027-01-12&category=' + encodeURIComponent('拍摄'))
  ).rows
  assert.equal(scheduleRows[0].id, schedule.id)
  assert.equal(scheduleRows[0].标题, scheduleTitle)
  assert.equal(scheduleRows[0].用户, rootId)
  const followup = (
    await userApi
      .post(userPath + '/business-followups')
      .set(userHeaders(alice))
      .send({
        clientDisplayName: '隔离演练客户',
        content: '验收跟进记录',
        stage: 'negotiating',
        quoteAmount: '85.00',
      })
      .expect(201)
  ).body
  const found = (await get('/users/' + alice.user.id + '?tab=6')).rows
  assert.equal(found[0].id, followup.id)
  assert.equal(found[0].状态, 'negotiating')
  assert.equal((await get('/finance/transactions')).total, 0)
  const audit = (await get('/business/audit')).rows
  assert(audit.some((row) => row.对象 === schedule.id && row.操作 === 'schedule.create'))
  console.log('PASS miniapp writes visible in Admin, tenant separation and no fabricated receipts')

  step = 'read shared business fixtures and review monthly finance without mutating the journal'
  await db.query(
    "INSERT INTO tasks(user_id,schedule_id,title,category) VALUES($1,$2,'隔离待办','business')",
    [alice.user.id, schedule.id],
  )
  await db.query("INSERT INTO clients(user_id,name,phone) VALUES($1,'隔离客户',$2)", [
    alice.user.id,
    '13800000000',
  ])
  assert.equal((await get('/users/' + alice.user.id + '?tab=5')).rows[0].关联档期, schedule.id)
  const clients = (await get('/business/clients')).rows
  assert.equal(clients[0].电话, '***')
  const [payer] = await db.query("INSERT INTO payers(user_id,name) VALUES($1,'隔离发款方') RETURNING id", [
    alice.user.id,
  ])
  const [settlement] = await db.query(
    `INSERT INTO settlements(user_id,schedule_id,receivable_amount,received_amount,outstanding_amount,status)
       VALUES($1,$2,100.10,10.10,90.00,'partial') RETURNING id`,
    [alice.user.id, schedule.id],
  )
  await db.query(
    `WITH record AS (INSERT INTO transactions(user_id,schedule_id,type,amount,category,occurred_at)
       VALUES($1,$2,'income',10.10,'收款','2027-01-12T04:00:00Z') RETURNING id)
       INSERT INTO payment_records(user_id,schedule_id,transaction_id,stage,amount,paid_at,idempotency_key)
       SELECT $1,$2,id,'deposit',10.10,'2027-01-12T04:00:00Z',$3 FROM record`,
    [alice.user.id, schedule.id, randomUUID()],
  )
  const ledger = (await get('/finance/transactions')).rows
  const receipt = (await get('/finance/payments')).rows[0]
  assert.equal(receipt.到账金额, '10.10')
  assert.equal(receipt.关联流水, ledger[0].id)
  const statementRequest = (
    await act('finance.snapshot', {
      ids: [settlement.id],
      payerId: payer.id,
      month: '2027-01',
    }).expect(200)
  ).body.data
  assert.equal(statementRequest.status, 'pending')
  assert.equal((await get('/finance/reconciliation')).total, 0)
  await act('decide', { id: statementRequest.id, decision: 'approved' }, reviewer).expect(200)
  const statement = (await get('/finance/reconciliation')).rows[0]
  assert.equal(statement.已收金额, '10.10')
  assert.equal(statement.待收金额, '90.00')
  assert.match(statement.快照哈希, /^[0-9a-f]{64}$/)
  assert.deepEqual((await get('/finance/transactions')).rows, ledger)
  console.log(
    'PASS task linkage, masked client, receipt and validated monthly statement with unchanged journal',
  )

  step = 'review user export and isolate recovery from approved deletion'
  const exportRequest = (await act('export', { ids: [alice.user.id] }).expect(200)).body.data
  await act('decide', { id: exportRequest.id, decision: 'approved' }, reviewer).expect(200)
  const job = (await get('/users/exports')).rows.find((row) => row.id === exportRequest.id)
  assert.equal(job.状态, 'ready')
  const download = (await act('download', { id: job.下载任务ID }).expect(200)).body.data
  assert.equal(download.rows[0].root_code, rootId)
  assert.equal(download.rows[0].id, undefined)
  await act('download', { id: job.下载任务ID }).expect(409)
  console.log('PASS approved export uses the masked projection and cannot be consumed twice')

  step = 'verify single-session and account-wide refresh revocation in the actual Miniapp gateway'
  const relogin = async () =>
    (
      await userApi
        .post(userPath + '/auth/wechat/login')
        .send({ code: identityCodes.keys().next().value })
        .expect(200)
    ).body
  const refresh = (session) =>
    userApi.post(userPath + '/auth/refresh').send({ refreshToken: session.refreshToken })
  const device = await relogin()
  assert.equal(device.user.id, alice.user.id)
  const [sessionRow] = await db.query('SELECT id FROM refresh_tokens WHERE token_hash=$1', [
    hashToken(device.refreshToken),
  ])
  await act('revoke', { id: sessionRow.id }).expect(200)
  await refresh(device).expect(401)
  const renewed = (await refresh(alice).expect(200)).body
  const extra = await relogin()
  const all = await act('revoke-all', { id: rootId }).expect(200)
  assert.deepEqual(all.body.data, { id: alice.user.id, revoked: 2 })
  await refresh(renewed).expect(401)
  await refresh(extra).expect(401)
  await refresh(bob).expect(200)
  await userApi
    .get(userPath + '/schedules')
    .set(userHeaders(alice))
    .expect(200)
  const sessionAudit = (await get('/users/' + alice.user.id + '?tab=9')).rows.find(
    (row) => row.操作内容 === 'revoke-all',
  )
  assert.equal(sessionAudit?.对象, alice.user.id)
  console.log(
    'PASS single and account-wide refresh revocation; other user unaffected; legacy access JWT still valid',
  )

  step = 'verify reviewed disable and revocation end to end'
  const apply = (await act('disable', { id: alice.user.id }).expect(200)).body.data
  assert.equal(apply.status, 'pending')
  await userApi
    .get(userPath + '/schedules')
    .set(userHeaders(alice))
    .expect(200)
  await act('decide', { id: apply.id, decision: 'approved' }).expect(403)
  await act('decide', { id: apply.id, decision: 'approved' }, reviewer).expect(200)
  await userApi
    .get(userPath + '/schedules')
    .set(userHeaders(alice))
    .expect(401)
  await userApi
    .post(userPath + '/auth/refresh')
    .send({ refreshToken: alice.refreshToken })
    .expect(401)
  await userApi
    .get(userPath + '/schedules')
    .set(userHeaders(bob))
    .expect(200)
  assert.equal((await get('/users/' + alice.user.id + '?tab=3')).rows[0].状态, 'revoked')
  await userApi.get(releasePath).query({ version: '1.2.0' }).set(userHeaders(alice)).expect(401)
  const history = await get('/users/security')
  assert.equal(history.disableHistory[0].rootId, rootId)
  assert.equal(history.disableHistory[0].operator, '隔离演练复核人')
  console.log(
    'PASS self-approval refusal, disable revokes refresh and denies existing access, history present',
  )
  step = 'verify approved deletion changes access but keeps the account in cooling-off'
  const [deletion] = await db.query(
    "INSERT INTO user_data_requests(user_id,kind,verified_at,confirmed_at) VALUES($1,'deletion',now(),now()) RETURNING id",
    [bob.user.id],
  )
  const pending = (await act('delete', { id: deletion.id }).expect(200)).body.data
  assert.equal(pending.status, 'pending')
  await act('decide', { id: pending.id, decision: 'approved' }, reviewer).expect(200)
  const dataRequest = (await get('/users/deletion-approvals')).rows.find((row) => row.id === deletion.id)
  assert.equal(dataRequest.状态, 'cooldown')
  assert(Date.parse(dataRequest.冷静期截止) > Date.now())
  assert.equal((await get('/users/' + bob.user.id)).rows[0].状态, 'deleting')
  await userApi
    .get(userPath + '/schedules')
    .set(userHeaders(bob))
    .expect(401)
  console.log('PASS deletion approval retains the user in cooling-off and blocks access')
  console.log('PASS shared API rehearsal used one disposable PostgreSQL and no external WeChat requests')
} catch (error) {
  console.error('FAIL ' + step + ' (' + error.name + ')')
  if (error instanceof assert.AssertionError || /^expected \d{3}/.test(error.message))
    console.error(error.message)
  process.exitCode = 1
} finally {
  globalThis.fetch = previousFetch
  try {
    await Promise.all([mini?.close(), admin?.close()])
  } finally {
    try {
      if (releaseDb?.isInitialized) await releaseDb.destroy()
      if (db.isInitialized) await db.destroy()
    } finally {
      await pg.stop()
    }
  }
}
