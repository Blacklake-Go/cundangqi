import { z } from 'zod'
import type { DataSource } from 'typeorm'

export type V3Writer = { db: DataSource; sourceId: string }

export async function validateV3Writer(
  db: DataSource,
  reader: DataSource,
  scope: 'session' | 'finance',
  functions: string[],
): Promise<V3Writer> {
  const schema = 'cdq_admin_' + scope
  const [role] = await db.query(
    `SELECT EXISTS (
    SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=current_user AND r.rolname=$1
    AND NOT (r.rolsuper OR r.rolreplication OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid)
  ) AND current_setting('transaction_read_only')='off'
  AND NOT has_schema_privilege('public','CREATE') AND NOT has_schema_privilege($2,'CREATE')
  AND NOT EXISTS (SELECT FROM unnest($3::text[]) f WHERE NOT has_function_privilege(f,'EXECUTE'))
  AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('public','cdq_admin_session','cdq_admin_finance')
      AND (n.nspname,c.relname)<>($2,'source')
      AND c.relkind IN ('r','p','v','m','f') AND (
        has_any_column_privilege(c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(c.oid,'DELETE,TRUNCATE,TRIGGER')
      )
  ) AS valid`,
    ['cdq_v3_' + scope + '_operator', schema, functions],
  )
  if (!role.valid) throw Error('V3 ' + scope + ' operator requires restricted grants')
  const [[writeSource], [readSource]] = await Promise.all(
    [db, reader].map((connection) =>
      connection.query(`SELECT source_id FROM ${schema}.source
      WHERE NOT has_any_column_privilege('${schema}.source','INSERT,UPDATE,REFERENCES')
      AND NOT has_table_privilege('${schema}.source','DELETE,TRUNCATE,TRIGGER')`),
    ),
  )
  const sourceId = z.uuid().parse(writeSource?.source_id)
  if (sourceId !== readSource?.source_id)
    throw Error('V3 ' + scope + ' writer does not match the read source')
  return { db, sourceId }
}
