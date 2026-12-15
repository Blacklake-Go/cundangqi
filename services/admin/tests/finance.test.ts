import { randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'
import { beforeAll, afterAll, expect, it } from 'vitest'
import { type AdminRole } from '@cundangqi/admin-permissions'
import { provisionAdmin, totp } from '../apps/api/src/security'
import { startTest } from './support'

let t: Awaited<ReturnType<typeof startTest>>
let owner: string, reviewer: string, auditor: string
let user: string, other: string, payerId: string, transactionId: string
const api = () => request(t.app.getHttpServer())
const post = (route: string, cookie: string) =>
  api()
    .post('/api/v1/admin/' + route)
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .set('Cookie', cookie)
const get = (route: string, cookie = owner) =>
  api()
    .get('/api/v1/admin/finance/' + route)
    .set('Cookie', cookie)
const act = (name: string, data: object, cookie = owner, key: string = randomUUID()) =>
  post('actions/' + name, cookie)
    .set('Idempotency-Key', key)
    .send({ ...data, reason: '财务本地复核' })
const decide = (id: string, cookie = reviewer) => act('decide', { id, decision: 'approved' }, cookie)
async function submit(name: string, data: object) {
  const res = await act(name, data).expect(200)
  expect(res.body.data.status).toBe('pending')
  return res.body.data.id as string
}
async function login(role: AdminRole) {
  const email = randomUUID() + '@example.invalid',
    password = randomBytes(24).toString('base64url') + '#3s'
  const secret = randomBytes(16)
    .toString('hex')
    .toUpperCase()
    .replace(/[0189]/g, 'Z')
  await provisionAdmin(t.db, { email, password, role, name: '财务测试', totpSecret: secret })
  const cookie = (r: request.Response, key: string) =>
    [r.headers['set-cookie']]
      .flat()
      .find((x) => x.startsWith('__Host-cdq-' + key + '='))!
      .split(';')[0]
  const login = await post('auth/login', '').send({ email, password }).expect(200)
  if (!login.body.data.mfaRequired) return cookie(login, 'admin')
  return cookie(
    await post('auth/mfa', cookie(login, 'mfa'))
      .send({ code: totp(secret) })
      .expect(200),
    'admin',
  )
}
async function createSettlement(ownerId: string, currency = 'CNY', received = '0.00') {
  const [s] = await t.db.query(
    `WITH a AS (INSERT INTO schedules(user_id,title,category,status,currency,start_at,end_at)
  VALUES ($1,'测试档期','主持','completed',$2,'2024-01-31T16:30Z','2024-01-31T18:30Z') RETURNING id)
  INSERT INTO settlements(user_id,schedule_id,receivable_amount,received_amount,outstanding_amount,currency,status)
  SELECT $1,a.id,100.10,$3,100.10-$3::numeric,$2,'partial' FROM a RETURNING id,schedule_id`,
    [ownerId, currency, received],
  )
  return s as { id: string; schedule_id: string }
}
const snapshot = (ids: string[]) => ({ ids, payerId, month: '2024-02' })
beforeAll(async () => {
  t = await startTest()
  owner = await login('role_finance_auditor')
  reviewer = await login('role_super_admin')
  auditor = await login('role_readonly_auditor')
  const accounts = await t.db.query('INSERT INTO users(wechat_openid) VALUES($1),($2) RETURNING id', [
    randomUUID(),
    randomUUID(),
  ])
  user = accounts[0].id
  other = accounts[1].id
  const [payer] = await t.db.query("INSERT INTO payers(user_id,name) VALUES ($1,'测试发款方') RETURNING id", [
    user,
  ])
  payerId = payer.id
  const [txn] = await t.db.query(
    `INSERT INTO transactions(user_id,type,amount,category,description,occurred_at)
  VALUES($1,'expense',11.22,'私人分类','私人描述',now()) RETURNING id`,
    [user],
  )
  transactionId = txn.id
})
afterAll(async () => await t?.close())

it('verifies owner, payer, currency, local calendar month and receipt evidence', async () => {
  const a = await createSettlement(user),
    b = await createSettlement(user, 'USD'),
    c = await createSettlement(other)
  const missingCash = await createSettlement(user, 'CNY', '8.00')
  const send = (ids: string[]) => act('finance.snapshot', snapshot(ids))
  await send([a.id, c.id]).expect(409)
  await send([a.id, b.id]).expect(409)
  await send([missingCash.id]).expect(409)
  await send([a.id, a.id]).expect(400)
  await act('finance.snapshot', { ...snapshot([a.id]), month: '2024-01' }).expect(409)
  await act('finance.snapshot', { ...snapshot([a.id]), payerId: randomUUID() }).expect(409)
  await act('finance.snapshot', snapshot([a.id]), auditor).expect(403)
  expect(
    (await get('settlements').expect(200)).body.data.rows.find((r: { id: string }) => r.id === a.id),
  ).toMatchObject({
    档期月份: '2024-02',
    同户发款方: [{ 发款方ID: payerId }],
  })
})
it('seals approved snapshots and immutable line items, excludes pending adjustments, and preserves earlier revisions', async () => {
  const a = await createSettlement(user, 'CNY', '10.10'),
    b = await createSettlement(user)
  await t.db.query(
    `WITH tr AS (INSERT INTO transactions(user_id,schedule_id,type,amount,category,occurred_at)
  VALUES($1,$2,'income',10.10,'收款',now()) RETURNING id)
  INSERT INTO payment_records(user_id,schedule_id,transaction_id,stage,amount,paid_at,idempotency_key)
  SELECT $1,$2,id,'deposit',10.10,now(),'verified' FROM tr`,
    [user, a.schedule_id],
  )
  const delta = await submit('adjust', { id: b.id, direction: 'deduction', amount: '0.01' })
  const scope = snapshot([a.id, b.id])
  const requestId = await submit('finance.snapshot', scope)
  await decide(requestId, owner).expect(403)
  await decide(requestId).expect(200)
  const [first] = await t.db.query(
    `SELECT s.*,m.digest=encode(sha256(convert_to(s.immutable_snapshot::text,'UTF8')),'hex') AS verified,
   period_end::text AS end_date FROM reconciliation_statements s JOIN admin_monthly_snapshots m ON s.id=m.statement_id
   WHERE m.approval_id=$1`,
    [requestId],
  )
  expect(first).toMatchObject({
    status: 'discrepancy',
    verified: true,
    end_date: '2024-02-29',
    receivable_total: '200.20',
    received_total: '10.10',
    approved_adjustment_total: '0.00',
    outstanding_total: '190.10',
    snapshot_version: 1,
  })
  expect(first.immutable_snapshot.items).toHaveLength(2)
  const [line] = await t.db.query(`SELECT * FROM reconciliation_items WHERE statement_id=$1`, [first.id])
  await expect(
    t.db.query("UPDATE reconciliation_statements SET status='settled' WHERE id=$1", [first.id]),
  ).rejects.toThrow()
  await expect(
    t.db.query('UPDATE reconciliation_items SET difference_amount=0 WHERE id=$1', [line.id]),
  ).rejects.toThrow()
  await expect(
    t.db.query(
      `INSERT INTO reconciliation_items(user_id,statement_id,item_snapshot,receivable_amount)
    VALUES ($1,$2,'{}',99)`,
      [user, first.id],
    ),
  ).rejects.toThrow()
  await decide(delta).expect(200)
  await decide(await submit('finance.snapshot', scope)).expect(200)
  const statements = (await get('reconciliation').expect(200)).body.data.rows
  expect(statements).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ 快照版本: 1, 待收金额: '190.10', 已批准调整: '0.00' }),
      expect.objectContaining({ 快照版本: 2, 待收金额: '190.09', 已批准调整: '0.01', 已收金额: '10.10' }),
    ]),
  )
})
it('rejects stale approvals instead of accepting a changed settlement', async () => {
  const a = await createSettlement(user)
  const stale = await submit('finance.snapshot', snapshot([a.id]))
  await decide(await submit('adjust', { id: a.id, direction: 'addition', amount: '5.55' })).expect(200)
  await decide(stale).expect(409)
  expect(await t.db.query('SELECT FROM admin_monthly_snapshots WHERE approval_id=$1', [stale])).toHaveLength(
    0,
  )
})
it('delivers only the approved ledger projection once under concurrent requests without caching exported data', async () => {
  const input = { ids: [transactionId] }
  await act('finance.export', input, auditor).expect(403)
  const id = await submit('finance.export', input)
  await decide(id).expect(200)
  const item = async (cookie: string) =>
    (await get('transactions', cookie).expect(200)).body.data.rows.find(
      (x: { id: string }) => x.id === transactionId,
    )
  expect((await item(owner)).下载任务ID).toBe(id)
  expect((await item(reviewer)).下载任务ID).toBeNull()
  await act('finance.download', { id }, reviewer).expect(409)
  const keys = [randomUUID(), randomUUID()]
  const res = await Promise.all(keys.map((key) => act('finance.download', { id }, owner, key)))
  expect(res.map((r) => r.status).sort()).toEqual([200, 409])
  const rows = res.find((r) => r.status === 200)!.body.data.rows
  expect(rows).toEqual([
    {
      transaction_id: transactionId,
      type: 'expense',
      amount: '11.22',
      currency: 'CNY',
      occurred_at: expect.any(String),
      owner_alias: expect.stringMatching(/^[a-f0-9]{16}$/),
    },
  ])
  expect(JSON.stringify(rows)).not.toContain(user)
  const winner = keys[res.findIndex((r) => r.status === 200)]
  await act('finance.download', { id }, owner, winner).expect(409)
  const [command] = await t.db.query('SELECT result FROM admin_commands WHERE key=$1', [winner])
  expect(command.result).toBeNull()
  const [audit] = await t.db.query(
    "SELECT after_diff FROM admin_audit_events WHERE action='finance.download' AND resource_id=$1",
    [id],
  )
  expect(audit.after_diff).toEqual({ used: true })
})
it('denies expired and revoked financial grants', async () => {
  for (const revoke of [true, false]) {
    const id = await submit('finance.export', { ids: [transactionId] })
    await decide(id).expect(200)
    if (revoke) await act('finance.revoke', { id }).expect(200)
    else
      await t.db.query(
        "UPDATE admin_finance_export_grants SET expires_at=now()-interval '1 second' WHERE approval_id=$1",
        [id],
      )
    await act('finance.download', { id }).expect(409)
  }
})

