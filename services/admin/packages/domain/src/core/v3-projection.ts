import type { EntityManager } from 'typeorm'

export async function canReadV3Projection(tx: EntityManager, schema: string, view: string) {
  const [capability] = await tx.query(
    `SELECT CASE WHEN has_schema_privilege(to_regnamespace($1),'USAGE')
      THEN has_table_privilege(to_regclass($2),'SELECT') ELSE false END AS available`,
    [schema, view],
  )
  return capability.available === true
}
