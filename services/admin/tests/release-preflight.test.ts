import { randomBytes } from 'node:crypto'
import { expect, test } from 'vitest'
import { auditReleaseDatabase, readReleaseConfig } from '../scripts/release-preflight.mjs'
import { startTest } from './support'

const environment = () => ({
  ADMIN_ORIGIN: 'https://admin.example.invalid',
  ADMIN_API_URL: 'http://127.0.0.1:4100',
  NEXT_PUBLIC_ADMIN_ENV: 'STAGING',
  ADMIN_MFA_KEY: randomBytes(32).toString('hex'),
  DATABASE_URL: new URL(
    'postgresql://cdq_admin_runtime:' +
      randomBytes(32).toString('hex') +
      '@db.example.invalid/cundangqi?sslmode=verify-full',
  ).href,
})

test('release configuration rejects unsafe origins, API ingress and database connections', () => {
  const env = environment()
  expect(readReleaseConfig(env).origin).toBe(env.ADMIN_ORIGIN)
  for (const invalid of [
    { ADMIN_ORIGIN: 'http://admin.example.invalid' },
    { ADMIN_ORIGIN: 'https://admin.example.invalid/' },
    { ADMIN_API_URL: 'http://localhost:4100' },
    { ADMIN_API_URL: 'http://127.0.0.1:4200' },
    { PORT: '70000' },
    { NEXT_PUBLIC_ADMIN_ENV: 'DEV' },
    { ADMIN_MFA_KEY: '0'.repeat(64) },
    { DATABASE_URL: env.DATABASE_URL.replace('verify-full', 'require') },
    { DATABASE_URL: env.DATABASE_URL.replace('cdq_admin_runtime', 'postgres') },
    { ADMIN_MAIL_TOKEN: randomBytes(24).toString('hex') },
  ]) {
    expect(() => readReleaseConfig({ ...env, ...invalid })).toThrow()
  }
})

test('read-only release database audit detects a stronger grant and a checksum mismatch', async () => {
  const t = await startTest(true)
  const connection = t.runtime.createQueryRunner()
  const owner = t.db.createQueryRunner()
  const audit = (runner: typeof connection) =>
    auditReleaseDatabase({
      query: async (text: string, args?: unknown[]) => ({ rows: await runner.query(text, args) }),
    })
  try {
    await connection.connect()
    await owner.connect()
    await expect(audit(connection)).resolves.toEqual({ migrations: 16, enrolledReviewers: 0 })
    await expect(audit(owner)).rejects.toThrow('权限')
    await t.db.query('GRANT UPDATE (amount) ON public.transactions TO cdq_admin_runtime')
    await expect(audit(connection)).rejects.toThrow('账本')
    await t.db.query('REVOKE UPDATE (amount) ON public.transactions FROM cdq_admin_runtime')
    await t.db.query(
      'GRANT SELECT (identifier_lookup_hash) ON public.user_identity_credentials TO cdq_admin_runtime',
    )
    await expect(audit(connection)).rejects.toThrow('身份字段')
    await t.db.query(
      'REVOKE SELECT (identifier_lookup_hash) ON public.user_identity_credentials FROM cdq_admin_runtime',
    )
    await t.db.query("UPDATE admin_schema_versions SET digest=repeat('0',64) WHERE name='00-baseline.up.sql'")
    await expect(audit(connection)).rejects.toThrow('迁移')
  } finally {
    await Promise.all([connection.release(), owner.release()])
    await t.close()
  }
}, 90_000)
