import type { EntityManager } from 'typeorm'
import { CoreError, paginate, type Page, type Query } from './policy'
import { canReadV3Projection } from './v3-projection'

export const reconciliationDifferencesView = 'cdq_admin_reconciliation.active_differences'

export const canReadReconciliationDifferences = (tx: EntityManager) =>
  canReadV3Projection(tx, 'cdq_admin_reconciliation', reconciliationDifferencesView)

export async function readV3Reconciliation(
  tx: EntityManager,
  statements: string,
  q: Query,
  owner?: { id: string; rootCode: string },
): Promise<Page> {
  const statementArgs = owner ? [owner.id] : []
  if (!(await canReadReconciliationDifferences(tx))) return paginate(tx, statements, statementArgs, q)
  const page = await paginate(
    tx,
    `SELECT s.*,NULL::text AS "发款方",NULL::int AS "档期数",
    NULL::text AS "申报金额",NULL::text AS "差异金额",NULL::text AS "差异原因",NULL::text AS "来源"
    FROM (${statements}) s
    UNION ALL SELECT id,created_at,root_id,month,currency,'discrepancy',
      receivable::text,received::text,outstanding::text,adjusted::text,NULL,payer_id,payer_name,entry_count,
      actual::text,variance::text,reason,'V3 原生差异'
    FROM ${reconciliationDifferencesView}${owner ? ' WHERE root_id=$2' : ''}`,
    owner ? [owner.id, owner.rootCode] : [],
    q,
  )
  return {
    ...page,
    rows: page.rows.map(({ 发款方, 档期数, 申报金额, 差异金额, 差异原因, 来源, ...row }) =>
      来源 ? { ...row, 发款方, 档期数, 申报金额, 差异金额, 差异原因, 来源 } : row,
    ),
  }
}

export async function readV3DifferenceSettlements(
  tx: EntityManager,
  settlements: string,
  q: Query,
): Promise<Page> {
  if (!(await canReadReconciliationDifferences(tx)))
    throw new CoreError(503, '当前 V3 库尚未启用对账差异投影')
  const [difference] = await tx.query(
    `SELECT schedule_ids FROM ${reconciliationDifferencesView} WHERE id=$1`,
    [q.differenceId],
  )
  if (!difference) throw new CoreError(409, '该差异已更新或已离开当前分组，请返回对账页刷新')
  return paginate(
    tx,
    `SELECT * FROM (${settlements}) s WHERE s.id=ANY($1::uuid[])`,
    [difference.schedule_ids],
    q,
  )
}
