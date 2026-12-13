import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { cluster } from '../../scripts/database.mjs'

let server, db, contender
before(async () => {
  server = await cluster()
  const options = { connectionString: server.url, statement_timeout: 10000 }
  db = new pg.Client(options)
  contender = new pg.Client(options)
  await Promise.all([db.connect(), contender.connect()])
  assert.notEqual(db.processID, contender.processID)
})
after(async () => {
  try { await Promise.all([db?.end(), contender?.end()]) }
  finally { await server?.stop() }
})

const createUser = 'INSERT INTO users (root_code) VALUES ($1) RETURNING id'
const channel = 'INSERT INTO user_channel_accounts (user_id, channel, channel_account_code) VALUES ($1,$2,$3)'
const credentials = `INSERT INTO user_identity_credentials
  (user_id, provider, subject_hash, encrypted_subject, verified_at) VALUES ($1,$2,$3,$4,now())`
const active = 'SELECT user_id,provider FROM user_identity_credentials WHERE revoked_at IS NULL'
const policy = { code: '23514' }
const user = async code => (await db.query(createUser, [code])).rows[0].id
const token = () => randomBytes(32)

// Observe actual lock contention before committing the first writer.
async function race(sql, first, second, expected = { code: '23505' }) {
  await db.query('BEGIN')
  try {
    await db.query(sql, first)
    const result = contender.query(sql, second).then(() => null, err => err)
    const limit = Date.now() + 3000
    for (;;) {
      const { rows } = await db.query('SELECT pg_blocking_pids($1) AS pids', [contender.processID])
      if (rows[0].pids.includes(db.processID)) break
      assert.ok(Date.now() < limit, 'second connection never waited for first transaction')
      await sleep(10)
    }
    await db.query('COMMIT')
    const error = await result
    assert.ok(error, 'second concurrent write unexpectedly succeeded')
    assert.throws(() => { throw error }, expected)
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  }
}

test('root codes reject invalid input, stay immutable and serialize collisions', async () => {
  for (const invalid of ['BAD1', 'i2345678', 'A-123456']) {
    await assert.rejects(user(invalid), { code: '23514' })
  }
  await assert.rejects(user('ROOT12345'), { code: '22001' })
  await race(createUser, ['ROOT1234'], ['ROOT1234'])
  await assert.rejects(db.query("UPDATE users SET root_code='ROOT1235' WHERE root_code='ROOT1234'"), policy)
  assert.equal((await db.query("SELECT id FROM users WHERE root_code='ROOT1234'")).rowCount, 1)
})

test('channel ownership, platform prefixes, independent suffixes and competing claims', async () => {
  const a = await user('CHAN0001')
  const b = await user('CHAN0002')
  await assert.rejects(db.query(channel, [a, 'ios', 'wx_ALT00001']), policy)
  await assert.rejects(db.query(channel, [a, 'wechat', 'wx_CHAN0001']), policy)
  await assert.rejects(db.query(channel, [b, 'wechat', 'wx_CHAN0001']), { code: '23505' })
  await race(channel, [a, 'wechat', 'wx_CLAIM001'], [b, 'wechat', 'wx_CLAIM001'])
  await assert.rejects(user('CLAIM001'), { code: '23505' })
  await assert.rejects(db.query(channel, [b, 'ios', 'apple_CLAIM001']), { code: '23505' })
  await assert.rejects(db.query(channel, [a, 'wechat', 'wx_CLAIM002']), { code: '23505' })
  for (const [name, code] of [['ios', 'apple_APPLE001'], ['android', 'android_DROID001'], ['web', 'web_WEB00001']]) {
    await db.query(channel, [a, name, code])
  }
  const accounts = await db.query('SELECT user_id FROM user_channel_accounts WHERE user_id IN ($1,$2)', [a, b])
  assert.deepEqual(accounts.rows.map(row => row.user_id), [a, a, a, a])
})

test('phone proof storage rejects invalid hash, missing or truncated ciphertext', async () => {
  const id = await user('HASH0001')
  for (const [hash, cipher] of [[randomBytes(31), token()], [token(), randomBytes(28)]]) {
    await assert.rejects(db.query(credentials, [id, 'phone', hash, cipher]), { code: '23514' })
  }
  await assert.rejects(db.query(credentials, [id, 'phone', token(), null]), { code: '23502' })
  await assert.rejects(db.query(credentials.replace('now()', 'NULL'), [id, 'phone', token(), token()]), { code: '23502' })
})

