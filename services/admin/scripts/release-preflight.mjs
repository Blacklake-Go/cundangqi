import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import pg from 'pg'

export function readReleaseConfig(env) {
  function url(key, condition) {
    let value
    try {
      value = new URL(env[key])
    } catch {
      throw Error(key + ' 无效')
    }
    if (!condition(value)) throw Error(key + ' 不符合发布配置')
    return value
  }
  const loopback = (host) => ['127.0.0.1', 'localhost', '[::1]'].includes(host)
  const origin = url(
    'ADMIN_ORIGIN',
    (u) =>
      u.protocol === 'https:' &&
      !loopback(u.hostname) &&
      u.hostname.includes('.') &&
      !u.username &&
      !u.password &&
      u.pathname === '/' &&
      !u.search &&
      !u.hash &&
      env.ADMIN_ORIGIN === u.origin,
  )
  const port = Number(env.PORT ?? '4100')
  if (!Number.isInteger(port) || port <= 0 || port >= 65536) throw Error('PORT 无效')
  url(
    'ADMIN_API_URL',
    (u) =>
      u.protocol === 'http:' &&
      u.hostname === '127.0.0.1' &&
      Number(u.port || 80) === port &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      u.pathname === '/' &&
      env.ADMIN_API_URL === u.origin,
  )
  const database = url(
    'DATABASE_URL',
    (u) =>
      ['postgresql:', 'postgres:'].includes(u.protocol) &&
      u.username === 'cdq_admin_runtime' &&
      !!u.password &&
      !!u.hostname &&
      u.pathname.length > 1 &&
      !u.hash &&
      (loopback(u.hostname) || u.searchParams.get('sslmode') === 'verify-full'),
  )
  if (!/^[a-f\d]{64}$/i.test(env.ADMIN_MFA_KEY ?? '') || /^(.)\1+$/.test(env.ADMIN_MFA_KEY))
    throw Error('ADMIN_MFA_KEY 必须是独立生成并持久托管的 32 字节密钥')
  if (!['STAGING', 'PROD'].includes(env.NEXT_PUBLIC_ADMIN_ENV))
    throw Error('NEXT_PUBLIC_ADMIN_ENV 必须明确选择 STAGING 或 PROD')
  if (!!env.ADMIN_MAIL_URL !== !!env.ADMIN_MAIL_TOKEN) throw Error('邮件网关与凭据必须同时提供')
  if (env.ADMIN_MAIL_URL) url('ADMIN_MAIL_URL', (u) => u.protocol === 'https:' && !u.username && !u.password)
  const smtpAny = Boolean(
    env.ADMIN_SMTP_HOST || env.ADMIN_SMTP_USERNAME || env.ADMIN_SMTP_PASSWORD || env.ADMIN_SMTP_FROM_EMAIL,
  )
  if (smtpAny) {
    if (!env.ADMIN_SMTP_HOST || !env.ADMIN_SMTP_USERNAME || !env.ADMIN_SMTP_PASSWORD) {
      throw Error('SMTP 主机、用户名和密码必须同时提供')
    }
    const smtpPort = Number(env.ADMIN_SMTP_PORT || '465')
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
      throw Error('ADMIN_SMTP_PORT 必须为有效端口')
    }
    const enc = String(env.ADMIN_SMTP_ENCRYPTION || 'tls').toLowerCase()
    if (!['tls', 'starttls'].includes(enc)) {
      throw Error('生产环境 ADMIN_SMTP_ENCRYPTION 必须为 tls 或 starttls')
    }
  }
  return { origin: origin.origin, database: database.href }
}

const protectedTables = [
  'admin_schema_versions',
  'admin_audit_events',
  'admin_approval_decisions',
  'admin_system_changes',
  'admin_monthly_snapshots',
  'transactions',
  'payment_records',
  'reconciliation_statements',
  'reconciliation_items',
  'reconciliation_audit_logs',
  'settlement_adjustments',
  'maintenance_windows',
  'agent_call_logs',
]

