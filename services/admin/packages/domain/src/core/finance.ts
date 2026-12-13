import { adjustedBalance } from '@cundangqi/money'
import type { EntityManager } from 'typeorm'
import { CoreError } from './policy'

export const validPayment = `p JOIN transactions t ON (t.id,t.user_id)=(p.transaction_id,p.user_id)
  AND t.type='income' AND t.reversed_at IS NULL AND t.reversed_transaction_id IS NULL
  AND (t.amount,t.currency,t.schedule_id)=(p.amount,p.currency,p.schedule_id)
  AND NOT EXISTS (SELECT FROM transactions x WHERE x.reversed_transaction_id=t.id)`

// Aggregate each fact exactly once. In particular do not join 1:N receipts to a settlement total.
export const financeSummarySql = `WITH facts AS (
  SELECT user_id,currency,quote_amount AS quote,0 AS due,0 AS received,0 AS balance,0 AS adjustment,0 AS expense
    FROM schedules WHERE deleted_at IS NULL AND status<>'cancelled' AND quote_amount IS NOT NULL
  UNION ALL SELECT user_id,currency,0,receivable_amount,0,outstanding_amount,approved_adjustment_amount,0
    FROM settlements WHERE status<>'cancelled'
  UNION ALL SELECT p.user_id,p.currency,0,0,p.amount,0,0,0 FROM payment_records ${validPayment}
  UNION ALL SELECT user_id,currency,0,0,0,0,0,amount FROM transactions t
    WHERE type='expense' AND reversed_at IS NULL AND reversed_transaction_id IS NULL
    AND NOT EXISTS (SELECT FROM transactions x WHERE x.reversed_transaction_id=t.id)
) SELECT currency AS id,currency AS "币种",sum(quote)::text AS "合作总报价",sum(due)::text AS "应收金额",
  sum(received)::text AS "实际到账",sum(balance)::text AS "待收款",sum(adjustment)::text AS "已确认差额调整",
  sum(expense)::text AS "总支出",(sum(received)-sum(expense))::text AS "净现金流"
  FROM facts WHERE ($1::uuid IS NULL OR user_id=$1) GROUP BY currency`