test('verified phone is exclusive under contention, scoped by provider and reusable only after revocation', async () => {
  const a = await user('BIND0001')
  const b = await user('BIND0002')
  const hash = token()
  await race(credentials, [a, 'phone', hash, token()], [b, 'phone', hash, token()])
  await db.query(credentials, [a, 'wechat_openid', hash, token()])
  const holders = () => db.query(active + " AND provider='phone' AND subject_hash=$1", [hash])
  assert.deepEqual((await holders()).rows, [{ user_id: a, provider: 'phone' }])
  await assert.rejects(db.query("UPDATE user_identity_credentials SET user_id=$2 WHERE user_id=$1 AND provider='phone'", [a, b]), policy)
  await db.query("UPDATE user_identity_credentials SET revoked_at=now() WHERE user_id=$1 AND provider='phone'", [a])
  await db.query(credentials, [b, 'phone', hash, token()])
  assert.deepEqual((await holders()).rows, [{ user_id: b, provider: 'phone' }])
})

test('concurrent unbinding cannot leave an account without a verified credential', async () => {
  const id = await user('KEEP0001')
  const revoke = 'UPDATE user_identity_credentials SET revoked_at=now() WHERE user_id=$1 AND provider=$2'
  await db.query(credentials, [id, 'wechat_openid', token(), token()])
  await assert.rejects(db.query(revoke, [id, 'wechat_openid']), policy)
  await assert.rejects(db.query('DELETE FROM user_identity_credentials WHERE user_id=$1', [id]), policy)
  await db.query(credentials, [id, 'phone', token(), token()])
  await race(revoke, [id, 'wechat_openid'], [id, 'phone'], policy)
  assert.deepEqual((await db.query(active + ' AND user_id=$1', [id])).rows, [{ user_id: id, provider: 'phone' }])
})

test('an older REPEATABLE READ snapshot cannot revoke the last login after another commit', async () => {
  const id = await user('ISO00001')
  const revoke = 'UPDATE user_identity_credentials SET revoked_at=now() WHERE user_id=$1 AND provider=$2'
  const remaining = active + ' AND user_id=$1'
  for (const provider of ['phone', 'wechat_openid']) {
    await db.query(credentials, [id, provider, token(), token()])
  }
  await contender.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
  try {
    assert.equal((await contender.query(remaining, [id])).rowCount, 2)
    await db.query(revoke, [id, 'phone'])
    await assert.rejects(contender.query(revoke, [id, 'wechat_openid']), err => ['40001', '23514'].includes(err.code))
  } finally {
    await contender.query('ROLLBACK')
  }
  await assert.rejects(contender.query(revoke, [id, 'wechat_openid']), policy)
  assert.deepEqual((await db.query(remaining, [id])).rows, [{ user_id: id, provider: 'wechat_openid' }])
})

test('session ownership is bound to the installation and token hashes cannot be replayed', async () => {
  const a = await user('SESS0001')
  const b = await user('SESS0002')
  const installation = await db.query(
    "INSERT INTO user_installations (user_id,channel,device_hash) VALUES ($1,'wechat',$2) RETURNING id", [a, token()])
  const device = installation.rows[0].id
  const insert = `INSERT INTO user_sessions (user_id,installation_id,token_hash,expires_at)
    VALUES ($1,$2,$3,now()+interval '1 hour')`
  await assert.rejects(db.query(insert, [b, device, token()]), { code: '23503' })
  const hash = token()
  await db.query(insert, [a, device, hash])
  await assert.rejects(db.query(insert, [a, device, hash]), { code: '23505' })
})

test('identity events are append-only', async () => {
  const id = await user('LOGS0001')
  const event = await db.query("INSERT INTO user_identity_events (user_id,event_type) VALUES ($1,'qa.enrolled') RETURNING id", [id])
  const params = [event.rows[0].id]
  await assert.rejects(db.query("UPDATE user_identity_events SET event_type='changed' WHERE id=$1", params), policy)
  await assert.rejects(db.query('DELETE FROM user_identity_events WHERE id=$1', params), policy)
  await assert.rejects(db.query('TRUNCATE user_identity_events'), policy)
  assert.deepEqual((await db.query('SELECT event_type FROM user_identity_events WHERE id=$1', params)).rows, [{ event_type: 'qa.enrolled' }])
})