export async function auditReleaseDatabase(client) {
  await client.query('BEGIN READ ONLY')
  try {
    await client.query("SET LOCAL statement_timeout='5s'")
    await client.query('SET LOCAL search_path=pg_catalog,public')
    const {
      rows: [account],
    } = await client.query(`SELECT current_user account, rolsuper, rolcreatedb, rolcreaterole,
      rolreplication, rolbypassrls, has_schema_privilege(current_user,'public','CREATE') AS schema_create,
      EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) AS has_membership,
      EXISTS(SELECT 1 FROM pg_database WHERE datname=current_database() AND datdba=r.oid)
        OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='public' AND nspowner=r.oid)
        OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relowner=r.oid) AS owns_database_objects
      FROM pg_roles r WHERE rolname=current_user`)
    if (
      account.account !== 'cdq_admin_runtime' ||
      Object.entries(account).some(([k, v]) => k !== 'account' && v)
    )
      throw Error('数据库运行角色拥有过多权限或身份不匹配')

    const {
      rows: [grants],
    } = await client.query(
      `SELECT bool_or(
      has_any_column_privilege(current_user,'public.'||name,'UPDATE')
      OR has_table_privilege(current_user,'public.'||name,'DELETE')
      OR has_table_privilege(current_user,'public.'||name,'TRUNCATE')
    ) AS can_rewrite FROM unnest($1::text[]) AS t(name)`,
      [protectedTables],
    )
    const {
      rows: [access],
    } = await client.query(`SELECT
      has_table_privilege(current_user,'public.admin_audit_events','INSERT') AS can_audit,
      has_any_column_privilege(current_user,'public.admin_schema_versions','INSERT')
        OR has_any_column_privilege(current_user,'public.transactions','INSERT')
        OR has_any_column_privilege(current_user,'public.payment_records','INSERT') AS can_create_history,
      has_column_privilege(current_user,'public.user_identity_credentials','identifier_encrypted','SELECT')
        OR has_column_privilege(current_user,'public.user_identity_credentials','identifier_lookup_hash','SELECT') AS reads_identity_material`)
    if (
      grants.can_rewrite ||
      access.can_create_history ||
      access.reads_identity_material ||
      !access.can_audit
    )
      throw Error('审计、业务账本或身份字段权限不符合要求')

    const files = readdirSync('database')
      .filter((n) => n.endsWith('.up.sql'))
      .sort()
    const { rows } = await client.query('SELECT name,digest FROM public.admin_schema_versions ORDER BY name')
    if (
      files.length !== rows.length ||
      files.some(
        (name, i) =>
          name !== rows[i].name ||
          createHash('sha256')
            .update(readFileSync('database/' + name))
            .digest('hex') !== rows[i].digest,
      )
    )
      throw Error('已应用迁移与候选版本不一致')

    const {
      rows: [reviewers],
    } = await client.query(`SELECT count(DISTINCT u.id)::int AS total
      FROM public.admin_users u
      JOIN public.admin_user_roles r ON r.admin_id=u.id AND r.role='role_super_admin'
      JOIN public.admin_mfa_credentials m ON m.admin_id=u.id
      JOIN public.admin_credentials c ON c.admin_id=u.id
      WHERE u.status='active'`)
    return { migrations: files.length, enrolledReviewers: reviewers.total }
  } finally {
    await client.query('ROLLBACK')
  }
}

async function main() {
  const { database } = readReleaseConfig(process.env)
  if (process.argv.includes('--config-only')) {
    console.log('PASS release configuration shape')
    return
  }
  const client = new pg.Client({ connectionString: database, connectionTimeoutMillis: 5000 })
  try {
    await client.connect()
    const result = await auditReleaseDatabase(client)
    console.log('PASS runtime grants and migration checksums (' + result.migrations + ' migrations)')
    if (result.enrolledReviewers < 2) throw Error('双人复核尚无两名已登记 MFA 的可用管理员')
    console.log('PASS two active MFA-enrolled reviewers')
  } finally {
    await client.end()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('发布预检未通过', error.code ?? (error.constructor === Error ? error.message : error.name))
    process.exitCode = 1
  })
}
