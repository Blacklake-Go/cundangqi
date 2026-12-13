import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { randomBytes, randomInt } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import assert from 'node:assert/strict'
import pg from 'pg'
import { migrate } from './database.mjs'
import { createRuntimeRole } from './testing-runtime-role.mjs'
import { auditReleaseDatabase } from './release-preflight.mjs'

const bin = process.env.CDQ_PG16_BIN
const sourceFile = process.env.CDQ_MINIAPP_BASELINE_SQL
if (!bin || !sourceFile) {
  console.error('请分别通过 CDQ_PG16_BIN 和 CDQ_MINIAPP_BASELINE_SQL 提供二进制目录与小程序基线文件。')
  process.exit(1)
}
assert.match(execFileSync(join(bin, 'postgres'), ['--version'], { encoding: 'utf8' }), /PostgreSQL\) 16[. ]/)
const work = mkdtempSync(join(tmpdir(), 'cdq-pg16-rehearsal-'))
const data = join(work, 'data')
const restored = join(work, 'restored')
const archive = join(work, 'wal')
const pwfile = join(work, 'pw')
const port = randomInt(54441, 55249)
const restoredPort = port + 1000
const password = randomBytes(32).toString('hex')
const url = (name, listenPort = port) =>
  'postgresql://postgres:' + password + '@127.0.0.1:' + listenPort + '/' + name
const run = (name, args) => execFileSync(join(bin, name), args, { stdio: 'pipe' })
function start(directory, listenPort) {
  run('pg_ctl', [
    '-D',
    directory,
    '-l',
    directory + '.log',
    '-o',
    `-p ${listenPort} -h 127.0.0.1 -k "${work}"`,
    '-t',
    '30',
    '-w',
    'start',
  ])
}
function stop(directory) {
  if (existsSync(join(directory, 'postmaster.pid')))
    run('pg_ctl', ['-D', directory, '-m', 'fast', '-w', 'stop'])
}
const connect = async (name, fn, listenPort = port) => {
  const client = new pg.Client({ connectionString: url(name, listenPort) })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}