it('blocks deletion on live debt and original statements but preserves resolved historical evidence', async () => {
  const [account] = await t.db.query('INSERT INTO users(wechat_openid) VALUES ($1) RETURNING id', [
    randomUUID(),
  ])
  const [payer] = await t.db.query("INSERT INTO payers(user_id,name) VALUES ($1,'独立发款方') RETURNING id", [
    account.id,
  ])
  const [consent] = await t.db.query(
    "INSERT INTO user_data_requests(user_id,kind,verified_at,confirmed_at) VALUES ($1,'deletion',now(),now()) RETURNING id",
    [account.id],
  )
  const selected = await createSettlement(account.id)
  const statement = await submit('finance.snapshot', { ...snapshot([selected.id]), payerId: payer.id })
  await decide(statement).expect(200)
  const [binding] = await t.db.query(
    'SELECT statement_id FROM admin_monthly_snapshots WHERE approval_id=$1',
    [statement],
  )
  const inQueue = async () => {
    const result = await api()
      .get('/api/v1/admin/dashboard/tasks?pageSize=200')
      .set('Cookie', reviewer)
      .expect(200)
    return result.body.data.rows.some((x: { id: string }) => x.id === binding.statement_id)
  }
  expect(await inQueue()).toBe(true)
  await act('delete', consent, reviewer).expect(409)
  await decide(await submit('adjust', { id: selected.id, direction: 'deduction', amount: '100.10' })).expect(
    200,
  )
  expect(await inQueue()).toBe(false)
  const allowed = await act('delete', consent, reviewer).expect(200)
  expect(allowed.body.data.status).toBe('pending')
  await t.db.query(
    `INSERT INTO reconciliation_statements(user_id,payer_id,period_start,period_end,status)
   VALUES ($1,$2,'2024-01-01','2024-01-31','reviewing')`,
    [account.id, payer.id],
  )
  await act('delete', consent, reviewer).expect(409)
  const [archived] = await t.db.query(
    'SELECT status,outstanding_total FROM reconciliation_statements WHERE id=$1',
    [binding.statement_id],
  )
  expect(archived).toEqual({ status: 'discrepancy', outstanding_total: '100.10' })
})
