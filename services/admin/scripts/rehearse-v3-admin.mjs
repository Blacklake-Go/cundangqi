import 'reflect-metadata'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'
import { DataSource } from 'typeorm'
import request from 'supertest'
import { cluster } from './database.mjs'
import { createRuntimeRole } from './testing-runtime-role.mjs'
import adminModule from '../apps/api/dist/main.js'
import security from '../apps/api/dist/security/index.js'
import releaseAdapter from '../apps/api/dist/v3-client-release.js'

if (!process.env.CDQ_V3_ROOT) throw Error('Set CDQ_V3_ROOT to the locally built V3 checkout')
const source = resolve(process.env.CDQ_V3_ROOT)
const fromV3 = (name) => import(pathToFileURL(resolve(source, name)))
const { migrate } = await fromV3('scripts/database.mjs')
const { createApp } = await fromV3('apps/api/dist/main.js')
const { WechatProvider } = await fromV3('apps/api/dist/wechat.js')
const { Failure } = await fromV3('apps/api/dist/http.js')
const { Database } = await fromV3('apps/api/dist/db.js')
const { requireSession } = await fromV3('apps/api/dist/auth-common.js')
const pg = await cluster()
const local = new DataSource({ type: 'postgres', url: pg.url })
const v3Url = new URL(pg.url)
v3Url.pathname = '/isolated_v3'
const business = new DataSource({ type: 'postgres', url: v3Url.href })
const browserCheck = process.env.CDQ_V3_BROWSER === '1'
const privacyCandidate = process.env.CDQ_V3_PRIVACY_REHEARSAL === '1'
const origin = 'http://localhost:' + (browserCheck ? 3117 : 3000)
const key = () => randomBytes(32).toString('hex')
let mini, admin, previousAdmin, runtime, reader, releaseReader, writer, financeWriter, readOnly, legacy, web, browser
let step = 'start isolated Admin and V3 databases'
try {
  await local.initialize()
  const releasePassword = key()
  await local.query(`CREATE ROLE cdq_v3_client_release LOGIN NOINHERIT PASSWORD '${releasePassword}'`)
  await local.query(readFileSync('infra/postgres/v3-client-release-grants.sql', 'utf8'))
  const releaseUrl = new URL(pg.url)
  releaseUrl.username = 'cdq_v3_client_release'
  releaseUrl.password = releasePassword
  releaseReader = await new DataSource({ type: 'postgres', url: releaseUrl.href }).initialize()
  for (const sql of [
    'SELECT id FROM users LIMIT 0',
    'SELECT email FROM admin_users LIMIT 0',
    'SELECT reason FROM admin_approval_requests LIMIT 0',
    'SELECT reason FROM admin_approval_decisions LIMIT 0',
    'SELECT reason FROM admin_audit_events LIMIT 0',
    'UPDATE feature_flag_rules SET percentage=0 WHERE false',
  ])
    await assert.rejects(releaseReader.query(sql), { code: '42501' })
  await local.query('CREATE DATABASE isolated_v3')
  const cwd = process.cwd()
  try {
    process.chdir(source)
    await migrate(v3Url.href)
  } finally {
    process.chdir(cwd)
  }
  await business.initialize()
  const migrations = await business.query('SELECT name FROM schema_versions ORDER BY name')
  console.log('Isolated V3 migrations:', migrations.length, migrations.at(-1).name)
  const readerPassword = key()
  await business.query(`CREATE ROLE cdq_v3_admin_reader LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOREPLICATION NOBYPASSRLS PASSWORD '${readerPassword}'`)
  await business.query(readFileSync('infra/postgres/v3-admin-read-grants.sql', 'utf8'))
  const writerPassword = key()
  await business.query('CREATE ROLE cdq_v3_session_executor NOLOGIN NOINHERIT')
  await business.query(`CREATE ROLE cdq_v3_session_operator LOGIN NOINHERIT PASSWORD '${writerPassword}'`)
  await business.query(readFileSync('infra/postgres/v3-session-bridge.sql', 'utf8'))
  const writerUrl = new URL(v3Url)
  writerUrl.username = 'cdq_v3_session_operator'
  writerUrl.password = writerPassword
  writer = await new DataSource({ type: 'postgres', url: writerUrl.href }).initialize()
  const financePassword = key()
  await business.query('CREATE ROLE cdq_v3_finance_executor NOLOGIN NOINHERIT')
  await business.query(`CREATE ROLE cdq_v3_finance_operator LOGIN NOINHERIT PASSWORD '${financePassword}'`)
  await business.query(readFileSync('infra/postgres/v3-finance-bridge.sql', 'utf8'))
  await business.query(readFileSync('infra/postgres/v3-monthly-bridge.sql', 'utf8'))
  const financeUrl = new URL(v3Url)
  financeUrl.username = 'cdq_v3_finance_operator'
  financeUrl.password = financePassword
  financeWriter = await new DataSource({ type: 'postgres', url: financeUrl.href }).initialize()
  await assert.rejects(financeWriter.query('SELECT * FROM public.transactions LIMIT 0'), { code: '42501' })
  await assert.rejects(financeWriter.query('SELECT * FROM cdq_admin_finance.actors LIMIT 0'), {
    code: '42501',
  })
  await assert.rejects(financeWriter.query('UPDATE public.financial_adjustments SET amount=1 WHERE false'), {
    code: '42501',
  })
  await assert.rejects(
    writer.query('SELECT cdq_admin_session.revoke_sessions($1,$2,$3,$4,$5,$6,$7)', [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      key(),
      'revoke',
      randomUUID(),
      randomUUID(),
    ]),
    { code: '22023' },
  )
  await assert.rejects(writer.query('SELECT token_hash FROM public.user_sessions LIMIT 0'), { code: '42501' })
  await assert.rejects(writer.query('UPDATE public.user_sessions SET revoked_at=now() WHERE false'), {
    code: '42501',
  })
  await assert.rejects(writer.query('SELECT * FROM cdq_admin_session.revocations LIMIT 0'), { code: '42501' })
  await assert.rejects(
    writer.query('UPDATE cdq_admin_session.source SET source_id=gen_random_uuid() WHERE false'),
    { code: '42501' },
  )
  const readUrl = new URL(v3Url)
  readUrl.username = 'cdq_v3_admin_reader'
  readUrl.password = readerPassword
  reader = await new DataSource({ type: 'postgres', url: readUrl.href }).initialize()
  runtime = await new DataSource({
    type: 'postgres',
    url: await createRuntimeRole(local, pg.url),
  }).initialize()
  for (const query of [
    'SELECT token_hash, refresh_hash FROM user_sessions LIMIT 0',
    'SELECT device_hash FROM user_installations LIMIT 0',
    'SELECT encrypted_subject FROM user_identity_credentials LIMIT 0',
    'SELECT encrypted_contact FROM client_contacts LIMIT 0',
    'SELECT actual FROM reconciliation_differences LIMIT 0',
    'SELECT email FROM admin_users LIMIT 0',
    'UPDATE schedules SET title=title WHERE false',
  ])
    await assert.rejects(reader.query(query), { code: '42501' })

  Object.assign(process.env, {
    DATABASE_URL: v3Url.href,
    ADMIN_ORIGIN: origin,
    ADMIN_MFA_KEY: key(),
    IDENTITY_LOOKUP_KEY: key(),
    IDENTITY_ENCRYPTION_KEY: key(),
    CONTACT_ENCRYPTION_KEY: key(),
  })
  delete process.env.ADMIN_MAIL_URL
  delete process.env.ADMIN_MAIL_TOKEN
  const consent = { terms: randomUUID(), privacy: randomUUID(), agreed: true }
  await business.query(
    `INSERT INTO legal_documents(id,kind,version,content,effective_at)
    VALUES($1,'terms','rehearsal','隔离测试协议',now()),($2,'privacy','rehearsal','隔离测试协议',now())`,
    [consent.terms, consent.privacy],
  )
  const tickets = new Map()
  mini = await createApp()
  // The actual login controller verifies consent, maps identities, and issues sessions.
  mini.get(WechatProvider).exchange = async (code) => {
    const subject = tickets.get(code)
    tickets.delete(code)
    if (!subject) throw new Failure(401, 'WECHAT_CODE_INVALID', '隔离交换码无效')
    return subject
  }
  await mini.listen(0, '127.0.0.1')
  const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express')
  const makeGateway = (enforceBusinessRequests = false, withFamily = enforceBusinessRequests) => {
    const gateway = express()
    gateway.use(
      releaseAdapter.createV3ReleaseRouter(
        { app: 'mini_program', environment: 'DEV' },
        v3Url.href,
        (req) =>
          mini
            .get(Database)
            .transaction(async (tx) => {
              const session = await requireSession(tx, req)
              return withFamily ? releaseAdapter.withV3SessionFamily(tx, session) : session
            })
            .catch((error) => {
              if (error instanceof Failure && error.getStatus() === 401) return null
              throw error
            }),
        (sql, params) => releaseReader.query(sql, params),
        { enforceBusinessRequests },
      ),
    )
    gateway.use(mini.getHttpAdapter().getInstance())
    return request(gateway)
  }
  const appUser = makeGateway()
  const enforcedGateway = makeGateway(true)
  async function user(path, { token, body, status = 200, through = appUser } = {}) {
    const method = body ? 'post' : 'get'
    let call = through[method]('/api/v1/client' + path)
    if (token) call = call.set('Authorization', 'Bearer ' + token)
    if (body) call = call.set('Idempotency-Key', randomUUID()).send(body)
    const res = await call
    assert.equal(res.status, status, method.toUpperCase() + ' ' + path + ' ' + (res.body.error?.code ?? ''))
    assert.equal(res.body.request_id, res.headers['x-request-id'])
    return res.body.data
  }
  const subjects = new Map()
  async function issueUser(subject, through = appUser) {
    const code = randomUUID()
    tickets.set(code, subject)
    return user('/auth/wechat/login', {
      body: { code, installation_id: randomUUID(), consent },
      through,
    })
  }
  async function loginUser(nickname) {
    const subject = randomUUID()
    const result = await issueUser(subject)
    subjects.set(result.user.id, subject)
    await user('/profile/onboarding', {
      token: result.access_token,
      body: {
        nickname,
        stage_name: nickname,
        profession: 'model',
        timezone: 'Asia/Shanghai',
        currency: 'CNY',
      },
    })
    return result
  }

  const [sentinel] = await local.query('INSERT INTO users(wechat_openid) VALUES($1) RETURNING id', [
    randomUUID(),
  ])
  await local.query("INSERT INTO user_profiles(user_id,nickname) VALUES($1,'隔离旧库哨兵')", [sentinel.id])
  const consolePath = '/api/v1/admin'
  const cookie = (res, name) =>
    res.headers['set-cookie'].find((v) => v.startsWith(name + '=')).split(';', 1)[0]
  const consoleApi = (app) => request(app.getHttpServer())
  const post = (app, path, session) =>
    consoleApi(app)
      .post(consolePath + path)
      .set('Origin', origin)
      .set('Cookie', session ?? '')
  const command = (app, action, session, body, nonce = randomUUID()) =>
    post(app, '/actions/' + action, session)
      .set('Idempotency-Key', nonce)
      .send({ reason: 'V3 隔离联调', ...body })
  async function adminCredentials(role) {
    const email = randomUUID() + '@example.invalid',
      password = key() + '!a9'
    const seed = randomBytes(16)
      .toString('hex')
      .toUpperCase()
      .replace(/[0189]/g, 'M')
    const id = await security.provisionAdmin(local, {
      email,
      password,
      totpSecret: seed,
      name: 'V3 联调管理员',
      role,
    })
    return { email, password, seed, id }
  }
  async function bindFinance(adminId) {
    const [mapped] = await business.query(
      "INSERT INTO public.admin_users(email,name) VALUES($1,'隔离财务映射') RETURNING id",
      [randomUUID() + '@example.invalid'],
    )
    await business.query(
      "INSERT INTO public.admin_roles(role) VALUES('role_finance_auditor') ON CONFLICT DO NOTHING",
    )
    await business.query(
      "INSERT INTO public.admin_permissions(permission) VALUES('finance:edit'),('finance:approve') ON CONFLICT DO NOTHING",
    )
    await business.query(
      "INSERT INTO public.admin_role_permissions(role,permission) VALUES('role_finance_auditor','finance:edit'),('role_finance_auditor','finance:approve') ON CONFLICT DO NOTHING",
    )
    await business.query(
      "INSERT INTO public.admin_user_roles(admin_id,role) VALUES($1,'role_finance_auditor')",
      [mapped.id],
    )
    await business.query('INSERT INTO cdq_admin_finance.actors(admin_id,v3_admin_id) VALUES($1,$2)', [
      adminId,
      mapped.id,
    ])
    return mapped.id
  }
  async function loginAdmin(app, role) {
    const { email, password, seed } = await adminCredentials(role)
    const challenge = await post(app, '/auth/login').send({ email, password }).expect(200)
    if (!challenge.body.data.mfaRequired) return cookie(challenge, '__Host-cdq-admin')
    const valid = await post(app, '/auth/mfa', cookie(challenge, '__Host-cdq-mfa'))
      .send({ code: security.totp(seed) })
      .expect(200)
    return cookie(valid, '__Host-cdq-admin')
  }
  legacy = await adminModule.createApp(runtime)
  await legacy.listen(0, '127.0.0.1')
  const owner = await loginAdmin(legacy, 'role_super_admin')
  const otherAdmin = await loginAdmin(legacy, 'role_super_admin')
  const result = await command(legacy, 'disable', owner, { id: sentinel.id }).expect(200)
  const pending = result.body.data.id
  const newLegacyExport = () => command(legacy, 'export', owner, { ids: [sentinel.id] }).expect(200)
  const legacyJob = (await newLegacyExport()).body.data.id
  await command(legacy, 'decide', otherAdmin, { id: legacyJob, decision: 'approved' }).expect(200)
  const legacyPendingExport = (await newLegacyExport()).body.data.id
  const legacyRead = (path) =>
    consoleApi(legacy)
      .get(consolePath + path)
      .set('Cookie', owner)
      .expect(200)
  const legacyDownload = (await legacyRead('/users/exports')).body.data.rows.find(
    (r) => r.id === legacyJob,
  ).下载任务ID
  await assert.rejects(adminModule.createApp(runtime, undefined, business), /Invalid V3 read-only source/)
  try {
    await business.query('GRANT SELECT (token_hash) ON user_sessions TO cdq_v3_admin_reader')
    await assert.rejects(adminModule.createApp(runtime, undefined, reader), /requires restricted grants/)
  } finally {
    await business.query('REVOKE SELECT (token_hash) ON user_sessions FROM cdq_v3_admin_reader')
  }
  try {
    await business.query('GRANT SELECT (reason) ON admin_approval_decisions TO cdq_v3_admin_reader')
    await assert.rejects(adminModule.createApp(runtime, undefined, reader), /requires restricted grants/)
  } finally {
    await business.query('REVOKE SELECT (reason) ON admin_approval_decisions FROM cdq_v3_admin_reader')
  }
  readOnly = await adminModule.createApp(
    runtime,
    undefined,
    await new DataSource({ type: 'postgres', url: readUrl.href }).initialize(),
  )
  await readOnly.listen(0, '127.0.0.1')
  await assert.rejects(
    adminModule.createApp(runtime, undefined, reader, business),
    /operator requires restricted grants/,
  )
  admin = await adminModule.createApp(runtime, undefined, reader, writer, financeWriter)
  const hasNativeResolution = Boolean(
    (await business.query("SELECT to_regclass('public.open_reconciliation_differences') present"))[0].present,
  )
  await admin.listen(browserCheck && !hasNativeResolution ? 4417 : 0, '127.0.0.1')
  const support = await loginAdmin(admin, 'role_support')
  const get = (path, session = owner) =>
    consoleApi(admin)
      .get(consolePath + path)
      .set('Cookie', session)
  const data = async (path, session) => {
    const res = await get(path, session).expect(200)
    assert.equal(res.body.meta.requestId, res.headers['x-request-id'])
    return res.body.data
  }
  const byId = async (path, id, session) => {
    const item = (await data(path, session)).rows.find((row) => row.id === id)
    assert(item, path + ' did not contain the V3 record')
    return item
  }
  const applicantId = (await get('/auth/me', owner).expect(200)).body.data.id
  const reviewerId = (await get('/auth/me', otherAdmin).expect(200)).body.data.id
  const nativeApplicant = await bindFinance(applicantId),
    nativeReviewer = await bindFinance(reviewerId)

  step = 'V3 client creates actual identity, client, follow-up, schedule and todo'
  const alice = await loginUser('隔离甲'),
    bob = await loginUser('隔离乙')
  const token = alice.access_token
  await consoleApi(admin)
    .get(consolePath + '/users')
    .set('Authorization', 'Bearer ' + token)
    .expect(403)
  await get('/users', '').expect(401)
  const root = await byId('/users?profession=model', alice.user.id)
  assert.match(root['Root ID'], /^[A-Z0-9]{8}$/)
  assert.equal(root.昵称, '隔离甲')
  assert.equal(root.首次注册渠道, 'wechat_miniprogram')
  assert.equal((await data('/users')).total, 2)
  const overview = (await data('/dashboard')).metrics
  assert.equal(overview.用户总数, 2)
  assert.equal(overview.DAU, 2)
  assert.equal(overview.WAU, 2)
  assert.equal(overview.MAU, 2)
  assert.equal(overview.微信小程序, 2)
  assert.equal(Object.keys(overview).filter((key) => key.startsWith('活跃:')).length, 7)
  const repeatVisit = await issueUser(subjects.get(bob.user.id))
  assert.equal((await data('/dashboard')).metrics.DAU, 2)
  await user('/auth/logout', { token: repeatVisit.access_token, body: {} })
  const growth = await data('/analytics/growth?period=7d&pageSize=1')
  assert.equal(growth.metrics.周期新增注册, 2)
  assert.equal(growth.growth.trend.length, 7)
  assert.equal(
    growth.growth.trend.reduce((sum, day) => sum + day.miniProgram, 0),
    2,
  )
  assert.deepEqual(growth.growth.occupations, [{ label: '模特', count: 2 }])
  assert.deepEqual(
    growth.rows.map((row) => [row.首触平台, row.获客渠道, row.付费转化率]),
    [['微信小程序', null, null]],
  )
  assert.equal((await legacyRead('/analytics/growth?period=7d')).body.data.metrics.周期新增注册, 1)
  await get('/analytics/growth?period=90d', support).expect(403)
  await get('/analytics/growth?period=today').expect(400)
  const retention = await data('/analytics/retention')
  assert.equal(retention.metrics['近 30 日 MAU'], 2)
  assert.equal(retention.rows[0]['注册用户'], 2)
  const multiPlatform = await data('/analytics/multi-platform')
  assert.equal(multiPlatform.metrics['近 30 日去重活跃用户（MAU）'], 2)
  const scheduleAnalytics = await data('/analytics/schedules')
  assert.equal(scheduleAnalytics.metrics['近 30 日新建档期总数'], 0)
  const financeAnalytics = await data('/analytics/finance')
  assert.equal(financeAnalytics.rows.length, 0)
  const featureAnalyticsInitial = await data('/analytics/features')
  assert.equal(featureAnalyticsInitial.metrics['近 30 日去重活跃用户（MAU）'], 2)
  assert.equal(featureAnalyticsInitial.rows.length, 0)
  const health = await data('/dashboard/health')
  assert(
    health.rows.some((row) => row.id === 'postgres' && row.服务 === 'PostgreSQL（Admin + V3 业务库）' && row.状态 === '查询正常'),
  )
  assert(health.rows.some((row) => row.id === 'login' && row.状态 === '会话服务正常'))
  assert(health.rows.some((row) => row.id === 'backup'))
  const agreements = await data('/operations/agreements')
  assert.equal(agreements.total, 2)
  assert(agreements.rows.some((row) => row.协议类型 === '用户服务协议' && row.同意用户数 === 2))
  assert(agreements.rows.some((row) => row.协议类型 === '隐私政策' && row.同意用户数 === 2))
  await business.query(
    `INSERT INTO public.reminders(user_id,kind,source_id,trigger_at) VALUES($1,'schedule',$2,now())
    ON CONFLICT (user_id,kind,source_id,trigger_at) DO NOTHING`,
    [alice.user.id, randomUUID()],
  )
  const notifications = await data('/operations/notifications')
  assert(notifications.rows.some((row) => row.用户 === root['Root ID'] && row.通知分类 === '档期提醒' && row.状态 === '未读'))
  const agentHub = await data('/agent-hub')
  assert.equal(agentHub.metrics['活跃用户连接'], 0)
  assert.equal(agentHub.metrics['24h Tool 调用量'], 0)
  assert.equal((await data('/agent-hub/connections')).total, 0)
  assert.equal((await data('/agent-hub/audit-logs')).total, 0)
  assert.equal((await data('/agent-hub/analytics')).rows.length, 0)
  const v3AudienceKey =
    'v3:' +
    createHash('sha256')
      .update(
        JSON.stringify([
          v3Url.hostname.toLowerCase(),
          v3Url.port || '5432',
          decodeURIComponent(v3Url.pathname),
        ]),
      )
      .digest('hex')
  const [v3Platform] = await local.query("INSERT INTO ai_platforms(name) VALUES('V3 隔离测试平台') RETURNING id")
  const [v3Oauth] = await local.query(
    "INSERT INTO oauth_clients(platform_id,name,secret_ref) VALUES($1,'V3 隔离客户端','sec_ref://vault/v3-oauth') RETURNING id",
    [v3Platform.id],
  )
  const [v3Mcp] = await local.query(
    "INSERT INTO mcp_servers(platform_id,name,transport,endpoint) VALUES($1,'V3 MCP','Streamable HTTP','https://mcp.example.com') RETURNING id",
    [v3Platform.id],
  )
  const [v3Tool] = await local.query(
    "INSERT INTO agent_tools(server_id,name,scope,schema,policy,status) VALUES($1,'v3.schedule.list','schedules:read','{}','read','published') RETURNING id",
    [v3Mcp.id],
  )
  const [v3Conn] = await local.query(
    "INSERT INTO user_agent_connections(client_id,status,audience,external_user_id,external_root_code) VALUES($1,'active',$2,$3,$4) RETURNING id",
    [v3Oauth.id, v3AudienceKey, alice.user.id, root['Root ID']],
  )
  await local.query(
    "INSERT INTO agent_call_logs(connection_id,tool_id,environment,success,latency_ms,outcome,audience) VALUES($1,$2,'PROD',true,42,'ok',$3)",
    [v3Conn.id, v3Tool.id, v3AudienceKey],
  )
  assert.equal((await data('/agent-hub')).metrics['活跃用户连接'], 1)
  assert.equal((await data('/agent-hub')).metrics['24h Tool 调用量'], 1)
  assert((await data('/agent-hub/connections')).rows.some((row) => row.id === v3Conn.id && row['Root ID'] === root['Root ID']))
  assert((await data('/agent-hub/audit-logs')).rows.some((row) => row['Root ID'] === root['Root ID'] && row.工具 === 'v3.schedule.list'))
  assert((await data('/agent-hub/analytics')).rows.some((row) => row.工具 === 'v3.schedule.list' && row.调用次数 === 1))
  await command(admin, 'disconnect', owner, { id: v3Conn.id, reason: 'revoke V3 agent connection' }).expect(200)
  assert.equal((await data('/agent-hub')).metrics['活跃用户连接'], 0)
  assert((await data('/agent-hub/connections')).rows.some((row) => row.id === v3Conn.id && row.状态 === 'revoked'))
  await command(admin, 'ticket', owner, {
    userId: sentinel.id,
    title: '未知用户工单测试',
    reason: 'verify missing V3 user rejected',
  }).expect(404)
  const createdTicket = (
    await command(admin, 'ticket', owner, {
      userId: alice.user.id,
      title: '档期对账咨询 13800138000',
      reason: 'create V3 scoped support ticket',
    }).expect(200)
  ).body.data
  const openTickets = await data('/operations/tickets')
  assert(
    openTickets.rows.some(
      (row) => row.id === createdTicket.id && row.用户 === root['Root ID'] && row.状态 === 'open' && !row.标题.includes('13800138000'),
    ),
  )
  assert.equal((await data('/dashboard')).metrics['待处理工单'], 1)
  await command(admin, 'claim', owner, { id: createdTicket.id, reason: 'claim V3 ticket' }).expect(200)
  await command(admin, 'reply', owner, {
    id: createdTicket.id,
    body: '已核对完成，请联系 support@example.com',
    close: true,
    reason: 'close V3 ticket',
  }).expect(200)
  const closedTickets = await data('/operations/tickets')
  assert(closedTickets.rows.some((row) => row.id === createdTicket.id && row.状态 === 'closed'))
  assert.equal((await data('/dashboard')).metrics['待处理工单'], 0)
  const monitoring = await data('/system/monitoring')
  assert(monitoring.rows.some((row) => row.id === 'v3-postgres' && row.状态 === '查询正常'))
  assert(Number(monitoring.metrics['V3 有效用户会话']) >= 2)
  await business.query(
    `INSERT INTO public.user_professional_profiles(user_id,roles,encrypted_contact) VALUES($1,$2,$3)
    ON CONFLICT (user_id) DO NOTHING`,
    [alice.user.id, ['model', 'host'], randomBytes(32)],
  )
  await business.query(
    `INSERT INTO public.user_body_profiles(user_id,encrypted_body) VALUES($1,$2)
    ON CONFLICT (user_id) DO NOTHING`,
    [alice.user.id, randomBytes(32)],
  )
  const careerAssets = await data('/business/career-assets')
  assert(
    careerAssets.rows.some(
      (row) => row.用户 === root['Root ID'] && row.资料分类 === '职业角色档案' && row.职业类型 === 'model / host',
    ),
  )
  assert(careerAssets.rows.some((row) => row.用户 === root['Root ID'] && row.资料分类 === '身材尺码加密档案'))
  await assert.rejects(
    reader.query('SELECT encrypted_body FROM public.user_body_profiles LIMIT 1'),
    /permission denied/i,
  )
  await assert.rejects(
    reader.query('SELECT encrypted_contact FROM public.user_professional_profiles LIMIT 1'),
    /permission denied/i,
  )
  console.log(
    'PASS V3 growth uses native registrations and occupations with a scoped date range, no legacy aggregates',
  )
  await get('/users/' + sentinel.id).expect(404)
  await business.query(
    `INSERT INTO user_channel_accounts(user_id,channel,channel_account_code,created_at)
    SELECT id,'web',$2,created_at+interval '1 second' FROM users WHERE id=$1`,
    [alice.user.id, 'web_' + randomBytes(4).toString('hex').toUpperCase()],
  )
  const attributedUsers = await data('/users?channel=wechat_miniprogram&profession=model')
  assert.equal(attributedUsers.total, 2)
  assert.equal(attributedUsers.metrics.用户总数, 2)
  assert.equal(attributedUsers.metrics.正常用户, 2)
  assert.equal(
    (await data('/users?channel=wechat_miniprogram&status=' + encodeURIComponent('禁用账户'))).total,
    0,
  )
  assert.equal((await data('/users?channel=web')).total, 0)
  assert.equal((await data('/users/' + root['Root ID'])).rows[0].首次注册渠道, 'wechat_miniprogram')
  const boundPlatforms = (await data('/users/' + alice.user.id + '?tab=2')).rows.map((row) => row.平台).sort()
  assert.deepEqual(boundPlatforms, ['web', 'wechat_miniprogram'])
  assert((await data('/users/identities')).rows.some((row) => row['Root ID'] === root['Root ID']))
  const [device] = (await data('/users/' + alice.user.id + '?tab=3')).rows
  assert.equal(device.状态, 'active')
  const [installation] = await business.query(
    `SELECT i.id,encode(i.device_hash,'hex') AS hash
    FROM public.user_sessions s JOIN public.user_installations i ON (i.id,i.user_id)=(s.installation_id,s.user_id)
    WHERE s.id=$1`,
    [device.id],
  )
  assert.equal(device.设备标识, '…' + installation.id.slice(-6))
  assert(!JSON.stringify(device).includes(installation.id))
  assert(!JSON.stringify(device).includes(installation.hash))
  const miniProgramSessions = await data('/users/sessions?channel=wechat_miniprogram')
  assert.equal(miniProgramSessions.rows.filter((row) => row.状态 === 'active').length, 2)
  assert.equal(miniProgramSessions.rows.filter((row) => row.状态 === 'revoked').length, 1)
  assert.equal((await data('/users/sessions?channel=ios')).total, 0)
  const client = await user('/clients', {
    token,
    body: { name: '隔离客户', phone: '202-555-0116', email: 'contact@example.invalid' },
  })
  const follow = await user('/followups', {
    token,
    body: { client_id: client.id, client_name: client.name, content: '隔离商务', quote_amount: '123.45' },
  })
  const scheduleBody = (currency, amount, day) => ({
    title: '隔离档期 ' + currency,
    category: '拍摄',
    status: 'confirmed',
    client_id: client.id,
    currency,
    start_at: day + 'T10:00:00+08:00',
    end_at: day + 'T12:00:00+08:00',
    pricing: { mode: 'per_event', quantity: '1', unit_price: amount },
  })
  const schedule = await user('/schedules', { token, body: scheduleBody('CNY', '123.45', '2024-02-18') })
  const usd = await user('/schedules', { token, body: scheduleBody('USD', '56.78', '2024-02-19') })
  const todo = await user('/todos', {
    token,
    body: {
      title: '隔离待办',
      category: 'work',
      priority: 'medium',
      reminder: 'none',
      schedule_id: schedule.id,
      client_id: client.id,
      followup_id: follow.id,
    },
  })
  assert.equal(
    (await byId('/business/schedules?date=2024-02-18&category=%E6%8B%8D%E6%91%84', schedule.id)).报价,
    '123.45',
  )
  assert.equal((await byId('/business/schedules/' + schedule.id, schedule.id, support)).报价, undefined)
  assert.equal((await byId('/users/' + alice.user.id + '?tab=4', schedule.id)).报价, '123.45')
  assert.equal((await byId('/business/todos', todo.id)).关联档期, schedule.id)
  assert.equal((await byId('/users/' + alice.user.id + '?tab=5', todo.id)).关联跟进, follow.id)
  assert.equal((await byId('/business/follow-ups', follow.id)).客户, client.name)
  assert.equal((await byId('/users/' + alice.user.id + '?tab=6', follow.id)).客户, client.name)
  assert.equal((await byId('/business/clients', client.id)).电话, undefined)
  assert((await data('/business/audit')).rows.some((row) => row.对象 === schedule.id))
  await user('/schedules/' + schedule.id, { token: bob.access_token, status: 404 })
  await user('/todos/' + todo.id, { token: bob.access_token, status: 404 })
  const privacy = await user('/privacy/requests', { token, body: { kind: 'deletion' } })
  assert.equal((await byId('/users/data-requests?requestKind=deletion', privacy.id)).状态, 'pending')
  assert.equal((await byId('/users/deletion-approvals', privacy.id)).状态, 'pending')
  assert.equal((await data('/users/' + bob.user.id + '?tab=8')).total, 0)
  assert((await data('/users/audit')).rows.some((row) => row.操作内容 === 'wechat_login'))
  assert((await data('/users/' + alice.user.id + '?tab=9')).rows.every((row) => row.用户 === root['Root ID']))
  const [mergeRecord] = await business.query(
    `INSERT INTO public.user_merge_records(user_id,target_user_id,status) VALUES($1,$2,'pending') RETURNING id`,
    [alice.user.id, bob.user.id],
  )
  const mergeQueue = await data('/users/merge-approvals')
  assert.equal(mergeQueue.total, 1)
  assert.equal(mergeQueue.metrics.待审核, 1)
  assert.equal(mergeQueue.metrics.高风险冲突, 1)
  assert.equal(mergeQueue.rows[0].id, mergeRecord.id)
  assert.equal(mergeQueue.rows[0].源账户, root['Root ID'])
  assert.equal(mergeQueue.rows[0].源档期数 >= 1, true)
  assert.equal((await data('/users/merge-approvals?status=' + encodeURIComponent('高风险冲突'))).total, 1)
  await command(admin, 'merge', owner, {
    id: mergeRecord.id,
    reason: '验证 V3 合并申请只读保护',
    ticket: 'CDQ-MERGE-RO',
  }).expect(409)
  console.log(
    'PASS native V3 login and independent Admin RBAC; business records match across APIs; no legacy rows or sensitive fields',
  )

  step = 'real V3 ledger, per-currency balances and frozen reconciliation'
  const payment = await user('/schedules/' + schedule.id + '/payments', {
    token,
    body: {
      stage: 'deposit',
      amount: '23.45',
      currency: 'CNY',
      paid_on: '2024-02-20',
      method: 'bank',
      notes: '隔离到款',
    },
  })
  const current = await user('/schedules/' + schedule.id + '/settlement', { token })
  const balance = async (id) => byId('/finance/settlements', id)
  assert.equal((await balance(schedule.id)).已收金额, current.received)
  assert.equal((await balance(schedule.id)).待收金额, '100.00')
  assert.equal((await balance(usd.id)).待收金额, '56.78')
  const totals = (await data('/finance')).rows
  assert.deepEqual((await data('/users/' + alice.user.id + '?tab=7')).rows, totals)
  assert(totals.some((row) => row.币种 === 'CNY' && row.实际到账 === '23.45'))
  assert(totals.some((row) => row.币种 === 'USD' && row.待收款 === '56.78'))
  const financeOverview = (await data('/dashboard')).metrics
  assert.equal(financeOverview.档期总数, 2)
  assert.equal(financeOverview.今日新增档期, 2)
  assert.equal(financeOverview.待处理商务跟进, 1)
  assert.equal(financeOverview.合作总报价, '123.45')
  assert.equal(financeOverview.实际到账, '23.45')
  assert.equal(financeOverview.待收款业务余额, '100.00')
  const limitedOverview = (await data('/dashboard', support)).metrics
  for (const amount of ['合作总报价', '实际到账', '待收款业务余额'])
    assert.equal(limitedOverview[amount], undefined)
  assert.equal(limitedOverview.待处理工单, 0)
  console.log(
    'PASS V3 overview uses deduplicated session activity, native schedules and followups, and permission-scoped CNY finance totals',
  )
  assert.equal((await byId('/finance/payments', payment.id)).到账金额, '23.45')
  await get('/finance/transactions', support).expect(403)
  await get('/users/' + alice.user.id + '?tab=7', support).expect(403)
  const base = '/accounting/reconciliation'
  const { groups } = await user(base + '?month=2024-02&currency=CNY', { token })
  const [{ payer_id, currency, version }] = groups
  await user(base + '/confirm', { token, body: { payer_id, currency, version, month: '2024-02' } })
  const {
    items: [statement],
  } = await user(base + '/history?month=2024-02&currency=CNY', { token })
  const snap = await byId('/finance/reconciliation', statement.id)
  assert.equal(snap.待收金额, '100.00')
  assert.equal(snap.快照版本, version)
  await user('/payments/' + payment.id + '/reverse', { token, body: { reason: '隔离演练冲正' } })
  assert.equal((await balance(schedule.id)).待收金额, '123.45')
  assert.equal((await data('/finance/payments')).total, 0)
  assert((await data('/finance/transactions')).rows.some((row) => row.冲正时间 && row.金额 === '23.45'))
  assert.deepEqual(await byId('/finance/reconciliation', statement.id), snap)
  console.log(
    'PASS V3 receipts and reversals feed real per-currency balances; frozen reconciliation survives reversal',
  )

  step = 'verify V3 deletion intake against live schedules, settlements and user evidence'
  const deletionPath = '/users/deletion-approvals'
  const inbox = await byId(deletionPath, privacy.id)
  assert.equal(inbox.注销预检.在途档期, 2)
  assert.equal(inbox.注销预检.未定价或余额未归零, 2)
  assert.equal(inbox.注销预检.有差额的对账分组, 0)
  const live = (await user(base + '?month=2024-02&currency=CNY', { token })).groups[0]
  const earlierDifference = await user(base + '/differences', {
    token,
    body: {
      payer_id: live.payer_id,
      currency: live.currency,
      version: live.version,
      month: '2024-02',
      reason: 'tax',
      actual: '110.00',
    },
  })
  assert.equal((await byId(deletionPath, privacy.id)).注销预检.有差额的对账分组, 1)
  // V3 has no public adjustment creation route. Insert a pending case only in this disposable database.
  await business.query(
    `INSERT INTO financial_adjustments(user_id,schedule_id,reason,amount,currency)
    VALUES($1,$2,'commission',3.00,'CNY')`,
    [alice.user.id, schedule.id],
  )
  assert.equal((await byId(deletionPath, privacy.id)).注销预检.待审调整, 1)
  const unpriced = await user('/schedules', {
    token,
    body: { ...scheduleBody('CNY', '1.00', '2024-03-05'), title: '未定价预检档期', pricing: null },
  })
  await user('/schedules/' + unpriced.id + '/update', { token, body: { status: 'completed' } })
  assert.equal((await byId(deletionPath, privacy.id)).注销预检.未定价或余额未归零, 3)

  const bobToken = bob.access_token
  const bobDeletion = await user('/privacy/requests', { token: bobToken, body: { kind: 'deletion' } })
  const bobBooking = async (amount, day, status) =>
    user('/schedules', {
      token: bobToken,
      body: {
        ...scheduleBody('CNY', amount, day),
        title: '注销核查档期 ' + day,
        client_id: undefined,
        status,
      },
    })
  const paidBooking = await bobBooking('40.00', '2024-03-08', 'confirmed')
  await user('/schedules/' + paidBooking.id + '/payments', {
    token: bobToken,
    body: { stage: 'final', amount: '40.00', currency: 'CNY', paid_on: '2024-03-08', method: 'bank' },
  })
  await user('/schedules/' + paidBooking.id + '/update', { token: bobToken, body: { status: 'completed' } })
  const bobLive = (await user(base + '?month=2024-03&currency=CNY', { token: bobToken })).groups[0]
  await user(base + '/confirm', {
    token: bobToken,
    body: {
      payer_id: bobLive.payer_id,
      currency: bobLive.currency,
      version: bobLive.version,
      month: '2024-03',
    },
  })
  const cancelled = await bobBooking('200.00', '2024-03-10', 'confirmed')
  await user('/schedules/' + cancelled.id + '/cancel', { token: bobToken, body: {} })
  const clean = await byId(deletionPath, bobDeletion.id)
  assert.deepEqual(
    [clean.注销预检.在途档期, clean.注销预检.未定价或余额未归零, clean.注销预检.有差额的对账分组],
    [0, 0, 0],
  )
  assert.equal(clean.注销预检.用户自助导出, '未查到完成记录')
  assert.match(clean.身份核验, /待提供独立核验/)
  const [blockedReview] = (await data(deletionPath + '?status=' + encodeURIComponent('业务/财务核查中'))).rows
  assert.equal(blockedReview.id, privacy.id)
  const worklist = await data(deletionPath)
  assert.deepEqual(worklist.metrics, { 全部注销申请: 2, 待初审: 2, '业务/财务核查中': 1 })
  assert(worklist.disabledFilters['已批准 (冷静期)'])
  await get(deletionPath + '?status=cooldown').expect(422)
  await get(deletionPath, support).expect(403)
  for (const application of [privacy, bobDeletion])
    await command(admin, 'delete', owner, { id: application.id }).expect(409)
  await user('/auth/me', { token: bobToken })
  assert.equal((await byId(deletionPath, bobDeletion.id)).状态, 'pending')
  console.log(
    'PASS V3 deletion intake checks live blockers, skips settled history, and requires independent proof even on a clear account',
  )

  step = 'approve V3 financial adjustments with native actors and preserve the immutable journal'
  const adjust = { id: usd.id, amount: '1.00', direction: 'deduction', v3Reason: 'commission' }
  await command(readOnly, 'adjust', owner, adjust).expect(409)
  await command(admin, 'adjust', support, adjust).expect(403)
  await command(admin, 'adjust', owner, { ...adjust, v3Reason: 'overtime' }).expect(422)
  await command(admin, 'adjust', owner, { ...adjust, amount: '100.00' }).expect(422)
  await command(admin, 'adjust', await loginAdmin(admin, 'role_super_admin'), adjust).expect(403)
  const stale = (await command(admin, 'adjust', owner, adjust).expect(200)).body.data.id
  const usdPayment = await user('/schedules/' + usd.id + '/payments', {
    token,
    body: {
      stage: 'deposit',
      amount: '1.00',
      currency: 'USD',
      paid_on: '2024-02-20',
      method: 'bank',
    },
  })
  await command(admin, 'decide', otherAdmin, { id: stale, decision: 'approved' }).expect(409)
  assert.equal((await byId('/finance/adjustments', stale)).状态, 'pending')
  await command(admin, 'decide', otherAdmin, { id: stale, decision: 'rejected' }).expect(200)
  assert.equal((await byId('/finance/adjustments', stale)).状态, 'rejected')
  assert.equal(
    (
      await business.query(
        'SELECT count(*)::int n FROM financial_adjustment_decisions WHERE approval_id=$1',
        [stale],
      )
    )[0].n,
    0,
  )
  const submitted = (await command(admin, 'adjust', owner, { ...adjust, amount: '5.78' }).expect(200)).body
    .data.id
  await command(legacy, 'decide', otherAdmin, { id: submitted, decision: 'approved' }).expect(409)
  await command(admin, 'decide', owner, { id: submitted, decision: 'approved' }).expect(403)
  assert.equal((await user('/schedules/' + usd.id + '/settlement', { token })).outstanding, '55.78')
  const ledgerBefore = await business.query(
    'SELECT id,amount,currency FROM transactions WHERE schedule_id=$1 ORDER BY id',
    [usd.id],
  )
  const decision = { id: submitted, decision: 'approved' }
  const nonce = randomUUID()
  try {
    await business.query('GRANT CREATE ON SCHEMA public TO cdq_v3_finance_operator')
    await command(admin, 'decide', otherAdmin, decision).expect(503)
  } finally {
    await business.query('REVOKE CREATE ON SCHEMA public FROM cdq_v3_finance_operator')
  }
  await local.query(`CREATE FUNCTION fail_test_adjustment_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='adjust.executed' THEN RAISE EXCEPTION 'isolated audit failure'; END IF;
    RETURN NEW; END $$;
    CREATE TRIGGER fail_test_adjustment_audit BEFORE INSERT ON admin_audit_events
    FOR EACH ROW EXECUTE FUNCTION fail_test_adjustment_audit()`)
  try {
    await command(admin, 'decide', otherAdmin, decision, nonce).expect(500)
    assert.equal((await user('/schedules/' + usd.id + '/settlement', { token })).outstanding, '50.00')
    await command(admin, 'decide', otherAdmin, { ...decision, decision: 'rejected' }).expect(409)
  } finally {
    await local.query(
      'DROP TRIGGER fail_test_adjustment_audit ON admin_audit_events; DROP FUNCTION fail_test_adjustment_audit()',
    )
  }
  await command(admin, 'decide', otherAdmin, decision, nonce).expect(200)
  const [native] = await business.query(
    `SELECT a.amount::text,a.reason,d.reviewer_id,r.requester_id
    FROM financial_adjustments a JOIN financial_adjustment_decisions f ON f.adjustment_id=a.id
    JOIN admin_approval_decisions d USING(approval_id) JOIN admin_approval_requests r ON r.id=d.approval_id
    WHERE d.approval_id=$1`,
    [submitted],
  )
  assert.deepEqual(native, {
    amount: '5.78',
    reason: 'commission',
    reviewer_id: nativeReviewer,
    requester_id: nativeApplicant,
  })
  assert.equal((await byId('/finance/adjustments', submitted)).状态, 'approved')
  assert.equal((await balance(usd.id)).待收金额, '50.00')
  const addition = (
    await command(admin, 'adjust', owner, {
      ...adjust,
      amount: '2.25',
      direction: 'addition',
      v3Reason: 'overtime',
    }).expect(200)
  ).body.data.id
  await command(admin, 'decide', otherAdmin, { id: addition, decision: 'approved' }).expect(200)
  assert.equal((await user('/schedules/' + usd.id + '/settlement', { token })).outstanding, '52.25')
  assert.equal((await user('/payments/' + usdPayment.id, { token })).amount, '1.00')
  assert.deepEqual(
    await business.query('SELECT id,amount,currency FROM transactions WHERE schedule_id=$1 ORDER BY id', [
      usd.id,
    ]),
    ledgerBefore,
  )
  assert.deepEqual(await byId('/finance/reconciliation', statement.id), snap)
  console.log(
    'PASS V3 native finance approval, distinct role mappings, stale recheck, audit recovery, and unchanged ledger and snapshot',
  )

  step = 'Admin and native V3 confirm the same complete monthly group'
  const secondUsd = await user('/schedules', {
    token,
    body: {
      ...scheduleBody('USD', '30.00', '2024-02-01'),
      title: '同月 "第二档期"  验收',
      start_at: '2024-02-01T00:30:00+08:00',
      end_at: '2024-02-01T01:30:00+08:00',
    },
  })
  const monthly = { ids: [usd.id, secondUsd.id], payerId: client.id, month: '2024-02' }
  await command(readOnly, 'finance.snapshot', owner, monthly).expect(409)
  await command(admin, 'finance.snapshot', support, monthly).expect(403)
  await command(admin, 'finance.snapshot', owner, { ...monthly, ids: [usd.id] }).expect(409)
  await command(admin, 'finance.snapshot', owner, { ...monthly, ids: [usd.id, schedule.id] }).expect(409)
  await command(admin, 'finance.snapshot', owner, { ...monthly, ids: [schedule.id] }).expect(409)
  await command(admin, 'finance.snapshot', owner, {
    ...monthly,
    ids: [unpriced.id],
    month: '2024-03',
  }).expect(409)

  const staleMonthly = (await command(admin, 'finance.snapshot', owner, monthly).expect(200)).body.data.id
  await user('/schedules/' + secondUsd.id + '/payments', {
    token,
    body: {
      stage: 'deposit',
      amount: '10.00',
      currency: 'USD',
      paid_on: '2024-02-27',
      method: 'bank',
    },
  })
  await command(admin, 'decide', otherAdmin, { id: staleMonthly, decision: 'approved' }).expect(409)
  await command(admin, 'decide', otherAdmin, { id: staleMonthly, decision: 'rejected' }).expect(200)
  assert.equal((await user(base + '/history?month=2024-02&currency=USD', { token })).items.length, 0)

  const nativeMonth = (await user(base + '?month=2024-02&currency=USD', { token })).groups[0]
  const monthlyApproval = (await command(admin, 'finance.snapshot', owner, monthly).expect(200)).body.data.id
  const monthReview = (await get('/approvals', otherAdmin).expect(200)).body.data.find(
    (row) => row.id === monthlyApproval,
  )
  assert.equal(monthReview.changes.version, nativeMonth.version)
  await command(legacy, 'decide', otherAdmin, { id: monthlyApproval, decision: 'approved' }).expect(409)
  await command(admin, 'decide', owner, { id: monthlyApproval, decision: 'approved' }).expect(403)
  const monthlyKey = randomUUID(),
    verdict = { id: monthlyApproval, decision: 'approved' }
  await local.query(`CREATE FUNCTION fail_test_monthly_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='finance.snapshot.executed' THEN RAISE EXCEPTION 'isolated audit failure'; END IF;
    RETURN NEW; END $$;
    CREATE TRIGGER fail_test_monthly_audit BEFORE INSERT ON admin_audit_events
    FOR EACH ROW EXECUTE FUNCTION fail_test_monthly_audit()`)
  try {
    await command(admin, 'decide', otherAdmin, verdict, monthlyKey).expect(500)
    await command(admin, 'decide', otherAdmin, { ...verdict, decision: 'rejected' }).expect(409)
  } finally {
    await local.query(
      'DROP TRIGGER fail_test_monthly_audit ON admin_audit_events; DROP FUNCTION fail_test_monthly_audit()',
    )
  }
  await command(admin, 'decide', otherAdmin, verdict, monthlyKey).expect(200)
  const entries = (await user(base + '/history?month=2024-02&currency=USD', { token })).items
  assert.equal(entries.length, 1)
  assert.deepEqual(entries[0].statement, nativeMonth)
  const nativeRepeat = await user(base + '/confirm', {
    token,
    body: {
      payer_id: nativeMonth.payer_id,
      currency: 'USD',
      version: nativeMonth.version,
      month: '2024-02',
    },
  })
  assert.equal(nativeRepeat.id, entries[0].id)
  assert.equal((await byId('/finance/reconciliation', nativeRepeat.id)).快照版本, nativeMonth.version)

  const bobBefore = (await user(base + '/history?month=2024-03&currency=CNY', { token: bobToken })).items
  const existingApproval = (
    await command(admin, 'finance.snapshot', owner, {
      ids: [paidBooking.id],
      payerId: paidBooking.id,
      month: '2024-03',
    }).expect(200)
  ).body.data.id
  await command(admin, 'decide', otherAdmin, { id: existingApproval, decision: 'approved' }).expect(200)
  assert.deepEqual(
    (await user(base + '/history?month=2024-03&currency=CNY', { token: bobToken })).items,
    bobBefore,
  )
  assert.deepEqual(await byId('/finance/reconciliation', statement.id), snap)
  console.log(
    'PASS V3 monthly full group, pending blockers, stale and wrong-source denial, independent approvals, native version parity and bidirectional deduplication',
  )

  step = 'fail closed for writes, pending approvals and unavailable V3 routes'
  const capabilities = (await get('/capabilities').expect(200)).body.data
  assert(
    capabilities.includes('version') &&
      capabilities.includes('revoke-all') &&
      capabilities.includes('finance.snapshot'),
  )
  await command(readOnly, 'revoke-all', owner, { id: alice.user.id }).expect(409)
  await command(admin, 'disable', owner, { id: sentinel.id }).expect(409)
  await command(admin, 'decide', otherAdmin, { id: pending, decision: 'approved' }).expect(409)
  const [blocked] = await local.query('SELECT status FROM admin_approval_requests WHERE id=$1', [pending])
  assert.equal(blocked.status, 'pending')
  assert(!(await get('/approvals').expect(200)).body.data.some((row) => row.id === pending))
  assert.equal((await data('/users/security')).metrics['近 7 日账号禁用记录'], 0)
  await get('/users/security', '').expect(401)
  await get('/apps').expect(200)
  await user('/auth/me', { token })
  console.log(
    'PASS read-only connection, hidden write capabilities, existing approval rollback and unavailable routes fail closed',
  )

  step = 'V3 user export is scoped, separately approved, and consumed exactly once'
  assert(['export', 'download', 'revoke-download'].every((action) => capabilities.includes(action)))
  assert.equal((await data('/users/exports')).total, 0)
  await command(admin, 'download', owner, { id: legacyDownload }).expect(409)
  await command(admin, 'decide', otherAdmin, { id: legacyPendingExport, decision: 'approved' }).expect(409)
  assert((await legacyRead('/approvals')).body.data.some((row) => row.id === legacyPendingExport))
  const exportInput = { ids: [alice.user.id] }
  await command(admin, 'export', support, exportInput).expect(403)
  await command(admin, 'export', owner, { ids: [alice.user.id, sentinel.id] }).expect(404)
  const exportNonce = randomUUID()
  const application = (await command(admin, 'export', owner, exportInput, exportNonce).expect(200)).body.data
  const acting = { id: application.id, decision: 'approved' }
  assert.equal(application.status, 'pending')
  const details = (await get('/approvals', otherAdmin).expect(200)).body.data.find(
    (row) => row.id === application.id,
  )
  assert.deepEqual(details.changes, {
    业务源: 'V3 用户业务库',
    选中用户数: 1,
    '用户编号（脱敏）': [root['Root ID'].slice(0, 3) + '***' + root['Root ID'].slice(-2)],
  })
  assert((await data('/dashboard/tasks')).rows.some((row) => row.id === application.id))
  assert(!(await legacyRead('/dashboard/tasks')).body.data.rows.some((row) => row.id === application.id))
  await command(legacy, 'decide', otherAdmin, acting).expect(409)
  await command(admin, 'decide', owner, acting).expect(403)
  try {
    await business.query("UPDATE users SET created_at=created_at+interval '1 second' WHERE id=$1", [
      alice.user.id,
    ])
    await command(admin, 'decide', otherAdmin, acting).expect(409)
    assert.equal((await byId('/users/exports', application.id)).状态, 'pending')
  } finally {
    await business.query("UPDATE users SET created_at=created_at-interval '1 second' WHERE id=$1", [
      alice.user.id,
    ])
  }
  await command(admin, 'decide', otherAdmin, acting).expect(200)
  const job = await byId('/users/exports', application.id)
  assert.equal(job.状态, 'ready')
  const id = job.下载任务ID
  // A matching UUID in the original Admin database must not redirect an approved V3 download.
  await local.query('INSERT INTO users(id,wechat_openid) VALUES($1,$2)', [alice.user.id, randomUUID()])
  await command(legacy, 'export', owner, exportInput, exportNonce).expect(409)
  await command(legacy, 'download', owner, { id }).expect(409)
  await command(admin, 'download', otherAdmin, { id }).expect(409)
  await command(admin, 'download', support, { id }).expect(403)
  const nonces = [randomUUID(), randomUUID()]
  const attempts = await Promise.all(nonces.map((nonce) => command(admin, 'download', owner, { id }, nonce)))
  assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409])
  const success = attempts.findIndex((response) => response.status === 200)
  const out = attempts[success].body.data.rows
  assert.equal(out.length, 1)
  assert.deepEqual(Object.keys(out[0]).sort(), [
    'created_at',
    'first_registered_channel',
    'root_code',
    'status',
  ])
  assert.equal(out[0].root_code, root['Root ID'])
  assert.equal(out[0].first_registered_channel, 'wechat_miniprogram')
  await command(admin, 'download', owner, { id }, nonces[success]).expect(409)
  assert.equal((await byId('/users/exports', application.id)).状态, 'downloaded')
  const [proof] = await local.query(
    `SELECT a.after_diff,c.result FROM admin_audit_events a
    JOIN admin_commands c ON c.key=$2 AND c.actor_id=a.actor_admin_id
    WHERE a.resource_id=$1 AND a.action='download' AND a.outcome='success'`,
    [id, nonces[success]],
  )
  assert.deepEqual(proof, { after_diff: { used: true }, result: null })

  const retryRequest = (await command(admin, 'export', owner, exportInput).expect(200)).body.data.id
  await command(admin, 'decide', otherAdmin, { id: retryRequest, decision: 'approved' }).expect(200)
  const retryJob = (await byId('/users/exports', retryRequest)).下载任务ID
  const retryNonce = randomUUID()
  try {
    await business.query('REVOKE SELECT (root_code) ON users FROM cdq_v3_admin_reader')
    await command(admin, 'download', owner, { id: retryJob }, retryNonce).expect(500)
    assert.equal((await byId('/users/exports', retryRequest)).状态, 'ready')
  } finally {
    await business.query('GRANT SELECT (root_code) ON users TO cdq_v3_admin_reader')
  }
  assert.deepEqual(
    (await command(admin, 'download', owner, { id: retryJob }, retryNonce).expect(200)).body.data.rows,
    out,
  )

  for (const state of ['revoked', 'expired']) {
    const requestId = (await command(admin, 'export', owner, { ids: [bob.user.id] }).expect(200)).body.data.id
    await command(admin, 'decide', otherAdmin, { id: requestId, decision: 'approved' }).expect(200)
    const grant = (await byId('/users/exports', requestId)).下载任务ID
    if (state === 'revoked') {
      await command(legacy, 'revoke-download', owner, { id: grant }).expect(409)
      await command(admin, 'revoke-download', owner, { id: grant }).expect(200)
    } else {
      await local.query(
        "UPDATE admin_export_download_grants SET expires_at=now()-interval '1 second' WHERE job_id=$1",
        [grant],
      )
    }
    await command(admin, 'download', owner, { id: grant }).expect(409)
    assert.equal((await byId('/users/exports', requestId)).状态, state)
  }
  console.log(
    'PASS dual V3 user export approval, wrong-source isolation, allowlisted download, concurrent single-use, retry after read failure, revoke, expiry and audit',
  )

  step = 'consume approved release settings through native V3 authentication'
  const configPath = '/api/v1/client/release-config'
  const configuration = async (session, version = '1.2.0', status = 200) => {
    const response = await appUser
      .get(configPath)
      .query({ version })
      .set('Authorization', 'Bearer ' + session.access_token)
      .expect(status)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    assert.equal(response.headers['x-request-id'], response.body.request_id)
    return response.body.data
  }
  await appUser.get(configPath).query({ version: '1.2.0' }).expect(401)
  await appUser.get(configPath).query({ version: '1.2.0' }).set('Cookie', owner).expect(401)
  await appUser
    .get(configPath)
    .query({ version: '1.2.0', environment: 'PROD', user_id: bob.user.id })
    .set('Authorization', 'Bearer ' + alice.access_token)
    .expect(400)
  await configuration(alice, '1.02.0', 400)
  await get('/client/release-config').expect(404)
  const approveRelease = async (action, input, before) => {
    const result = (await command(admin, action, owner, input).expect(200)).body.data
    assert.equal(result.status, 'pending')
    if (before) await before()
    await command(admin, 'decide', otherAdmin, { id: result.id, decision: 'approved' }).expect(200)
  }
  const newVersion = (
    await command(admin, 'version', owner, {
      app: 'mini_program',
      version: '1.10.0',
      notes: '隔离 V3 发布测试',
    }).expect(200)
  ).body.data
  await approveRelease('release', { id: newVersion.id }, async () =>
    assert.equal((await configuration(alice)).registeredVersion, null),
  )
  await approveRelease('minimum', { app: 'mini_program', version: '1.10.0' }, async () =>
    assert.equal((await configuration(alice)).upgradeRequired, false),
  )
  assert.equal((await configuration(alice)).registeredVersion, '1.10.0')
  assert.equal((await configuration(alice)).upgradeRequired, true)
  assert.equal((await configuration(alice, '1.10.0')).upgradeRequired, false)

  const flag = {
    app: 'mini_program',
    env: 'DEV',
    key: 'v3.reviewed',
    percentage: 0,
    whitelist: [bob.user.id],
  }
  assert.equal((await local.query('SELECT id FROM users WHERE id=$1', [bob.user.id])).length, 0)
  const oldFlag = (
    await command(legacy, 'flag', owner, { ...flag, percentage: 100, whitelist: [alice.user.id] }).expect(200)
  ).body.data
  await command(admin, 'decide', otherAdmin, { id: oldFlag.id, decision: 'approved' }).expect(409)
  await command(legacy, 'decide', otherAdmin, { id: oldFlag.id, decision: 'approved' }).expect(200)
  assert.deepEqual((await configuration(alice)).features, {})
  const wrongAudience = (
    await command(admin, 'flag', owner, { ...flag, whitelist: [sentinel.id] }).expect(200)
  ).body.data
  await command(admin, 'decide', otherAdmin, { id: wrongAudience.id, decision: 'approved' }).expect(409)
  await approveRelease('flag', flag, async () => assert.deepEqual((await configuration(bob)).features, {}))
  assert.equal((await configuration(alice)).features['v3.reviewed'], false)
  assert.equal((await configuration(bob)).features['v3.reviewed'], true)
  const [rule] = (await data('/apps/feature-flags?app=mini_program&env=DEV')).rows
  assert.equal(rule.白名单人数, 1)
  await approveRelease('flag.rollout', { id: rule.id, ruleVersion: rule.规则版本, percentage: 100 })
  assert.equal((await configuration(alice)).features['v3.reviewed'], true)
  await approveRelease('flag.rollback', { id: rule.id })
  assert.equal((await configuration(alice)).features['v3.reviewed'], false)
  assert.equal((await configuration(bob)).features['v3.reviewed'], true)
  assert.equal(
    (await legacyRead('/apps/feature-flags?app=mini_program&env=DEV')).body.data.rows[0].灰度比例,
    100,
  )
  await approveRelease('flag', { ...flag, env: 'STAGING', percentage: 100 })
  assert.equal((await configuration(alice)).features['v3.reviewed'], false)

  const maintenance = {
    app: 'mini_program',
    env: 'DEV',
    notice: '隔离 V3 维护公告',
    active: true,
    expectedRecoveryAt: '2030-02-06T03:00:00.000Z',
    allowExistingSessions: false,
  }
  const protectedRead = (session, version) => {
    let call = enforcedGateway
      .get('/api/v1/client/schedules')
      .set('Authorization', 'Bearer ' + session.access_token)
    if (version !== undefined) call = call.set('X-Client-Version', version)
    return call
  }
  const olderFamily = await issueUser(subjects.get(alice.user.id), enforcedGateway)
  await protectedRead(olderFamily).expect(400)
  await protectedRead(olderFamily).query({ version: '1.10.0' }).expect(400)
  const upgrade = await protectedRead(olderFamily, '1.2.0').expect(426)
  assert.equal(upgrade.body.error.code, 'UPGRADE_REQUIRED')
  await protectedRead(olderFamily, '1.10.0').expect(200)
  await enforcedGateway
    .get(configPath)
    .query({ version: '1.2.0' })
    .set('Authorization', 'Bearer ' + olderFamily.access_token)
    .expect(200)
  await approveRelease('maintenance', { ...maintenance, env: 'STAGING' })
  assert.equal((await configuration(alice)).maintenance.active, false)
  await approveRelease('maintenance', maintenance, async () =>
    assert.equal((await configuration(alice)).maintenance.active, false),
  )
  assert.deepEqual((await configuration(alice)).maintenance, {
    active: true,
    notice: maintenance.notice,
    expectedRecoveryAt: maintenance.expectedRecoveryAt,
    allowExistingSessions: false,
  })
  const denied = await protectedRead(olderFamily, '1.10.0').expect(503)
  assert.deepEqual(denied.body.error, { code: 'MAINTENANCE', message: maintenance.notice })
  const afterOpening = await issueUser(subjects.get(alice.user.id), enforcedGateway)
  const [priorTodos] = await business.query('SELECT count(*)::int n FROM public.todos WHERE user_id=$1', [
    alice.user.id,
  ])
  await enforcedGateway
    .post('/api/v1/client/todos')
    .set('Authorization', 'Bearer ' + afterOpening.access_token)
    .set('X-Client-Version', '1.10.0')
    .set('Idempotency-Key', randomUUID())
    .send({ title: '维护期间应拒绝的待办', category: 'work', priority: 'medium', reminder: 'none' })
    .expect(503)
  assert.deepEqual(
    (await business.query('SELECT count(*)::int n FROM public.todos WHERE user_id=$1', [alice.user.id]))[0],
    priorTodos,
  )
  await approveRelease('maintenance', { ...maintenance, notice: '已更新公告', allowExistingSessions: true })
  await protectedRead(afterOpening, '1.10.0').expect(503)
  await protectedRead(olderFamily, '1.10.0').expect(200)
  await protectedRead(olderFamily, '1.2.0').expect(426)
  await makeGateway(true, false)
    .get('/api/v1/client/schedules')
    .set('Authorization', 'Bearer ' + olderFamily.access_token)
    .set('X-Client-Version', '1.10.0')
    .expect(503)
  const familyRotation = await user('/auth/refresh', {
    through: enforcedGateway,
    body: { refresh_token: olderFamily.refresh_token },
  })
  await protectedRead(familyRotation, '1.10.0').expect(200)
  await protectedRead(olderFamily, '1.10.0').expect(401)
  await approveRelease('maintenance', { ...maintenance, active: false })
  assert.deepEqual((await configuration(alice)).maintenance, {
    active: false,
    notice: null,
    expectedRecoveryAt: null,
    allowExistingSessions: null,
  })
  await protectedRead(afterOpening, '1.10.0').expect(200)
  await approveRelease('maintenance', { ...maintenance, allowExistingSessions: true })
  await protectedRead(afterOpening, '1.10.0').expect(200)
  await approveRelease('maintenance', { ...maintenance, active: false })
  await user('/auth/logout', { through: enforcedGateway, token: familyRotation.access_token, body: {} })
  await user('/auth/logout', { through: enforcedGateway, token: afterOpening.access_token, body: {} })
  console.log(
    'PASS native V3 release guard rejects obsolete versions and maintenance writes, preserves rotated existing families, and resets cutoff only on reopening',
  )
  console.log(
    'PASS isolated native V3 release gateway, approved settings, source and environment isolation, audience-specific rollout and rollback',
  )

  step = 'revoke live V3 sessions and recover the cross-database audit'
  const refresh = (session, status) =>
    user('/auth/refresh', {
      body: { refresh_token: session.refresh_token },
      status,
    })
  const inactive = async (session) => {
    await user('/auth/me', { token: session.access_token, status: 401 })
    await refresh(session, 401)
  }
  const sessionId = async (session) => {
    const [row] = await business.query('SELECT id FROM public.user_sessions WHERE token_hash=$1', [
      createHash('sha256').update(session.access_token).digest(),
    ])
    assert(row)
    return row.id
  }
  const subject = subjects.get(alice.user.id)
  const sibling = await issueUser(subject)
  const single = { id: await sessionId(alice) }
  await command(admin, 'revoke', support, single).expect(403)
  const singleResult = await command(admin, 'revoke', owner, single).expect(200)
  assert.equal(singleResult.body.data.revoked, 1)
  assert.equal(singleResult.body.data.native, true)
  await inactive(alice)
  await configuration(alice, '1.10.0', 401)
  assert.equal((await configuration(bob)).features['v3.reviewed'], true)
  await user('/auth/me', { token: sibling.access_token })
  await command(admin, 'revoke', owner, single).expect(409)

  const lock = business.createQueryRunner()
  await lock.connect()
  await lock.startTransaction()
  const allKey = randomUUID(),
    allTarget = { id: root['Root ID'] }
  let rotated, all
  try {
    await lock.query('SELECT id FROM users WHERE id=$1 FOR SHARE', [alice.user.id])
    all = command(admin, 'revoke-all', owner, allTarget, allKey)
      .expect(200)
      .then((res) => res.body.data)
    rotated = await refresh(sibling, 200)
  } finally {
    await lock.rollbackTransaction()
    await lock.release()
  }
  const allResult = await all
  assert.equal(allResult.revoked, 1)
  const deviceSessions = '/users/sessions?q=' + root['Root ID'] + '&pageSize=100'
  const beforeRotation = await byId(deviceSessions, await sessionId(sibling))
  const afterRotation = await byId(deviceSessions, await sessionId(rotated))
  assert.match(beforeRotation.设备标识, /^…[0-9a-f]{6}$/)
  assert.equal(afterRotation.设备标识, beforeRotation.设备标识)
  console.log(
    'PASS V3 sessions preserve the masked installation label across refresh and withhold raw device identifiers',
  )
  await inactive(rotated)
  await user('/auth/me', { token: bob.access_token })
  const renewed = await issueUser(subject)
  assert.deepEqual(
    (await command(admin, 'revoke-all', owner, allTarget, allKey).expect(200)).body.data,
    allResult,
  )
  await user('/auth/me', { token: renewed.access_token })
  await command(legacy, 'revoke-all', owner, allTarget, allKey).expect(409)
  const [nativeEvent] = await business.query(
    'SELECT event_type FROM user_identity_events WHERE request_id=$1',
    [allResult.v3_request_id],
  )
  assert.equal(nativeEvent.event_type, 'admin_sessions_revoked')

  const failureTarget = { id: await sessionId(renewed) },
    failureKey = randomUUID()
  await local.query(`CREATE FUNCTION fail_test_session_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='revoke' AND NEW.outcome='success' THEN RAISE EXCEPTION 'isolated audit failure'; END IF;
    RETURN NEW; END $$;
    CREATE TRIGGER fail_test_session_audit BEFORE INSERT ON admin_audit_events
    FOR EACH ROW EXECUTE FUNCTION fail_test_session_audit()`)
  try {
    await command(admin, 'revoke', owner, failureTarget, failureKey).expect(500)
    await inactive(renewed)
  } finally {
    await local.query(
      'DROP TRIGGER fail_test_session_audit ON admin_audit_events; DROP FUNCTION fail_test_session_audit()',
    )
  }
  const recovered = (await command(admin, 'revoke', owner, failureTarget, failureKey).expect(200)).body.data
  assert.equal(recovered.revoked, 1)
  const [remoteProof] = await business.query(
    'SELECT count(*)::int AS events FROM cdq_admin_session.revocations WHERE command_key=$1',
    [failureKey],
  )
  assert.equal(remoteProof.events, 1)
  const [reconciled] = await local.query(
    `SELECT after_diff FROM admin_audit_events
    WHERE resource_id=$1 AND action='revoke' AND outcome='success'`,
    [failureTarget.id],
  )
  assert.equal(reconciled.after_diff.v3_request_id, recovered.v3_request_id)
  console.log(
    'PASS live V3 single and all session revocation, concurrent native refresh, account isolation, replay and audit recovery',
  )

  step = 'read security events emitted by actual V3 account and session commands'
  const securitySubject = randomUUID()
  const securityUser = await issueUser(securitySubject)
  const [securityRoot] = await business.query('SELECT root_code FROM users WHERE id=$1', [
    securityUser.user.id,
  ])
  const nativeTestOrigin = 'https://v3-admin.rehearsal.invalid'
  await business.query(`INSERT INTO admin_ip_allowlist(network) VALUES('127.0.0.1/32') ON CONFLICT DO NOTHING;
    INSERT INTO admin_roles(role) VALUES('role_super_admin') ON CONFLICT DO NOTHING;
    INSERT INTO admin_permissions(permission) VALUES('security:view'),('security:disable'),('privacy:approve'),('users:view') ON CONFLICT DO NOTHING;
    INSERT INTO admin_role_permissions(role,permission) SELECT 'role_super_admin',permission FROM admin_permissions
    WHERE permission IN ('security:view','security:disable','privacy:approve','users:view') ON CONFLICT DO NOTHING;`)
  const nativeSessions = [],
    nativeReviewers = []
  for (let i = 0; i < 2; i++) {
    const [actor] = await business.query(
      `INSERT INTO admin_users(name,email) VALUES('隔离安全复核',$1) RETURNING id`,
      [randomUUID() + '@example.invalid'],
    )
    await business.query(`INSERT INTO admin_user_roles VALUES($1,'role_super_admin')`, [actor.id])
    const secret = randomBytes(32).toString('base64url')
    await business.query(
      `INSERT INTO admin_sessions(admin_id,token_hash,expires_at,mfa_at)
      VALUES($1,$2,now()+interval '1 hour',now())`,
      [actor.id, createHash('sha256').update(secret).digest('hex')],
    )
    nativeSessions.push('__Host-cdq-admin=' + secret)
    nativeReviewers.push('V3-' + actor.id.slice(-8))
  }
  const nativeReview = (route, index, input) =>
    request(mini.getHttpServer())
      .post('/api/v1/admin/users/disable-approvals/' + route)
      .set('Origin', nativeTestOrigin)
      .set('Cookie', nativeSessions[index])
      .set('Idempotency-Key', randomUUID())
      .send({ ...input, reason: 'isolated-security@example.invalid' })
  const securityPage = '/users/security'
  const eventForRoot = securityPage + '?q=' + securityRoot.root_code
  const accountReviews = '/users/disable-approvals'
  let executedDisable, rejectedDisable, pendingDisable
  await get(accountReviews).expect(503)
  process.env.ADMIN_ORIGIN = nativeTestOrigin
  try {
    const proposal = await nativeReview('request', 0, {
      root: securityRoot.root_code,
      action: 'disable',
    }).expect(200)
    assert.equal((await data(eventForRoot)).total, 0)
    const decision = { id: proposal.body.data.id, decision: 'approved' }
    executedDisable = decision.id
    await nativeReview('decision', 0, decision).expect(403)
    await nativeReview('decision', 1, decision).expect(200)
    await inactive(securityUser)
    const code = randomUUID()
    tickets.set(code, securitySubject)
    await user('/auth/wechat/login', {
      body: { code, installation_id: randomUUID(), consent },
      status: 403,
    })
    const restore = await nativeReview('request', 0, {
      root: securityRoot.root_code,
      action: 'restore',
    }).expect(200)
    await nativeReview('decision', 1, { id: restore.body.data.id, decision: 'approved' }).expect(200)
    await issueUser(securitySubject)
    rejectedDisable = (
      await nativeReview('request', 0, { root: securityRoot.root_code, action: 'disable' }).expect(200)
    ).body.data.id
    await nativeReview('decision', 1, { id: rejectedDisable, decision: 'rejected' }).expect(200)
    pendingDisable = (
      await nativeReview('request', 0, { root: securityRoot.root_code, action: 'disable' }).expect(200)
    ).body.data.id
  } finally {
    process.env.ADMIN_ORIGIN = origin
  }
  const securityRead = await data(eventForRoot + '&pageSize=1', support)
  assert.equal(securityRead.total, 3)
  assert.equal(securityRead.rows.length, 1)
  assert.equal(securityRead.rows[0].事件, 'account_restored')
  assert.equal(securityRead.rows[0].状态, 'recorded')
  assert.equal(securityRead.metrics['近 7 日账号禁用记录'], 1)
  assert.match(securityRead.metrics['今日登录异常告警:说明'], /拦截 1 次/)
  assert.equal(securityRead.metrics['多次登录失败触发锁定'], undefined)
  assert.equal(securityRead.metrics['异常设备拦截'], undefined)
  assert.equal(securityRead.disableHistory[0].rootId, securityRoot.root_code)
  assert.equal(securityRead.disableHistory[0].reviewNote, null)
  assert.equal(
    (await data(eventForRoot + '&pageSize=1&page=2', support)).rows[0].事件,
    'inactive_login_denied',
  )
  assert(
    (await data(securityPage + '?q=' + root['Root ID'])).rows.some(
      (event) => event.事件 === 'admin_sessions_revoked',
    ),
  )
  assert(!JSON.stringify(securityRead).includes('isolated-security@example.invalid'))
  assert(!JSON.stringify(securityRead).includes(securityUser.user.id))
  const unrelatedAuditor = await loginAdmin(admin, 'role_finance_auditor')
  await get(securityPage, unrelatedAuditor).expect(403)
  await command(admin, 'resolve', owner, { id: securityRead.rows[0].id }).expect(409)
  console.log(
    'PASS V3 security timeline reads real rejected login, dual-approved disable and restore, and full-session revocation without exposing review notes',
  )

  step = 'project native decision audit and review queue without broad source grants'
  const accountAudit = readFileSync('infra/postgres/v3-account-audit.sql', 'utf8')
  await business.query(accountAudit)
  await business.query(accountAudit)
  const [unproven] = await business.query(
    `INSERT INTO admin_approval_requests
    (requester_id,module,action,resource_id,reason,permission,approve_permission,idempotency_key,status)
    SELECT requester_id,module,action,resource_id,reason,permission,approve_permission,$2,'approved'
    FROM admin_approval_requests WHERE id=$1 RETURNING id`,
    [executedDisable, randomUUID()],
  )
  await assert.rejects(reader.query('SELECT reason FROM public.admin_approval_decisions LIMIT 0'), {
    code: '42501',
  })
  const [viewPrivileges] = await reader.query(`SELECT
    has_table_privilege('cdq_admin_account_audit.account_reviews','INSERT,UPDATE,DELETE') AS writable`)
  assert.equal(viewPrivileges.writable, false)
  await assert.rejects(
    reader.query('UPDATE cdq_admin_account_audit.account_reviews SET status=status WHERE false'),
    { code: '55000' },
  )
  const reviews = await data(accountReviews + '?q=' + securityRoot.root_code)
  assert.equal(reviews.total, 5)
  assert.deepEqual(reviews.metrics, { 全部审批单: 5, 待复核: 1, 已批准禁用: 1, 已恢复账户: 1 })
  const executedReview = reviews.rows.find((row) => row.id === executedDisable)
  assert.equal(executedReview.复核员, nativeReviewers[1])
  assert.equal(executedReview.申请人, nativeReviewers[0])
  assert.ok(executedReview.执行时间)
  assert.equal(reviews.rows.find((row) => row.id === rejectedDisable).执行时间, null)
  assert.equal(reviews.rows.find((row) => row.id === rejectedDisable).状态, 'rejected')
  assert.equal(reviews.rows.find((row) => row.id === pendingDisable).复核员, null)
  assert.equal(reviews.rows.find((row) => row.id === unproven.id).状态, 'awaiting_audit')
  assert(!JSON.stringify(reviews).includes('isolated-security@example.invalid'))
  const history = (await data(securityPage)).disableHistory[0]
  assert.equal(history.operator, nativeReviewers[1])
  assert.equal(history.reviewNote, '已独立复核执行')
  const restricted = await data(accountReviews, support)
  assert(restricted.rows.every((row) => row.申请人 === null && row.复核员 === null))
  assert.equal((await data(securityPage, support)).disableHistory[0].operator, '—')
  await get(accountReviews, unrelatedAuditor).expect(403)
  await command(admin, 'decide', otherAdmin, { id: pendingDisable, decision: 'approved' }).expect(404)
  assert.equal((await byId(accountReviews, pendingDisable)).状态, 'pending')
  console.log(
    'PASS V3 account review projection ties execution to real independent review, isolates protected fields, and leaves native pending requests intact',
  )

  step = 'recover native identity and profile evidence in the user audit feed'
  const auditPage = '/users/audit'
  const auditedUser = await data(auditPage + '?q=' + securityRoot.root_code)
  const auditFact = auditedUser.rows.find((row) => row.操作内容 === 'account_disabled')
  assert.equal(auditFact.关联审批单, executedDisable)
  assert.equal(auditFact.操作人, nativeReviewers[1])
  assert.deepEqual(auditFact.变更前, { 状态: 'active' })
  assert.deepEqual(auditFact.变更后, { 状态: 'disabled' })
  assert.equal(auditedUser.rows.find((row) => row.操作内容 === 'inactive_login_denied').状态, '已拦截')
  const actualProfileAudit = (await data('/users/' + alice.user.id + '?tab=9&pageSize=200')).rows.find(
    (row) => row.操作内容 === 'privacy.deletion.requested',
  )
  assert.equal(actualProfileAudit.用户, root['Root ID'])
  assert.equal(actualProfileAudit.模块, '隐私请求')
  assert.equal(actualProfileAudit.变更前, null)
  assert.equal(actualProfileAudit.变更后, null)
  await get(auditPage, support).expect(403)
  await get('/users/' + alice.user.id + '?tab=9', support).expect(403)
  assert(!JSON.stringify(auditedUser).includes('isolated-security@example.invalid'))
  assert(!JSON.stringify(auditedUser).includes(securityUser.user.id))
  await business.query('REVOKE SELECT (action) ON public.profile_audit_events FROM cdq_v3_admin_reader')
  try {
    const withoutProfileGrant = await data('/users/' + alice.user.id + '?tab=9&pageSize=200')
    assert(withoutProfileGrant.rows.some((row) => row.模块 === '身份'))
    assert(!withoutProfileGrant.rows.some((row) => row.操作内容 === 'privacy.deletion.requested'))
  } finally {
    await business.query('GRANT SELECT (action) ON public.profile_audit_events TO cdq_v3_admin_reader')
  }
  console.log(
    'PASS native V3 user audit joins verified account state changes and profile activity, with scoped grants and owner filtering',
  )

  step = 'merge native V3 work items with source-scoped Admin approvals'
  const taskQueue = '/dashboard/tasks'
  const nativeExport = await user('/privacy/requests', { token: bobToken, body: { kind: 'export' } })
  const localExport = (await command(admin, 'export', owner, { ids: [bob.user.id] }).expect(200)).body.data
  const bySource = await data(taskQueue + '?pageSize=100')
  assert.equal(bySource.metrics.工单与财务异常, undefined)
  assert(bySource.disabledFilters.工单与财务异常)
  for (const id of [privacy.id, bobDeletion.id, nativeExport.id, pendingDisable]) {
    assert.equal(bySource.rows.find((row) => row.id === id).来源, 'V3 原生')
    assert(!(await legacyRead(taskQueue)).body.data.rows.some((row) => row.id === id))
  }
  assert.equal(bySource.rows.find((row) => row.id === localExport.id).来源, 'Admin 审批')
  for (const direction of ['asc', 'desc']) {
    const order = 'sort=' + encodeURIComponent('时间') + '&dir=' + direction
    const whole = await data(taskQueue + '?' + order + '&pageSize=100')
    for (const page of [1, 2, 3]) {
      const slice = await data(taskQueue + '?' + order + '&page=' + page + '&pageSize=2')
      assert.equal(slice.total, whole.total)
      assert.deepEqual(slice.metrics, whole.metrics)
      assert.deepEqual(
        slice.rows.map((row) => row.id),
        whole.rows.slice((page - 1) * 2, page * 2).map((row) => row.id),
      )
    }
  }
  const nativeExports = await data(
    taskQueue +
      '?q=' +
      encodeURIComponent('V3 原生') +
      '&status=' +
      encodeURIComponent('数据导出申请') +
      '&pageSize=1',
  )
  assert.equal(nativeExports.total, 1)
  assert.equal(nativeExports.rows[0].id, nativeExport.id)
  const supportTasks = await data(taskQueue + '?pageSize=100', support)
  assert(supportTasks.rows.some((row) => row.id === pendingDisable))
  assert(
    !supportTasks.rows.some((row) =>
      [privacy.id, bobDeletion.id, nativeExport.id, localExport.id].includes(row.id),
    ),
  )
  console.log(
    'PASS V3 dashboard tasks merge native privacy and security with local approvals, preserving counts, filters, order and page RBAC',
  )

  step = 'match V3 open reconciliation differences and drill-down scope to the native groups'
  const discrepancySession = await issueUser(subject)
  const discrepancyToken = discrepancySession.access_token
  const monthView = (month) => user(base + '?month=' + month + '&currency=CNY', { token: discrepancyToken })
  const reportDifference = (group, month, actual) =>
    user(base + '/differences', {
      token: discrepancyToken,
      body: {
        payer_id: group.payer_id,
        currency: group.currency,
        version: group.version,
        month,
        actual,
        reason: 'tax',
      },
    })
  const febGroup = (await monthView('2024-02')).groups.find((group) => group.payer_id === live.payer_id)
  assert(febGroup)
  const latestDifference = await reportDifference(febGroup, '2024-02', '112.00')
  const isolatedJune = await user('/schedules', {
    token: discrepancyToken,
    body: { ...scheduleBody('CNY', '0.00', '2024-06-03'), title: '隔离差异分组' },
  })
  const [juneGroup] = (await monthView('2024-06')).groups
  assert.equal(juneGroup.outstanding, '0.00')
  const juneDifference = await reportDifference(juneGroup, '2024-06', '1.00')
  assert.equal((await monthView('2024-06')).groups[0].status, 'diff')
  const nativeGroups = (await monthView('2024-02')).groups
  const activeNativeGroup = nativeGroups.find((group) => group.payer_id === live.payer_id)
  assert.equal(activeNativeGroup.status, 'diff')
  const financePage = '/finance/reconciliation'
  await get('/finance/settlements?differenceId=' + latestDifference.id).expect(503)
  const financeProjection = readFileSync('infra/postgres/v3-reconciliation-differences.sql', 'utf8')
  await business.query(financeProjection)
  await business.query(financeProjection)
  const financeQueue = await data(
    taskQueue + '?status=' + encodeURIComponent('工单与财务异常'),
    unrelatedAuditor,
  )
  assert.equal(financeQueue.total, 2)
  assert.equal(financeQueue.metrics.工单与财务异常, 2)
  assert.deepEqual(
    new Set(financeQueue.rows.map((row) => row.id)),
    new Set([latestDifference.id, juneDifference.id]),
  )
  assert.equal((await data(taskQueue + '?q=' + latestDifference.id, support)).total, 0)
  await get(financePage, support).expect(403)
  await get('/finance/settlements?differenceId=' + latestDifference.id, support).expect(403)
  await get('/finance/transactions?differenceId=' + latestDifference.id).expect(400)
  await consoleApi(legacy)
    .get(consolePath + '/finance/settlements?differenceId=' + latestDifference.id)
    .set('Cookie', owner)
    .expect(400)
  assert.deepEqual(await byId(financePage, statement.id), snap)
  const discrepancy = await byId(financePage + '?status=discrepancy', latestDifference.id, unrelatedAuditor)
  assert.equal(discrepancy.申报金额, '112.00')
  assert.equal(discrepancy.差异金额, activeNativeGroup.difference.delta)
  assert.equal(discrepancy.已收金额, activeNativeGroup.received)
  const groupUrl = '/finance/settlements?differenceId=' + latestDifference.id
  const settledGroup = await data(groupUrl, unrelatedAuditor)
  assert.deepEqual(
    new Set(settledGroup.rows.map((row) => row.id)),
    new Set(activeNativeGroup.items.map((item) => item.schedule_id)),
  )
  assert(!settledGroup.rows.some((row) => row.id === isolatedJune.id || row.id === usd.id))
  await get('/finance/settlements?differenceId=' + earlierDifference.id).expect(409)
  await user('/schedules/' + isolatedJune.id + '/cancel', { token: discrepancyToken, body: {} })
  assert.equal((await monthView('2024-06')).groups.length, 0)
  assert.equal((await data(taskQueue + '?q=' + juneDifference.id)).total, 0)
  assert.equal((await data(financePage + '?q=' + juneDifference.id)).total, 0)
  await get('/finance/settlements?differenceId=' + juneDifference.id).expect(409)
  const historicalDifferences = await business.query(
    'SELECT id FROM public.reconciliation_differences WHERE id=ANY($1::uuid[])',
    [[earlierDifference.id, latestDifference.id, juneDifference.id]],
  )
  assert.equal(historicalDifferences.length, 3)
  await command(legacy, 'finance.difference.resolve', owner, { id: latestDifference.id }).expect(409)
  await command(admin, 'finance.difference.resolve', owner, { id: latestDifference.id }).expect(409)
  const capabilitiesBeforeResolution = (
    await consoleApi(admin)
      .get(consolePath + '/capabilities')
      .set('Cookie', owner)
      .expect(200)
  ).body.data
  assert(!capabilitiesBeforeResolution.includes('finance.difference.resolve'))
  let browserResolvableDifference = null
  let resolvedApiDifference = null
  if (hasNativeResolution) {
    step = 'resolve a native V3 reconciliation difference with dual review and unblock monthly settlement'
    const resolutionSql = readFileSync('infra/postgres/v3-difference-resolution.sql', 'utf8')
    await business.query(resolutionSql)
    await business.query(resolutionSql)
    await business.query(readFileSync('infra/postgres/v3-monthly-bridge.sql', 'utf8'))
    previousAdmin = admin
    admin = await adminModule.createApp(runtime, undefined, reader, writer, financeWriter)
    await admin.listen(browserCheck ? 4417 : 0, '127.0.0.1')
    const capabilitiesWithResolution = (
      await consoleApi(admin)
        .get(consolePath + '/capabilities')
        .set('Cookie', owner)
        .expect(200)
    ).body.data
    assert(capabilitiesWithResolution.includes('finance.difference.resolve'))
    const marchSchedule = await user('/schedules', {
      token: discrepancyToken,
      body: { ...scheduleBody('CNY', '80.00', '2024-07-08'), title: '待销项差异档期' },
    })
    const [marchGroupBefore] = (await monthView('2024-07')).groups
    assert.equal(marchGroupBefore.outstanding, '80.00')
    const marchDifference = await reportDifference(marchGroupBefore, '2024-07', '80.00')
    await command(admin, 'finance.difference.resolve', support, { id: marchDifference.id }).expect(403)
    await command(admin, 'finance.difference.resolve', owner, { id: marchDifference.id }).expect(409)
    await user('/schedules/' + marchSchedule.id + '/payments', {
      token: discrepancyToken,
      body: {
        stage: 'final',
        amount: '80.00',
        currency: 'CNY',
        paid_on: '2024-07-10',
        method: 'bank',
        notes: '差异核验全额入账',
      },
    })
    const rejectedResolution = (
      await command(admin, 'finance.difference.resolve', owner, { id: marchDifference.id }).expect(200)
    ).body.data.id
    await command(admin, 'decide', owner, { id: rejectedResolution, decision: 'approved' }).expect(403)
    await command(admin, 'decide', otherAdmin, { id: rejectedResolution, decision: 'rejected' }).expect(200)
    assert.equal((await monthView('2024-07')).groups[0].status, 'diff')
    assert.equal((await data(financePage + '?q=' + marchDifference.id)).total, 1)
    const approvedResolution = (
      await command(admin, 'finance.difference.resolve', owner, { id: marchDifference.id }).expect(200)
    ).body.data.id
    await command(admin, 'decide', otherAdmin, { id: approvedResolution, decision: 'approved' }).expect(200)
    resolvedApiDifference = marchDifference
    assert.equal((await data(financePage + '?q=' + marchDifference.id)).total, 0)
    assert.equal((await data(taskQueue + '?q=' + marchDifference.id)).total, 0)
    const [marchGroupAfter] = (await monthView('2024-07')).groups
    assert.equal(marchGroupAfter.status, 'settled')
    assert.equal(marchGroupAfter.difference, null)
    await command(admin, 'finance.difference.resolve', owner, { id: marchDifference.id }).expect(409)
    await assert.rejects(
      business.query('DELETE FROM public.reconciliation_difference_resolutions WHERE difference_id=$1', [
        marchDifference.id,
      ]),
    )
    const marchMonthlyApproval = (
      await command(admin, 'finance.snapshot', owner, {
        ids: [marchSchedule.id],
        payerId: marchGroupAfter.payer_id,
        month: '2024-07',
      }).expect(200)
    ).body.data.id
    await command(admin, 'decide', otherAdmin, { id: marchMonthlyApproval, decision: 'approved' }).expect(200)
    const aprilSchedule = await user('/schedules', {
      token: discrepancyToken,
      body: { ...scheduleBody('CNY', '60.00', '2024-08-08'), title: '浏览器核验销项档期' },
    })
    await user('/schedules/' + aprilSchedule.id + '/payments', {
      token: discrepancyToken,
      body: {
        stage: 'final',
        amount: '60.00',
        currency: 'CNY',
        paid_on: '2024-08-09',
        method: 'bank',
        notes: '浏览器销项入账',
      },
    })
    const [aprilGroup] = (await monthView('2024-08')).groups
    browserResolvableDifference = await reportDifference(aprilGroup, '2024-08', '60.00')
    console.log(
      'PASS native V3 reconciliation difference dual-review resolution clears queues, preserves history, and unblocks monthly settlement',
    )
  }
  await user('/auth/logout', { token: discrepancyToken, body: {} })
  console.log(
    'PASS native V3 discrepancy queue uses latest live group, exact scope, and retains superseded and cancelled-group history',
  )

  step = 'verify user registration attribution stays consistent across V3 directory, exports and growth'
  await business.query(
    `INSERT INTO user_channel_accounts(user_id,channel,channel_account_code,created_at)
    SELECT id,'ios',$2,created_at FROM users WHERE id=$1`,
    [securityUser.user.id, 'apple_' + randomBytes(4).toString('hex').toUpperCase()],
  )
  const [unattributed] = await business.query(
    'INSERT INTO users(root_code) VALUES($1) RETURNING id,root_code',
    [randomBytes(4).toString('hex').toUpperCase()],
  )
  await business.query(
    `INSERT INTO user_channel_accounts(user_id,channel,channel_account_code,created_at)
    SELECT id,'android',$2,created_at+interval '1 second' FROM users WHERE id=$1`,
    [unattributed.id, 'android_' + randomBytes(4).toString('hex').toUpperCase()],
  )
  for (const target of [securityRoot.root_code, unattributed.root_code]) {
    const scoped = await data('/users?q=' + target)
    assert.equal(scoped.total, 1)
    assert.equal(scoped.rows[0].首次注册渠道, null)
    assert.equal((await data('/users/' + target)).rows[0].首次注册渠道, null)
    for (const channel of ['wechat_miniprogram', 'web', 'ios', 'android'])
      assert.equal((await data('/users?q=' + target + '&channel=' + channel)).total, 0)
  }
  const growthAfterBindings = await data('/analytics/growth?period=7d')
  assert.equal(
    growthAfterBindings.growth.trend.reduce((sum, day) => sum + day.unknown, 0),
    2,
  )
  assert.equal(
    growthAfterBindings.growth.trend.reduce((sum, day) => sum + day.web + day.mobile, 0),
    0,
  )
  console.log(
    'PASS V3 directory and export use the same first-registration rule as growth, excluding later and ambiguous bindings',
  )

  let cooldownFixture
  if (privacyCandidate) {
    step = 'correlate native V3 privacy approval and cooling with the independent Admin reader'
    assert.equal(migrations.at(-1).name, '020-privacy-review.up.sql')
    const privacySubject = await issueUser(randomUUID())
    const subjectId = privacySubject.user.id
    const [privacyRoot] = await business.query('SELECT root_code FROM users WHERE id=$1', [subjectId])
    await business.query(
      `INSERT INTO public.privacy_requests(user_id,kind,status,created_at,updated_at)
      VALUES($1,'export','completed',now()-interval '1 day',now()-interval '1 hour')`,
      [subjectId],
    )
    const deletion = await user('/privacy/requests', {
      token: privacySubject.access_token,
      body: { kind: 'deletion' },
    })
    await business.query(`INSERT INTO public.admin_permissions(permission) VALUES('privacy:view') ON CONFLICT DO NOTHING;
      INSERT INTO public.admin_role_permissions(role,permission) VALUES('role_super_admin','privacy:view') ON CONFLICT DO NOTHING;`)
    await assert.rejects(reader.query('SELECT evidence_ref FROM public.deletion_evidence LIMIT 0'), {
      code: '42501',
    })
    const [unprovenUser] = await business.query(
      `INSERT INTO public.users(root_code,status) VALUES($1,'deleting') RETURNING id`,
      [randomBytes(4).toString('hex').toUpperCase()],
    )
    const [unprovenDeletion] = await business.query(
      `INSERT INTO public.privacy_requests(user_id,kind,status,cooling_until)
      VALUES($1,'deletion','approved',now()+interval '15 days') RETURNING id`,
      [unprovenUser.id],
    )
    const nativePrivacyReview = (index, action, approval_id) =>
      request(mini.getHttpServer())
        .post('/api/v1/admin/users/deletion-approvals/review')
        .set('Origin', nativeTestOrigin)
        .set('Cookie', nativeSessions[index])
        .set('Idempotency-Key', randomUUID())
        .send({ id: deletion.id, action, approval_id, reason: '隔离注销复核测试' })
    process.env.ADMIN_ORIGIN = nativeTestOrigin
    try {
      await nativePrivacyReview(0, 'start', null).expect(200)
      const [review] = await business.query(
        `SELECT id FROM public.admin_approval_requests
        WHERE module='privacy' AND action='deletion' AND resource_id=$1`,
        [deletion.id],
      )
      await nativePrivacyReview(0, 'approve', review.id).expect(403)
      await nativePrivacyReview(1, 'approve', review.id).expect(409)
      const install = readFileSync('infra/postgres/v3-privacy-evidence.sql', 'utf8')
      await business.query(install)
      await business.query(install)
      const inProgress = await byId(deletionPath, deletion.id)
      assert.equal(inProgress.注销预检.用户确认记录, '未见有效确认记录')
      assert.equal(inProgress.注销预检.冷静期截止, null)
      await business.query(
        `INSERT INTO public.deletion_evidence(request_id,kind,evidence_ref,verified_at,valid_until)
        SELECT $1,kind,'fixture-private-evidence-'||kind,clock_timestamp(),now()+interval '1 hour'
        FROM (VALUES('confirmation'),('contract_clearance')) e(kind)`,
        [deletion.id],
      )
      const approved = await nativePrivacyReview(1, 'approve', review.id).expect(200)
      await inactive(privacySubject)
      cooldownFixture = {
        id: deletion.id,
        root: privacyRoot.root_code,
        until: approved.body.data.cooling_until,
      }
    } finally {
      process.env.ADMIN_ORIGIN = origin
    }
    const cooling = await data(deletionPath + '?status=cooldown')
    assert.equal(cooling.total, 1)
    assert.equal(cooling.rows[0].id, cooldownFixture.id)
    assert.equal(cooling.rows[0].注销预检.冷静期截止, cooldownFixture.until)
    assert.equal(cooling.rows[0].注销预检.合同核查, '已留存合同核查凭据')
    assert.equal(cooling.rows[0].注销预检.用户确认记录, '已留存确认记录')
    assert(!JSON.stringify(cooling).includes('fixture-private-evidence'))
    const unproven = await byId(deletionPath, unprovenDeletion.id)
    assert.equal(unproven.状态, 'approved')
    assert.equal(unproven.注销预检.冷静期截止, null)
    await command(admin, 'delete', owner, { id: cooldownFixture.id }).expect(409)
    assert.equal((await data(taskQueue + '?q=' + cooldownFixture.id)).total, 0)
    console.log(
      'PASS V3 020 candidate projects durable cooling and evidence status from the native workflow; QA evidence is isolated and raw references remain private',
    )
  }

  if (browserCheck) {
    step = 'render V3 business and finance in the real Admin Web'
    web = spawn(
      process.execPath,
      ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3117'],
      {
        cwd: 'apps/admin',
        stdio: 'inherit',
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          NODE_ENV: 'production',
          NEXT_TELEMETRY_DISABLED: '1',
          CDQ_ISOLATED_E2E: '1',
          ADMIN_API_URL: 'http://127.0.0.1:4417',
        },
      },
    )
    for (let i = 0; i < 100; i++) {
      if (web.exitCode !== null) throw Error('Isolated Web failed to start')
      if (
        await fetch(origin + '/login')
          .then((res) => res.ok)
          .catch(() => false)
      )
        break
      if (i === 99) throw Error('Isolated Web is not ready')
      await setTimeout(200)
    }
    browser = await chromium.launch()
    async function webAdmin(role, finance = false) {
      const page = await browser.newPage({ locale: 'zh-CN', acceptDownloads: true })
      const credentials = await adminCredentials(role)
      if (finance) await bindFinance(credentials.id)
      await page.goto(origin + '/login')
      await page.getByLabel('企业邮箱').fill(credentials.email)
      await page.getByLabel('密码', { exact: true }).fill(credentials.password)
      await page.getByRole('button', { name: '登录', exact: true }).click()
      if (role !== 'role_super_admin') {
        await page.waitForURL(/\/login\/mfa/)
        await page.getByLabel('动态口令').fill(security.totp(credentials.seed))
        await page.getByRole('button', { name: '验证并继续' }).click()
      }
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-DASH-001')
      return page
    }
    const page = await webAdmin('role_super_admin', true)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const dir = '.local/v3-browser'
    mkdirSync(dir, { recursive: true })
    step = 'render native V3 dashboard counters and trend control'
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + '/dashboard')
      const trend = page
        .locator('article')
        .filter({ has: page.getByRole('heading', { name: '核心业务与活跃趋势' }) })
      await expect(trend.getByText('暂无趋势数据')).toHaveCount(0)
      const activity = trend.getByRole('group', { name: '趋势指标' }).getByRole('button', { name: /活跃/ })
      await activity.click()
      await expect(activity).toHaveAttribute('aria-pressed', 'true')
      await expect(trend.locator('[title]').filter({ hasText: /\d/ })).toHaveCount(7)
      await expect(page.getByText('待处理工单', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('V3 工单来源待接入', { exact: true })).toHaveCount(0)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.screenshot({ path: dir + '/dashboard-native-overview-' + width + '.png' })
    }
    console.log(
      'PASS Admin Web renders native dashboard metrics and switchable seven-day trends at both viewport widths',
    )
    step = 'render V3 analytics pages at both viewport widths'
    for (const [route, pageId, metricLabel] of [
      ['/analytics/retention', 'ADMIN-DATA-002', '近 30 日 MAU'],
      ['/analytics/multi-platform', 'ADMIN-DATA-003', '近 30 日去重活跃用户（MAU）'],
      ['/analytics/schedules', 'ADMIN-DATA-004', '近 30 日新建档期总数'],
      ['/analytics/finance', 'ADMIN-DATA-005', '商务合作报价总额（未含核减）'],
      ['/analytics/features', 'ADMIN-DATA-006', '档期日历'],
    ]) {
      for (const width of [1280, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto(origin + route)
        await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', pageId)
        await expect(page.getByText(metricLabel, { exact: true }).first()).toBeVisible()
        await expect(page.locator('tbody tr').first()).toBeVisible()
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      }
      await page.screenshot({ path: dir + '/' + pageId.toLowerCase() + '-1440.png' })
    }
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + '/business/career-assets')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-BIZ-006')
      await expect(page.getByText('职业角色档案', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('密文字段已隔离', { exact: true }).first()).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.goto(origin + '/dashboard/health')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-DASH-003')
      await expect(page.getByText('PostgreSQL（Admin + V3 业务库）', { exact: true })).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.goto(origin + '/operations/agreements')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-OPS-005')
      await expect(page.getByText('用户服务协议', { exact: true }).first()).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.goto(origin + '/operations/notifications')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-OPS-003')
      await expect(page.getByText('档期提醒', { exact: true }).first()).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.goto(origin + '/agent-hub')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-AG-001')
      await expect(page.getByText('目标 AI 平台', { exact: true }).first()).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.goto(origin + '/agent-hub/connections')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-AG-008')
      await expect(page.getByText(root['Root ID'], { exact: true }).first()).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.goto(origin + '/agent-hub/audit-logs')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-AG-009')
      await expect(page.getByText('v3.schedule.list', { exact: true }).first()).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.goto(origin + '/agent-hub/analytics')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-AG-010')
      await expect(page.getByText('v3.schedule.list', { exact: true }).first()).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.goto(origin + '/operations/tickets')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-OPS-006')
      await expect(page.getByText(root['Root ID'], { exact: true }).first()).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.goto(origin + '/system/monitoring')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-SYS-007')
      await expect(page.getByText('V3 用户业务库', { exact: true })).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    }
    console.log(
      'PASS Admin Web renders V3 analytics, career assets, health, agreements and monitoring at both viewport widths',
    )
    step = 'render V3 merge approvals queue in the real Admin Web'
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + '/users/merge-approvals')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-USER-008')
      await expect(page.getByText(root['Root ID'], { exact: true }).first()).toBeVisible()
      await expect(page.getByText('仅只读查看 V3 合并申请', { exact: true }).first()).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    }
    await page.screenshot({ path: dir + '/admin-user-008-1440.png' })
    console.log('PASS Admin Web renders V3 merge approvals queue with live source counts at both viewport widths')
    step = 'render V3 audience-scoped rollout in the real Admin Web'
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(origin + '/apps/feature-flags?app=mini_program&env=DEV')
    await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-APP-005')
    const v3FlagCard = page
      .getByRole('region', { name: '灰度规则' })
      .getByText('v3.reviewed', { exact: true })
    await expect(v3FlagCard).toBeVisible()
    await expect(page.getByText('0%', { exact: true }).first()).toBeVisible()
    await page.getByLabel('环境筛选').selectOption('STAGING')
    await expect(page.getByText('100%', { exact: true }).first()).toBeVisible()
    await page.getByLabel('环境筛选').selectOption('DEV')
    await expect(page.getByText('0%', { exact: true }).first()).toBeVisible()
    assert.equal((await configuration(bob)).features['v3.reviewed'], true)
    await page.screenshot({ path: dir + '/v3-release-rollout-1440.png' })
    console.log('PASS Admin Web V3 rollout changes environment without changing the V3 gateway binding')

    step = 'render V3 security timeline in the real Admin Web'
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + eventForRoot)
      const timeline = page.locator('[data-ready="ADMIN-USER-005"]')
      await expect(timeline).toBeVisible()
      await expect(page.getByRole('heading', { name: '近期账号禁用记录' })).toBeVisible()
      await expect(page.getByText(/今日停用账号登录拦截 1 次/)).toBeVisible()
      await expect(timeline.getByText(/已记录/)).toHaveCount(3)
      await expect(timeline.getByText(/待处理/)).toHaveCount(0)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.screenshot({ path: dir + '/security-' + width + '.png' })
      await page.getByRole('button', { name: /停用账号登录拦截.*查看/ }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.getByRole('dialog').getByRole('button', { name: '处理安全事件' })).toHaveCount(0)
      if (width === 1440) await page.screenshot({ path: dir + '/security-detail-1440.png' })
      await page.keyboard.press('Escape')
    }
    console.log('PASS Admin Web V3 security timeline and read-only event detail at both viewport widths')

    step = 'render the V3 account review queue with execution evidence'
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + accountReviews + '?q=' + securityRoot.root_code)
      await page.getByRole('button', { name: /已批准禁用/ }).click()
      const table = page.locator('[data-ready="ADMIN-USER-009"] tbody')
      await expect(table.getByRole('row')).toHaveCount(1)
      await expect(table.getByText(nativeReviewers[1], { exact: true })).toBeVisible()
      await expect(table.getByText('已批准', { exact: true })).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.screenshot({ path: dir + '/account-approvals-' + width + '.png' })
    }
    console.log(
      'PASS Admin Web V3 account review filters and verified reviewer reference at both viewport widths',
    )

    step = 'render the real Admin user audit with native state evidence'
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + auditPage + '?q=' + securityRoot.root_code)
      const event = page
        .locator('[data-ready="ADMIN-USER-011"] tbody tr')
        .filter({ hasText: 'account_disabled' })
      await expect(event.getByText(nativeReviewers[1], { exact: true })).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await event.getByRole('button', { name: '查看', exact: true }).click()
      const auditDrawer = page.getByRole('dialog')
      await expect(auditDrawer.getByText(executedDisable, { exact: true })).toBeVisible()
      await expect(auditDrawer.getByText(/"状态": "active"/)).toBeVisible()
      await expect(auditDrawer.getByText(/"状态": "disabled"/)).toBeVisible()
      await page.screenshot({ path: dir + '/user-audit-evidence-' + width + '.png' })
    }
    console.log('PASS Admin Web V3 audit drawer shows linked approval and verified before-after states')

    step = 'open a native V3 deletion task from the real Admin dashboard'
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + taskQueue + '?q=' + privacy.id)
      await expect(page.getByText(/默认按提交时间排序/)).toBeVisible()
      const nativeTask = page.locator('[data-ready="ADMIN-DASH-002"] tbody tr')
      await expect(nativeTask).toHaveCount(1)
      await expect(nativeTask.getByText('V3 原生', { exact: true })).toBeVisible()
      await nativeTask.getByRole('button', { name: '查看', exact: true }).click()
      const sourceLink = page.getByRole('dialog').getByRole('link', { name: '查看来源记录' })
      await expect(sourceLink).toHaveAttribute('href', deletionPath + '?q=' + privacy.id)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.screenshot({ path: dir + '/dashboard-native-task-' + width + '.png' })
      await sourceLink.click()
      await expect(page.locator('[data-ready="ADMIN-USER-007"] tbody tr')).toHaveCount(1)
    }
    console.log(
      'PASS Admin Web V3 dashboard opens the authorized native deletion queue from the source-marked task',
    )

    step = 'follow a native financial discrepancy to its exact settlement group'
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + taskQueue + '?q=' + latestDifference.id)
      const differenceTask = page
        .locator('[data-ready="ADMIN-DASH-002"] tbody tr')
        .filter({ hasText: '对账差异' })
      await differenceTask.getByRole('button', { name: '查看', exact: true }).click()
      await page.getByRole('dialog').getByRole('link', { name: '查看来源记录' }).click()
      await expect(page).toHaveURL(/\/finance\/reconciliation\?q=/)
      const differenceRow = page.locator('[data-ready="ADMIN-FIN-005"] tbody tr')
      await expect(differenceRow.getByText('待核对', { exact: true })).toBeVisible()
      await differenceRow.getByRole('button', { name: '查看', exact: true }).click()
      await expect(page.getByRole('dialog').getByText('V3 原生差异', { exact: true })).toBeVisible()
      await page.screenshot({ path: dir + '/finance-native-difference-' + width + '.png' })
      await page.getByRole('dialog').getByRole('link', { name: '查看对应结算组' }).click()
      await expect(page).toHaveURL(new RegExp('/finance/settlements\\?differenceId=' + latestDifference.id))
      await expect(page.getByText('当前对账差异的结算组', { exact: true })).toBeVisible()
      await expect(page.locator('[data-ready="ADMIN-FIN-004"] tbody tr')).toHaveCount(
        activeNativeGroup.items.length,
      )
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    }
    console.log('PASS Admin Web V3 finance difference links open exactly the native settlement group')

    step = 'filter V3 users by first registration channel in the real Admin Web'
    await page.goto(origin + '/users?channel=web')
    await expect(
      page.locator('[data-ready="ADMIN-USER-001"]').getByText('暂无数据', { exact: true }),
    ).toBeVisible()
    await page.getByRole('combobox', { name: '首次注册端' }).selectOption('wechat_miniprogram')
    await expect(page).toHaveURL(/channel=wechat_miniprogram/)
    const attributed = page.locator('tbody tr').filter({ hasText: '隔离甲' })
    await expect(attributed.getByRole('cell', { name: '微信小程序', exact: true })).toHaveCount(2)
    const scopedCount = (await data('/users?channel=wechat_miniprogram')).total
    await expect(page.getByRole('button', { name: /用户总数/ })).toContainText(String(scopedCount))
    await page.screenshot({ path: dir + '/users-first-registration-1440.png' })
    await attributed.getByRole('link', { name: '详情', exact: true }).click()
    const channelDetail = page.getByText('首次注册渠道', { exact: true }).locator('..')
    await expect(channelDetail.getByText('微信小程序', { exact: true })).toBeVisible()
    await page.screenshot({ path: dir + '/user-first-registration-detail-1440.png' })
    console.log(
      'PASS Admin Web filters V3 users by first registration channel and shows matching profile details',
    )

    step = 'render V3 schedules and finance in the real Admin Web'
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + '/business/schedules')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-BIZ-001')
      await expect(page.getByText('隔离档期 CNY', { exact: true })).toBeVisible()
      await expect(page.getByText('隔离档期 USD', { exact: true })).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.screenshot({ path: dir + '/schedules-' + width + '.png' })
      await page.goto(origin + '/finance/settlements')
      await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-FIN-004')
      await expect(
        page.locator('tbody tr').filter({ hasText: 'CNY' }).getByText('¥123.45', { exact: true }).first(),
      ).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.screenshot({ path: dir + '/settlements-' + width + '.png' })
    }
    assert.deepEqual(errors, [])
    console.log('PASS Admin Web renders V3 schedules and live balances in 1280x900 and 1440x900')

    step = 'request, approve and download through the real Admin Web'
    async function submit(page, action, note) {
      const dialog = page.getByRole('dialog')
      await dialog.locator('[name="reason"]').fill(note)
      if (action === 'decide') await dialog.locator('[name="decision"]').selectOption('approved')
      await dialog.getByRole('button', { name: '下一步', exact: true }).click()
      const [response] = await Promise.all([
        page.waitForResponse((res) => new URL(res.url()).pathname === consolePath + '/actions/' + action),
        dialog.getByRole('button', { name: /^确认/ }).click(),
      ])
      assert.equal(response.status(), 200)
      await expect(dialog).toHaveCount(0)
      return (await response.json()).data
    }
    step = 'review a V3 financial adjustment in the real Admin Web'
    await page.goto(origin + '/finance/settlements')
    const settlement = page.locator('[data-ready] tbody tr').filter({ hasText: usd.id })
    await settlement.getByRole('button', { name: '查看', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '申请差额调整', exact: true }).click()
    const adjustment = page.getByRole('dialog')
    await adjustment.locator('[name="amount"]').fill('2.25')
    await adjustment.locator('[name="direction"]').selectOption('deduction')
    await adjustment.locator('[name="v3Reason"]').selectOption('tax')
    const financeNote = '浏览器验收 V3 税费扣减'
    const financialJob = await submit(page, 'adjust', financeNote)
    assert.equal(financialJob.status, 'pending')
    const financeReview = await webAdmin('role_finance_auditor', true)
    await financeReview.setViewportSize({ width: 1440, height: 900 })
    await financeReview.goto(origin + '/dashboard/tasks')
    await financeReview
      .getByText(financeNote, { exact: true })
      .locator('..')
      .getByRole('button', { name: '复核', exact: true })
      .click()
    await expect(financeReview.getByRole('dialog').getByText(/调整后待收/)).toBeVisible()
    await financeReview.screenshot({ path: dir + '/finance-review-1440.png' })
    assert.equal((await submit(financeReview, 'decide', '独立财务复核')).status, 'approved')
    await financeReview.close()
    await page.reload()
    await expect(settlement.getByText('USD 50.00', { exact: true })).toBeVisible()
    const financeSession = await issueUser(subject)
    assert.equal(
      (await user('/schedules/' + usd.id + '/settlement', { token: financeSession.access_token }))
        .outstanding,
      '50.00',
    )
    await page.screenshot({ path: dir + '/finance-adjusted-1440.png' })
    console.log(
      'PASS Admin Web V3 financial adjustment with independent review and native settlement readback',
    )

    step = 'confirm a complete V3 monthly group in the real Admin Web'
    await page.goto(origin + '/finance/settlements')
    for (const scheduleId of [usd.id, secondUsd.id])
      await page
        .locator('[data-ready] tbody tr')
        .filter({ hasText: scheduleId })
        .getByRole('checkbox')
        .check()
    await page.getByRole('button', { name: '生成月度对账快照', exact: true }).click()
    const monthlyForm = page.getByRole('dialog')
    await expect(monthlyForm.locator('[name="payerId"]')).toHaveValue(client.id)
    await expect(monthlyForm.locator('[name="month"]')).toHaveValue('2024-02')
    const monthlyNote = '浏览器复核 V3 月结'
    const monthlyRequest = await submit(page, 'finance.snapshot', monthlyNote)
    assert.equal(monthlyRequest.status, 'pending')
    const monthlyReviewer = await webAdmin('role_finance_auditor', true)
    await monthlyReviewer.setViewportSize({ width: 1440, height: 900 })
    await monthlyReviewer.goto(origin + '/dashboard/tasks')
    await monthlyReviewer
      .getByText(monthlyNote, { exact: true })
      .locator('..')
      .getByRole('button', { name: '复核', exact: true })
      .click()
    await expect(monthlyReviewer.getByRole('dialog').getByText(/outstanding/)).toBeVisible()
    await monthlyReviewer.screenshot({ path: dir + '/monthly-review-1440.png' })
    assert.equal((await submit(monthlyReviewer, 'decide', '独立月结复核')).status, 'approved')
    await monthlyReviewer.close()
    const monthlyHistory = await user(base + '/history?month=2024-02&currency=USD', {
      token: financeSession.access_token,
    })
    assert.equal(monthlyHistory.items.length, 2)
    assert.equal(monthlyHistory.items[0].statement.outstanding, '70.00')
    await user('/auth/logout', { token: financeSession.access_token, body: {} })
    await page.goto(origin + '/finance/reconciliation?q=' + monthlyHistory.items[0].id)
    await expect(page.locator('[data-ready] tbody tr')).toHaveCount(1)
    await expect(page.locator('[data-ready] tbody tr').getByText('70.00', { exact: true })).toBeVisible()
    await page.screenshot({ path: dir + '/monthly-approved-1440.png' })
    console.log('PASS Admin Web monthly selection and independent review with native V3 history')
    if (browserResolvableDifference) {
      step = 'resolve a native V3 reconciliation difference through the real Admin Web'
      await page.goto(origin + '/finance/reconciliation?q=' + browserResolvableDifference.id)
      const resolvableRow = page.locator('[data-ready="ADMIN-FIN-005"] tbody tr')
      await expect(resolvableRow).toHaveCount(1)
      await resolvableRow.getByRole('button', { name: '查看', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: '申请核验销项', exact: true }).click()
      const resolveNote = '浏览器双人核验销项'
      const resolveRequest = await submit(page, 'finance.difference.resolve', resolveNote)
      assert.equal(resolveRequest.status, 'pending')
      const resolveReviewer = await webAdmin('role_finance_auditor', true)
      await resolveReviewer.setViewportSize({ width: 1440, height: 900 })
      await resolveReviewer.goto(origin + '/dashboard/tasks')
      await resolveReviewer
        .getByText(resolveNote, { exact: true })
        .locator('..')
        .getByRole('button', { name: '复核', exact: true })
        .click()
      assert.equal((await submit(resolveReviewer, 'decide', '独立差异销项复核')).status, 'approved')
      await resolveReviewer.close()
      await page.goto(origin + '/finance/reconciliation?q=' + browserResolvableDifference.id)
      await expect(
        page.locator('[data-ready="ADMIN-FIN-005"]').getByText('暂无数据', { exact: true }),
      ).toBeVisible()
      await page.screenshot({ path: dir + '/difference-resolved-1440.png' })
      console.log('PASS Admin Web resolves native V3 reconciliation difference with independent review')
    }

    step = 'request, approve and download through the real Admin Web'
    await page.goto(origin + '/users')
    const record = page.locator('[data-ready] tbody tr').filter({ hasText: '隔离甲' })
    await record.getByRole('checkbox').check()
    await page.getByRole('button', { name: '导出用户', exact: true }).click()
    const note = '浏览器验收的 V3 用户导出'
    const webRequest = await submit(page, 'export', note)
    assert.equal(webRequest.status, 'pending')
    const approval = await webAdmin('role_privacy_auditor')
    await approval.setViewportSize({ width: 1440, height: 900 })
    await approval.goto(origin + deletionPath)
    const coolingFilter = approval.getByRole('button', { name: /已批准.*冷静期/ })
    if (cooldownFixture) await expect(coolingFilter).toBeEnabled()
    else await expect(coolingFilter).toBeDisabled()
    await approval.getByRole('button', { name: /业务\/财务核查中/ }).click()
    const privacyRows = approval.locator('[data-ready] tbody tr')
    await expect(privacyRows).toHaveCount(1)
    await expect(privacyRows.getByText(/对账差额 1/)).toBeVisible()
    await expect(privacyRows.getByText(/待审调整 1/)).toBeVisible()
    await privacyRows.getByRole('button', { name: '查看', exact: true }).click()
    const intake = approval.getByRole('dialog')
    await expect(intake.getByText(/待提供独立核验与二次确认/)).toBeVisible()
    const preflight = intake.getByRole('region', { name: '注销预检' })
    await expect(
      preflight.getByText(cooldownFixture ? '未见有效合同核查凭据' : '当前数据源未接入合同台账'),
    ).toBeVisible()
    await expect(intake.getByRole('button', { name: '申请注销复核', exact: true })).toHaveCount(0)
    await approval.screenshot({ path: dir + '/deletion-preflight-1440.png' })
    await approval.goto(origin + deletionPath + '?q=' + clean['Root ID'])
    await expect(privacyRows).toHaveCount(1)
    await expect(privacyRows.getByText(/在途档期 0.*待核结算 0/)).toBeVisible()
    await privacyRows.getByRole('button', { name: '查看', exact: true }).click()
    await expect(intake.getByText(/待提供独立核验与二次确认/)).toBeVisible()
    await expect(intake.getByRole('button', { name: '申请注销复核', exact: true })).toHaveCount(0)
    console.log('PASS Admin Web V3 deletion preflight filters and missing-proof drawer')
    await approval.goto(origin + '/dashboard/tasks')
    await approval
      .getByText(note, { exact: true })
      .locator('..')
      .getByRole('button', { name: '复核', exact: true })
      .click()
    await expect(approval.getByRole('dialog').getByText(/V3 用户业务库/)).toBeVisible()
    await approval.screenshot({ path: dir + '/export-review-1440.png' })
    assert.equal((await submit(approval, 'decide', '独立浏览器复核')).status, 'approved')
    await approval.close()
    await page.goto(origin + '/users/exports?q=' + webRequest.id)
    const exportRow = page.locator('[data-ready] tbody tr')
    await expect(exportRow.getByText('ready', { exact: true })).toBeVisible()
    await exportRow.getByRole('button', { name: '查看', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '下载脱敏数据', exact: true }).click()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      submit(page, 'download', '浏览器领取一次性导出'),
    ])
    assert.equal(download.suggestedFilename(), '存档期-脱敏导出.json')
    assert.deepEqual(JSON.parse(readFileSync(await download.path(), 'utf8')), out)
    await expect(exportRow.getByText('downloaded', { exact: true })).toBeVisible()
    await page.screenshot({ path: dir + '/export-downloaded-1440.png' })
    assert.deepEqual(errors, [])
    console.log(
      'PASS Admin Web V3 export selection, distinct reviewer, actual masked JSON file and consumed grant',
    )
    step = 'revoke the selected V3 account through the real Admin Web'
    const webSession = await issueUser(subject)
    await page.goto(origin + '/users/sessions?q=' + root['Root ID'])
    await expect(page.getByText(/访问和刷新令牌立即失效/)).toBeVisible()
    const active = page.locator('[data-ready] tbody tr').filter({ hasText: '活跃中' })
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(active.getByText(/…[0-9a-f]{6}/)).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.screenshot({ path: dir + '/session-installation-' + width + '.png' })
    }
    await active.getByRole('checkbox').check()
    await page.getByRole('button', { name: '撤销选中用户全部会话' }).click()
    assert.equal((await submit(page, 'revoke-all', '浏览器验证 V3 全端退出')).revoked, 1)
    await expect(page.getByRole('status').filter({ hasText: '访问和刷新令牌已失效' })).toBeVisible()
    await inactive(webSession)
    await page.screenshot({ path: dir + '/session-revoked-1440.png' })
    console.log('PASS Admin Web V3 revocation with immediate rejection of both native credentials')
    if (cooldownFixture) {
      step = 'render the native V3 020 cooldown projection'
      for (const width of [1280, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto(origin + deletionPath + '?q=' + cooldownFixture.root)
        const filter = page.getByRole('button', { name: /已批准.*冷静期/ })
        await filter.click()
        const results = page.locator('[data-ready="ADMIN-USER-007"] tbody')
        await expect(results.getByRole('row')).toHaveCount(1)
        await expect(results.getByText('冷静期', { exact: true })).toBeVisible()
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        await results.getByRole('button', { name: '查看', exact: true }).click()
        const drawer = page.getByRole('dialog')
        await expect(drawer.getByText('已留存合同核查凭据')).toBeVisible()
        await expect(drawer.getByText('已留存确认记录')).toBeVisible()
        await expect(drawer.getByText('独立身份核验待提供')).toBeVisible()
        await expect(drawer.getByRole('button', { name: '申请注销复核', exact: true })).toHaveCount(0)
        await page.screenshot({ path: dir + '/deletion-cooling-' + width + '.png' })
      }
      console.log('PASS Admin Web V3 candidate displays verified cooling and evidence status')
    }
  }
  if (cooldownFixture) {
    step = 'disable the V3 privacy projection without removing the native cooling record'
    await business.query(readFileSync('infra/postgres/v3-privacy-evidence-disable.sql', 'utf8'))
    await get(deletionPath + '?status=cooldown').expect(422)
    assert.equal((await byId(deletionPath, cooldownFixture.id)).注销预检.冷静期截止, null)
    const [nativeCooling] = await business.query(
      'SELECT cooling_until FROM public.privacy_requests WHERE id=$1',
      [cooldownFixture.id],
    )
    assert.equal(nativeCooling.cooling_until.toISOString(), cooldownFixture.until)
    console.log(
      'PASS privacy projection rollback removes Admin visibility and retains the native cooling record',
    )
  }
  step = 'disable the V3 account audit projection without rewriting review history'
  await business.query(readFileSync('infra/postgres/v3-account-audit-disable.sql', 'utf8'))
  await get(accountReviews).expect(503)
  assert.equal((await data(securityPage)).disableHistory[0].operator, '—')
  assert.equal((await data(taskQueue + '?q=' + pendingDisable)).total, 0)
  assert.equal((await data(taskQueue + '?q=' + privacy.id)).total, 1)
  const [sourceApprovals] = await business.query(
    'SELECT count(*)::int n FROM cdq_admin_account_audit.account_reviews',
  )
  assert.equal(sourceApprovals.n, 5)
  console.log('PASS projection rollback removes reader access and retains verified native audit history')
  step = 'disable the native difference projection while preserving finance history'
  await business.query(readFileSync('infra/postgres/v3-reconciliation-differences-disable.sql', 'utf8'))
  assert.equal((await data(taskQueue + '?q=' + latestDifference.id)).total, 0)
  await get(groupUrl).expect(503)
  assert.deepEqual(await byId(financePage, statement.id), snap)
  assert.equal(
    (
      await business.query('SELECT id FROM public.reconciliation_differences WHERE id=$1', [
        latestDifference.id,
      ])
    ).length,
    1,
  )
  console.log('PASS difference projection rollback retains the historical native report and statement')
  step = 'disable the V3 command without rewriting session history'
  const signature = 'cdq_admin_session.revoke_sessions(uuid,uuid,uuid,text,text,text,uuid)'
  await business.query(readFileSync('infra/postgres/v3-session-bridge-disable.sql', 'utf8'))
  const [permission] = await writer.query("SELECT has_function_privilege($1,'EXECUTE') allowed", [signature])
  assert.equal(permission.allowed, false)
  await command(admin, 'revoke-all', owner, { id: bob.user.id }).expect(503)
  await user('/auth/me', { token: bob.access_token })
  assert.equal(
    (
      await business.query(
        'SELECT count(*)::int AS n FROM cdq_admin_session.revocations WHERE command_key=$1',
        [failureKey],
      )
    )[0].n,
    1,
  )
  console.log('PASS rollback revokes the database command privilege and retains its durable audit')
  const rollbackAudience = local.createQueryRunner()
  await rollbackAudience.connect()
  await rollbackAudience.startTransaction()
  try {
    await assert.rejects(
      rollbackAudience.query(readFileSync('database/10-release-audiences.down.sql', 'utf8')),
      /V3 rollout history must remain isolated/,
    )
  } finally {
    await rollbackAudience.rollbackTransaction()
    await rollbackAudience.release()
  }
  await local.query('REVOKE SELECT (minimum_version) ON platform_apps FROM cdq_v3_client_release')
  await configuration(bob, '1.10.0', 503)
  const unavailable = await protectedRead(bob, '1.10.0').expect(503)
  assert.equal(unavailable.body.error.code, 'RELEASE_CONFIG_UNAVAILABLE')
  console.log('PASS audience rollback protects history and the gateway fails closed on loss of read access')
  await business.query(readFileSync('infra/postgres/v3-finance-bridge-disable.sql', 'utf8'))
  await business.query(readFileSync('infra/postgres/v3-monthly-bridge-disable.sql', 'utf8'))
  if (hasNativeResolution) {
    await business.query(readFileSync('infra/postgres/v3-difference-resolution-disable.sql', 'utf8'))
    await assert.rejects(
      financeWriter.query('SELECT cdq_admin_finance.difference_preview($1,$2,$3)', [
        randomUUID(),
        applicantId,
        resolvedApiDifference.id,
      ]),
      { code: '42501' },
    )
    assert.equal(
      (
        await business.query(
          'SELECT count(*)::int AS n FROM public.reconciliation_difference_resolutions WHERE difference_id=$1',
          [resolvedApiDifference.id],
        )
      )[0].n,
      1,
    )
    console.log('PASS difference resolution rollback revokes privilege while retaining durable resolution')
  }
  await assert.rejects(
    financeWriter.query('SELECT cdq_admin_finance.preview($1,$2,$3)', [randomUUID(), applicantId, usd.id]),
    { code: '42501' },
  )
  assert.equal(
    (
      await business.query(
        'SELECT count(*)::int AS n FROM cdq_admin_finance.decisions WHERE approval_id=$1',
        [submitted],
      )
    )[0].n,
    1,
  )
} catch (error) {
  console.error('V3/Admin rehearsal failed at:', step)
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await browser?.close()
  if (web && web.exitCode === null && web.signalCode === null) {
    const exited = once(web, 'exit')
    web.kill('SIGTERM')
    await exited
  }
  await Promise.allSettled([
    mini?.close(),
    admin?.close(),
    previousAdmin?.close(),
    legacy?.close(),
    readOnly?.close(),
  ])
  await Promise.allSettled(
    [runtime, reader, releaseReader, writer, financeWriter, business, local]
      .filter((db) => db?.isInitialized)
      .map((db) => db.destroy()),
  )
  await pg.stop()
}
