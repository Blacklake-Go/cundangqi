import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { cluster, migrate } from './database.mjs'

if (!process.env.CDQ_V3_ROOT) throw Error('Set CDQ_V3_ROOT to the local V3 source checkout')
const v3Root = resolve(process.env.CDQ_V3_ROOT)
const { migrate: migrateV3 } = await import(pathToFileURL(resolve(v3Root, 'scripts/database.mjs')))
const tables = [
  'users',
  'user_profiles',
  'user_channel_accounts',
  'user_identity_credentials',
  'user_installations',
  'user_sessions',
  'refresh_tokens',
  'user_identity_events',
  'user_security_events',
  'user_merge_records',
  'schedules',
  'schedule_status_history',
  'schedule_status_logs',
  'todos',
  'tasks',
  'clients',
  'client_contacts',
  'business_followups',
  'followup_logs',
  'business_followup_logs',
  'transactions',
  'transaction_reversals',
  'payment_records',
  'settlements',
  'settlement_records',
  'reconciliation_statements',
  'reconciliation_items',
  'portfolio_assets',
  'user_professional_profiles',
  'privacy_requests',
  'user_data_requests',
  'admin_sessions',
]

async function catalogue(client, ledger) {
  await client.query('BEGIN READ ONLY')
  try {
    const {
      rows: [server],
    } = await client.query(`SELECT current_setting('server_version') AS version,
      current_setting('transaction_read_only') AS read_only`)
    const { rows: migrations } = await client.query(`SELECT name,digest FROM ${ledger} ORDER BY name`)
    const { rows: relations } = await client.query(
      `SELECT c.relname AS name,c.relkind AS kind,
        CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,true) END AS view,
        coalesce((SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
            'required',a.attnotnull,'defaultOrExpression',pg_get_expr(d.adbin,d.adrelid),'generated',a.attgenerated<>'')
            ORDER BY a.attnum) FROM pg_attribute a
          LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
          WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'[]'::jsonb) AS columns,
        ARRAY(SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid=c.oid ORDER BY conname) AS constraints,
        ARRAY(SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indrelid=c.oid ORDER BY indexrelid) AS indexes,
        ARRAY(SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal ORDER BY tgname) AS triggers
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1)
      ORDER BY c.relname`,
      [tables],
    )
    await client.query('COMMIT')
    return { server, migrations, relations }
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  }
}

const tmp = await cluster()
const admin = new pg.Client({ connectionString: tmp.url })
const v3Url = new URL(tmp.url)
v3Url.pathname = '/isolated_v3'
const v3 = new pg.Client({ connectionString: v3Url.href })
try {
  await admin.connect()
  await admin.query('CREATE DATABASE isolated_v3')
  await v3.connect()
  const cwd = process.cwd()
  try {
    process.chdir(v3Root)
    await migrateV3(v3Url.href)
    await migrateV3(v3Url.href)
    await assert.rejects(migrateV3(tmp.url), /requires reviewed baseline adoption/)
  } finally {
    process.chdir(cwd)
  }
  await assert.rejects(migrate(v3Url.href), /requires reviewed baseline adoption/)
  for (const [client, foreignLedger] of [
    [admin, 'schema_versions'],
    [v3, 'admin_schema_versions'],
  ]) {
    const {
      rows: [row],
    } = await client.query('SELECT to_regclass($1) ledger', [foreignLedger])
    assert.equal(row.ledger, null)
  }
  const [adminSchema, v3Schema] = await Promise.all([
    catalogue(admin, 'admin_schema_versions'),
    catalogue(v3, 'schema_versions'),
  ])
  const byName = new Map(v3Schema.relations.map((item) => [item.name, item]))
  assert(byName.has('user_sessions') && byName.has('todos') && !byName.has('refresh_tokens'))
  assert.equal(byName.get('settlement_records')?.kind, 'v')
  assert(byName.get('transactions')?.triggers.some((definition) => definition.includes('TRUNCATE')))
  const summary = {
    adminOnly: adminSchema.relations.map((r) => r.name).filter((name) => !byName.has(name)),
    v3Only: v3Schema.relations
      .map((r) => r.name)
      .filter((name) => !adminSchema.relations.some((r) => r.name === name)),
  }
  console.log(
    JSON.stringify(
      {
        scope:
          'Disposable PostgreSQL cluster. Two native migration histories; both cross-adoptions rejected; catalogues read-only.',
        summary,
        admin: adminSchema,
        v3: v3Schema,
      },
      null,
      2,
    ),
  )
} finally {
  await Promise.allSettled([admin.end(), v3.end()])
  await tmp.stop()
}
