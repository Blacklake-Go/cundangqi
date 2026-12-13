import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import pg from 'pg'
import { cluster } from '../../scripts/database.mjs'

const clientPath = '/client/auth/me'
const adminPath = '/admin/auth/me'
const legalPath = '/client/legal/current'
const secret = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest()
const bearer = value => ({ authorization: 'Bearer ' + value })
const cookie = value => ({ cookie: '__Host-cdq-admin=' + value })
const requestIds = new Set()
const originalUrl = process.env.DATABASE_URL
let server, db, app, createApp

before(async () => {
  server = await cluster()
  process.env.DATABASE_URL = server.url
  db = new pg.Client({ connectionString: server.url })
  await db.connect()
  ;({ createApp } = await import('../../apps/api/dist/main.js'))
  app = await createApp()
  await app.listen(0, '127.0.0.1')
})
after(async () => {
  if (originalUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = originalUrl
  try { await Promise.all([app?.close(), db?.end()]) }
  finally { await server?.stop() }
})

async function request(path, headers = {}, status = 200, code, instance = app) {
  const supplied = randomUUID()
  const res = await fetch(await instance.getUrl() + '/api/v1' + path, {
    headers: { ...headers, 'x-request-id': supplied }, redirect: 'error', signal: AbortSignal.timeout(5000),
  })
  assert.equal(res.status, status, path)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.match(res.headers.get('content-type'), /^application\/json/)
  const body = await res.json()
  assert.match(body.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(body.request_id, res.headers.get('x-request-id'))
  assert.notEqual(body.request_id, supplied)
  assert.ok(!requestIds.has(body.request_id))
  requestIds.add(body.request_id)
  assert.deepEqual(Object.keys(body).sort(), [code ? 'error' : 'data', 'request_id'])
  if (code) {
    assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message'])
    assert.equal(body.error.code, code)
    assert.ok(typeof body.error.message === 'string' && body.error.message.trim().length > 0)
    assert.ok(!/\b(?:select|sql|stack|postgres|bearer)\b|\n/i.test(body.error.message))
  }
  return body
}

async function client() {
  const token = secret()
  const root = randomBytes(4).toString('hex').toUpperCase()
  const channel = 'wx_' + randomBytes(4).toString('hex').toUpperCase()
  const { rows: [{ id }] } = await db.query('INSERT INTO users(root_code) VALUES ($1) RETURNING id', [root])
  await db.query("INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES ($1,'wechat',$2)", [id, channel])
  const { rows: [device] } = await db.query(
    "INSERT INTO user_installations(user_id,channel,device_hash) VALUES ($1,'wechat',$2) RETURNING id", [id, randomBytes(32)])
  await db.query(`INSERT INTO user_sessions(user_id,installation_id,token_hash,created_at,expires_at)
    VALUES ($1,$2,$3,now()-interval '1 hour',now()+interval '1 hour')`, [id, device.id, digest(token)])
  return { id, token, root, channel }
}

test('authentication and unknown routes return stable errors with fresh request IDs', async () => {
  await request(clientPath, {}, 401, 'AUTH_REQUIRED')
  await request(clientPath, bearer('invalid'), 401, 'AUTH_REQUIRED')
  await request(clientPath, bearer(secret()), 401, 'AUTH_REQUIRED')
  await request('/client/no-such-resource', {}, 404, 'RESOURCE_NOT_FOUND')
  await request(adminPath, {}, 404, 'RESOURCE_NOT_FOUND')
})

test('client session returns only the current channel and onboarding state, never root or token', async () => {
  const a = await client()
  const b = await client()
  await db.query('INSERT INTO user_profiles(user_id,onboarding_completed_at) VALUES ($1,now())', [a.id])
  for (const current of [a, b]) {
    const body = await request(clientPath, bearer(current.token))
    const serialized = JSON.stringify(body)
    assert.ok(![a.root, b.root, a.token, b.token, 'root_code', 'token_hash'].some(value => serialized.includes(value)))
    assert.deepEqual(body.data, { id: current.id, channel: 'wechat', channel_account_code: current.channel, onboarding_completed: current === a })
  }
})

test('admin cookies are rejected on client endpoints and legacy admin routes are not exposed', async () => {
  const a = await client()
  await request(clientPath, cookie(secret()), 401, 'AUTH_REQUIRED')
  await request(clientPath, cookie(a.token), 401, 'AUTH_REQUIRED')
  await request(adminPath, bearer(a.token), 404, 'RESOURCE_NOT_FOUND')
})

for (const [reason, assignment] of [
  ['revoked', 'revoked_at=now()'], ['expired', "expires_at=now()-interval '1 second'"], ['disabled', "status='disabled'"],
]) {
  test(reason + ' sessions or accounts lose access immediately', async () => {
    const a = await client()
    await request(clientPath, bearer(a.token))
    const disabled = reason === 'disabled'
    await db.query(`UPDATE ${disabled ? 'users' : 'user_sessions'} SET ${assignment} WHERE ${disabled ? 'id' : 'user_id'}=$1`, [a.id])
    await request(clientPath, bearer(a.token), 401, 'AUTH_REQUIRED')
  })
}

test('legal endpoint requires both effective documents and selects the latest effective version of each', async () => {
  await request(legalPath, {}, 503, 'LEGAL_NOT_READY')
  await db.query(`INSERT INTO legal_documents(kind,version,content,effective_at) VALUES
    ('terms','1','old test terms',now()-interval '2 days'),
    ('terms','2','current test terms',now()-interval '1 day'),
    ('terms','3','future test terms',now()+interval '1 day'),
    ('privacy','2','future test privacy',now()+interval '1 day')`)
  await request(legalPath, {}, 503, 'LEGAL_NOT_READY')
  await db.query("INSERT INTO legal_documents(kind,version,content,effective_at) VALUES ('privacy','1','current test privacy',now())")
  const { data } = await request(legalPath)
  assert.deepEqual(Object.keys(data).sort(), ['privacy', 'terms'])
  assert.equal(data.terms.version, '2')
  assert.equal(data.terms.content, 'current test terms')
  assert.equal(data.privacy.version, '1')
  assert.equal(data.privacy.content, 'current test privacy')
  for (const doc of Object.values(data)) {
    assert.ok(Date.parse(doc.effective_at) <= Date.now())
    assert.ok(doc.id)
  }
})

test('request 121 is rate limited and forwarded headers do not change the socket bucket', async () => {
  const fresh = await createApp()
  try {
    await fresh.listen(0, '127.0.0.1')
    for (let i = 1; i <= 120; i++) {
      await request(clientPath, { 'x-forwarded-for': '192.0.2.' + i }, 401, 'AUTH_REQUIRED', fresh)
    }
    await request(clientPath, {}, 429, 'RATE_LIMITED', fresh)
  } finally {
    await fresh.close()
  }
})