export const financeLists: Record<string, string> = {
  'ADMIN-FIN-002': `SELECT t.id,t.occurred_at AS _order,u.root_code AS "用户",t.type AS "类型",t.amount::text AS "金额",
    t.currency AS "币种",t.category AS "分类",t.schedule_id AS "关联档期",t.occurred_at AS "发生日期",
    t.source_type AS "来源",t.reversed_at AS "冲正时间",g.approval_id AS "下载任务ID",g.expires_at AS "授权截止"
    FROM transactions t JOIN users u ON u.id=t.user_id
    LEFT JOIN LATERAL (SELECT approval_id,expires_at FROM admin_finance_export_grants
       WHERE admin_id=$1 AND t.id=ANY(transaction_ids) AND revoked_at IS NULL AND used_at IS NULL
       AND expires_at>now() ORDER BY expires_at DESC LIMIT 1) g ON true`,
  'ADMIN-FIN-003': `SELECT p.id,p.paid_at AS _order,u.root_code AS "用户",p.schedule_id AS "档期",p.stage AS "款项阶段",
    p.amount::text AS "到账金额",p.currency AS "币种",p.paid_at AS "到账日期",CASE WHEN p.payment_method ~ '^[a-zA-Z_]{1,32}$' THEN p.payment_method ELSE '***' END AS "收款方式" ,
    p.transaction_id AS "关联流水" FROM payment_records ${validPayment} JOIN users u ON u.id=p.user_id`,
  'ADMIN-FIN-004': `SELECT s.id,s.updated_at AS _order,s.schedule_id AS "档期",u.root_code AS "用户",
    CASE WHEN a.currency=s.currency THEN a.quote_amount::text END AS "档期报价",s.receivable_amount::text AS "应收金额",
    s.received_amount::text AS "已收金额",s.approved_adjustment_amount::text AS "已确认差额调整",
    s.outstanding_amount::text AS "待收金额",s.currency AS "币种",s.status AS "状态",s.due_at AS "约定结算日期",
    to_char(a.start_at AT TIME ZONE coalesce(p.timezone,a.timezone),'YYYY-MM') AS "档期月份",
    (SELECT jsonb_agg(jsonb_build_object('发款方ID',id,'名称',left(name,1)||'***') ORDER BY id)
       FROM payers WHERE user_id=s.user_id) AS "同户发款方"
    FROM settlements s JOIN schedules a ON a.id=s.schedule_id JOIN users u ON u.id=s.user_id LEFT JOIN user_profiles p ON p.user_id=s.user_id`,
  'ADMIN-FIN-005': `SELECT s.id,s.period_start AS _order,u.root_code AS "用户",s.period_start AS "开始日期",s.period_end AS "结束日期",
    s.status AS "状态",s.receivable_total::text AS "应收金额",s.received_total::text AS "已收金额",
    s.outstanding_total::text AS "待收金额",s.approved_adjustment_total::text AS "已批准调整",s.currency AS "币种",
    s.snapshot_version AS "快照版本",s.payer_id AS "发款方ID",m.digest AS "快照哈希",
    CASE WHEN m.statement_id IS NOT NULL THEN s.immutable_snapshot->'items' END AS "对账行",
    CASE WHEN m.statement_id IS NOT NULL THEN s.immutable_snapshot->>'discrepancies' END AS "差异笔数"
    FROM reconciliation_statements s JOIN users u ON u.id=s.user_id LEFT JOIN admin_monthly_snapshots m ON m.statement_id=s.id`,
  'ADMIN-FIN-006': `SELECT a.id,a.created_at AS _order,a.resource_id AS "结算单",a.payload->>'amount' AS "调整金额",
    a.payload->>'direction' AS "方向",a.payload->>'currency' AS "币种",a.created_at AS "发起时间",a.status AS "状态",
    a.requester_id AS "发起人",d.reviewer_id AS "审核人"
    FROM admin_approval_requests a LEFT JOIN admin_approval_decisions d ON d.approval_id=a.id
    WHERE module='finance' AND action='adjust' AND a.payload->>'financeSource' IS NOT DISTINCT FROM $1::text`,
}

export async function adjustSettlement(
  tx: EntityManager,
  id: string,
  amount: string,
  direction: 'deduction' | 'addition',
  decision?: { approvalId: string; currency: string; version: string },
) {
  const [s] = await tx.query(
    `SELECT currency,outstanding_amount,approved_adjustment_amount,updated_at::text AS version FROM settlements
    WHERE id=$1 AND status<>'cancelled' FOR UPDATE`,
    [id],
  )
  if (!s) throw new CoreError(404, '结算不存在或已取消')
  if (decision && (s.currency !== decision.currency || decision.version !== s.version))
    throw new CoreError(409, '结算已变更，请重新核对')
  let next
  try {
    next = adjustedBalance(s.outstanding_amount, s.approved_adjustment_amount, amount, direction)
  } catch (err) {
    if (err instanceof RangeError) throw new CoreError(422, err.message)
    throw err
  }
  if (!decision) return { currency: s.currency, version: s.version }
  await tx.query(
    `INSERT INTO settlement_adjustments(approval_id,settlement_id,amount,direction,currency)
    VALUES ($1,$2,$3,$4,$5)`,
    [decision.approvalId, id, amount, direction, s.currency],
  )
  await tx.query(
    `UPDATE settlements SET outstanding_amount=$2,approved_adjustment_amount=$3,updated_at=clock_timestamp(),
    status=CASE WHEN $2::numeric=0 THEN 'paid' WHEN received_amount>0 THEN 'partial'
    WHEN due_at<now() THEN 'overdue' ELSE 'unpaid' END WHERE id=$1`,
    [id, next.outstanding, next.approved],
  )
  return { currency: s.currency, ...next }
}