async function waitForRestore(check) {
  const deadline = Date.now() + 15000
  for (;;) {
    try {
      return await connect('postgres', check, restoredPort)
    } catch (error) {
      if (error.code !== '57P03' || Date.now() >= deadline) throw error
      await setTimeout(200)
    }
  }
}
let step = 'migration and roles'
try {
  writeFileSync(pwfile, password + '\n', { mode: 0o600 })
  run('initdb', [
    '-D',
    data,
    '-U',
    'postgres',
    '--auth=scram-sha-256',
    '--pwfile=' + pwfile,
    '--no-locale',
    '-E',
    'UTF8',
  ])
  mkdirSync(archive, { mode: 0o700 })
  appendFileSync(
    join(data, 'postgresql.auto.conf'),
    `
wal_level = replica
archive_mode = on
archive_command = 'test ! -f "../wal/%f" && cp "%p" "../wal/%f.tmp" && mv "../wal/%f.tmp" "../wal/%f"'
`,
  )
  start(data, port)
  await migrate(url('postgres'))
  await migrate(url('postgres'))
  await connect('postgres', async (db) => {
    const {
      rows: [meta],
    } = await db.query(
      "SELECT current_setting('server_version') version,(SELECT count(*)::int FROM admin_schema_versions) applied",
    )
    assert.equal(meta.applied, 11)
    console.log(
      'PostgreSQL ' + meta.version + ' fresh and repeat migration passed (' + meta.applied + ' files)',
    )
    await db.query('CREATE DATABASE shared_shadow')
  })
  await connect('shared_shadow', async (db) => {
    const source = readFileSync(sourceFile, 'utf8')
    const canonical = readFileSync('database/00-baseline.up.sql', 'utf8')
    assert.equal(source.replace(/^CREATE EXTENSION IF NOT EXISTS pgcrypto;\n/, '').trim(), canonical.trim())
    await db.query(canonical)
    await db.query("INSERT INTO users(wechat_openid) VALUES ('fixture-shared-source')")
  })
  await assert.rejects(migrate(url('shared_shadow')), /Existing business schema/)
  await connect('shared_shadow', async (db) => {
    const {
      rows: [state],
    } = await db.query(
      "SELECT to_regclass('admin_schema_versions') ledger,(SELECT count(*)::int FROM users) users",
    )
    assert.equal(state.ledger, null)
    assert.equal(state.users, 1)
  })
  console.log('Existing canonical user schema refused; source fixture row and schema unchanged')
  await connect('postgres', async (db) => {
    await db.query('BEGIN')
    try {
      const { rows } = await db.query(
        "SELECT name FROM admin_schema_versions WHERE name NOT LIKE '00-%' ORDER BY name DESC",
      )
      for (const { name } of rows) {
        await db.query(readFileSync('database/' + name.replace('.up.', '.down.'), 'utf8'))
        await db.query('DELETE FROM admin_schema_versions WHERE name=$1', [name])
      }
      await db.query('COMMIT')
    } catch (e) {
      await db.query('ROLLBACK')
      throw e
    }
  })
  await migrate(url('postgres'))
  console.log('Only isolated empty rehearsal: down to shared baseline and reapply passed')
  const historical = await connect('postgres', async (db) => {
    // Reconstruct the previous schema only in this disposable cluster.
    await db.query(readFileSync('database/10-release-audiences.down.sql', 'utf8'))
    await db.query(readFileSync('database/09-maintenance-policy.down.sql', 'utf8'))
    await db.query(
      "DELETE FROM admin_schema_versions WHERE name IN ('09-maintenance-policy.up.sql','10-release-audiences.up.sql')",
    )
    await db.query(
      "INSERT INTO admin_permissions VALUES ('maintenance:edit'),('maintenance:approve'),('flags:edit'),('flags:approve')",
    )
    const {
      rows: [owner, reviewer],
    } = await db.query(`INSERT INTO admin_users(email,name)
      VALUES ('requester@example.invalid','隔离发起人'),('reviewer@example.invalid','隔离复核人') RETURNING id`)
    const {
      rows: [approval],
    } = await db.query(
      `INSERT INTO admin_approval_requests
      (requester_id,module,action,resource_id,reason,permission,approve_permission,status,idempotency_key)
      VALUES ($1,'maintenance','maintenance','web','旧维护演练','maintenance:edit','maintenance:approve','approved','old-window')
      RETURNING id`,
      [owner.id],
    )
    await db.query(
      `INSERT INTO admin_approval_decisions(approval_id,requester_id,reviewer_id,decision,reason)
      VALUES ($1,$2,$3,'approved','旧独立复核')`,
      [approval.id, owner.id, reviewer.id],
    )
    const {
      rows: [row],
    } = await db.query(
      `INSERT INTO maintenance_windows(app_id,env,notice,active,approval_id)
      VALUES ('web','DEV','既有维护公告',true,$1) RETURNING *`,
      [approval.id],
    )
    const {
      rows: [oldFlagApproval],
    } = await db.query(
      `INSERT INTO admin_approval_requests
      (requester_id,module,action,resource_id,reason,permission,approve_permission,status,idempotency_key)
      VALUES($1,'flags','flag','web','旧灰度演练','flags:edit','flags:approve','approved','old-flag') RETURNING id`,
      [owner.id],
    )
    await db.query(
      `INSERT INTO admin_approval_decisions(approval_id,requester_id,reviewer_id,decision,reason)
      VALUES($1,$2,$3,'approved','独立灰度复核')`,
      [oldFlagApproval.id, owner.id, reviewer.id],
    )
    const {
      rows: [oldRule],
    } = await db.query(
      `WITH flag AS (
      INSERT INTO feature_flags(app_id,key,env) VALUES('web','history.preview','DEV') RETURNING id
      ) INSERT INTO feature_flag_rules(flag_id,percentage,whitelist,approval_id)
      SELECT id,35,'{}'::uuid[],$1 FROM flag RETURNING *`,
      [oldFlagApproval.id],
    )
    return { window: row, rule: oldRule }
  })
  await migrate(url('postgres'))
  await connect('postgres', async (db) => {
    const {
      rows: [row],
    } = await db.query('SELECT * FROM maintenance_windows WHERE id=$1', [historical.window.id])
    assert.deepEqual(row, { ...historical.window, expected_recovery_at: null, allow_existing_sessions: null })
    await assert.rejects(
      db.query('UPDATE maintenance_windows SET active=false WHERE id=$1', [historical.window.id]),
    )
    const {
      rows: [rule],
    } = await db.query('SELECT * FROM feature_flag_rules WHERE id=$1', [historical.rule.id])
    assert.deepEqual(rule, { ...historical.rule, audience: 'legacy' })
  })
  console.log(
    'Prior approved maintenance row survived migration 09 with nullable policy and protected history',
  )
  console.log('Prior approved rollout kept its values and acquired the legacy audience at migration 10')
  const runtimeUrl = await connect('postgres', (db) => createRuntimeRole(db, url('postgres')))
  const runtime = new pg.Client({ connectionString: runtimeUrl })
  await runtime.connect()
  try {
    const report = await auditReleaseDatabase(runtime)
    assert.deepEqual(report, { migrations: 11, enrolledReviewers: 0 })
    console.log('PostgreSQL 16 restricted role and read-only release checks passed')
  } finally {
    await runtime.end()
  }

  step = 'archive recovery'
  const record = (db, marker) =>
    db.query(
      `WITH subject AS (
    INSERT INTO users(wechat_openid) VALUES($1) RETURNING id
  ) INSERT INTO admin_audit_events(module,action,resource_type,resource_id,request_id,outcome)
    SELECT 'test','pitr','user',id::text,$1,'success' FROM subject`,
      [marker],
    )
  const markers = ['cdq-pitr-1-base', 'cdq-pitr-2-before-target', 'cdq-pitr-3-after-target']
  const verify = async (db, expected) => {
    const { rows } = await db.query(`SELECT u.wechat_openid AS subject,a.request_id AS audit
      FROM users u FULL JOIN admin_audit_events a ON u.id::text=a.resource_id AND a.module='test' AND a.action='pitr'
      WHERE u.wechat_openid LIKE 'cdq-pitr-%' OR a.request_id LIKE 'cdq-pitr-%'
      ORDER BY coalesce(u.wechat_openid,a.request_id)`)
    assert.deepEqual(
      rows,
      expected.map((marker) => ({ subject: marker, audit: marker })),
    )
  }
  await connect('postgres', (db) => record(db, markers[0]))
  stop(data)
  cpSync(data, restored, { recursive: true, filter: (path) => path !== join(data, 'pg_wal') })
  mkdirSync(join(restored, 'pg_wal', 'archive_status'), { recursive: true, mode: 0o700 })
  start(data, port)
  const segments = await connect('postgres', async (db) => {
    await record(db, markers[1])
    const {
      rows: [target],
    } = await db.query("SELECT pg_walfile_name(pg_create_restore_point('cdq_phase14')) AS file")
    await record(db, markers[2])
    const {
      rows: [after],
    } = await db.query('SELECT pg_walfile_name(pg_current_wal_insert_lsn()) AS file')
    await db.query('SELECT pg_switch_wal()')
    await verify(db, markers)
    return [target.file, after.file]
  })
  for (let attempt = 0; attempt < 75 && !segments.every((file) => existsSync(join(archive, file))); attempt++)
    await setTimeout(200)
  assert(
    segments.every((file) => existsSync(join(archive, file))),
    'archive did not receive target and later WAL',
  )

  writeFileSync(join(restored, 'recovery.signal'), '', { mode: 0o600 })
  appendFileSync(
    join(restored, 'postgresql.auto.conf'),
    `
archive_mode = off
hot_standby = off
restore_command = 'cp "../wal/%f" "%p"'
recovery_target_name = 'cdq_phase14'
recovery_target_action = promote
`,
  )
  step = 'restore startup'
  const startedAt = performance.now()
  start(restored, restoredPort)
  step = 'restore verification'
  await waitForRestore(async (db) => {
    const {
      rows: [state],
    } = await db.query(
      'SELECT pg_is_in_recovery() AS recovery,(SELECT count(*)::int FROM admin_schema_versions) AS migrations',
    )
    assert.deepEqual(state, { recovery: false, migrations: 11 })
    await verify(db, markers.slice(0, 2))
    await assert.rejects(
      db.query("UPDATE admin_audit_events SET outcome='failure' WHERE request_id=$1", [markers[1]]),
      { code: '42501' },
    )
  })
  await connect('postgres', (db) => verify(db, markers))
  console.log(
    `PostgreSQL 16 PITR passed in ${Math.round(performance.now() - startedAt)} ms: base and pre-target business/audit pairs restored, post-target pair absent, source intact`,
  )
} catch (e) {
  console.error('PG16 rehearsal failed at ' + step + ' (' + (e.code || e.name) + ')')
  for (const log of [data + '.log', restored + '.log']) {
    if (existsSync(log)) console.error(readFileSync(log, 'utf8').trimEnd().split('\n').slice(-12).join('\n'))
  }
  process.exitCode = 1
} finally {
  try {
    stop(restored)
  } finally {
    stop(data)
  }
  rmSync(work, { recursive: true, force: true })
}
