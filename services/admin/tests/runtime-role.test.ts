import { expect, test } from 'vitest'
import { startTest } from './support'

test('the Admin runtime cannot alter its schema, immutable approvals, audit, or finance journal', async () => {
  const t = await startTest(true)
  try {
    const [role] = await t.runtime.query(`SELECT current_user AS account, rolsuper, rolcreaterole,
      rolcreatedb, rolreplication, rolbypassrls, has_schema_privilege(current_user,'public','CREATE') AS can_create
      FROM pg_roles WHERE rolname=current_user`)
    expect(role).toEqual({
      account: 'cdq_admin_runtime',
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      rolbypassrls: false,
      can_create: false,
    })
    for (const sql of [
      'CREATE TABLE public.denied (id int)',
      'ALTER TABLE admin_audit_events DISABLE TRIGGER ALL',
      'DELETE FROM admin_audit_events WHERE false',
      'DELETE FROM admin_approval_decisions WHERE false',
      'UPDATE admin_schema_versions SET digest=digest WHERE false',
      'UPDATE reconciliation_statements SET status=status WHERE false',
      'UPDATE settlement_adjustments SET amount=amount WHERE false',
      'UPDATE transactions SET amount=amount WHERE false',
      'TRUNCATE payment_records',
      'SELECT identifier_encrypted FROM user_identity_credentials WHERE false',
    ]) {
      await expect(t.runtime.query(sql)).rejects.toMatchObject({ code: '42501' })
    }
    const migrations = await t.runtime.query('SELECT name FROM admin_schema_versions')
    expect(migrations).toHaveLength(21)
    expect(migrations).toContainEqual({ name: '09-maintenance-policy.up.sql' })
    expect(migrations).toContainEqual({ name: '11-social-auth.up.sql' })
    expect(migrations).toContainEqual({ name: '12-v3-tickets.up.sql' })
    expect(migrations).toContainEqual({ name: '13-v3-agent-audience.up.sql' })
    expect(migrations).toContainEqual({ name: '14-admin-smtp.up.sql' })
    expect(migrations).toContainEqual({ name: '15-admin-password-sessions.up.sql' })
    expect(migrations).toContainEqual({ name: '16-app-share-covers.up.sql' })
    expect(migrations).toContainEqual({ name: '17-ticket-feedback-fields.up.sql' })
    expect(migrations).toContainEqual({ name: '18-mac-client-config.up.sql' })
    expect(migrations).toContainEqual({ name: '19-admin-sms.up.sql' })
    expect(migrations).toContainEqual({ name: '20-ticket-attachments.up.sql' })
    await expect(
      t.runtime.query('UPDATE maintenance_windows SET notice=notice WHERE false'),
    ).rejects.toMatchObject({ code: '42501' })
  } finally {
    await t.close()
  }
}, 90_000)
