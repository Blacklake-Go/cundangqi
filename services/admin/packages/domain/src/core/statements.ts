import type { EntityManager } from 'typeorm'
import { validPayment } from './finance'
import { CoreError } from './policy'

type Selection = { ids: string[]; payerId: string; month: string }

async function monthlyFacts(tx: EntityManager, input: Selection) {
  const { ids, payerId, month } = input
  // The client is not the payer. Only the explicit selection and owner FK establish scope.
  const locked = await tx.query(
    `SELECT s.id FROM settlements s
    JOIN schedules a ON (a.id,a.user_id)=(s.schedule_id,s.user_id)
    JOIN payers b ON b.id=$2 AND b.user_id=s.user_id
    WHERE s.id=ANY($1::uuid[]) AND a.deleted_at IS NULL AND a.status<>'cancelled'
      AND s.status<>'cancelled' AND a.currency=s.currency AND s.currency ~ '^[A-Z]{3}$'
    ORDER BY s.id FOR UPDATE OF s,a,b`,
    [ids, payerId],
  )
  if (locked.length !== ids.length) throw new CoreError(409, '结算单、发款方或账户范围不一致')

  const [draft] = await tx.query(
    `WITH lines AS (
    SELECT s.user_id,s.id AS settlement_id,s.schedule_id,s.currency,s.receivable_amount,s.approved_adjustment_amount,
      s.outstanding_amount,a.start_at AT TIME ZONE 'UTC' AS start_utc, coalesce(u.timezone,a.timezone) AS zone,
      sp.billing_mode,sp.unit_rate,sp.units,coalesce(pay.cash,0.00) AS cash,pay.receipts
    FROM settlements s JOIN schedules a ON a.id=s.schedule_id
    LEFT JOIN user_profiles u ON u.user_id=s.user_id LEFT JOIN schedule_pricing sp ON sp.schedule_id=s.schedule_id
    CROSS JOIN LATERAL (
      SELECT sum(p.amount) AS cash,jsonb_agg(p.id ORDER BY p.id) AS receipts
      FROM payment_records ${validPayment}
      WHERE p.user_id=s.user_id AND p.schedule_id=s.schedule_id AND p.currency=s.currency
    ) pay
    WHERE s.id=ANY($1::uuid[]) AND (sp.id IS NULL OR sp.currency=s.currency)
      AND to_char(a.start_at AT TIME ZONE coalesce(u.timezone,a.timezone),'YYYY-MM')=$3
      AND coalesce(pay.cash,0)=s.received_amount
  ), totals AS (
    SELECT user_id,currency,zone,count(*)::int AS size,
      sum(receivable_amount)::text AS due,sum(cash)::text AS received,
      sum(approved_adjustment_amount)::text AS adjustment,sum(outstanding_amount)::text AS outstanding,
      count(*) FILTER(WHERE outstanding_amount<>0)::int AS discrepancies,
      jsonb_agg(jsonb_build_object('settlement_id',settlement_id,'schedule_id',schedule_id,
        'start_utc',start_utc,'billing_mode',billing_mode,'unit_rate',unit_rate::text,'units',units::text,
        'receivable',receivable_amount::text,'received',cash::text,'receipts',coalesce(receipts,'[]'),
        'adjustment',approved_adjustment_amount::text,'outstanding',outstanding_amount::text)
        ORDER BY settlement_id) AS items
    FROM lines GROUP BY user_id,currency,zone HAVING count(*)=cardinality($1::uuid[])
  ), body AS (
    SELECT to_jsonb(totals)||jsonb_build_object('payer_id',$2::uuid,'month',$3::text) AS snapshot
      FROM totals WHERE abs(due::numeric)<1e16 AND abs(received::numeric)<1e16
        AND abs(adjustment::numeric)<1e16 AND abs(outstanding::numeric)<1e16
  ) SELECT snapshot,encode(sha256(convert_to(snapshot::text,'UTF8')),'hex') AS digest FROM body`,
    [ids, payerId, month],
  )
  if (!draft) throw new CoreError(409, '核查档期月份、时区、币种、金额上限和到账凭证')
  return draft
}

export async function prepareStatement(tx: EntityManager, input: Selection) {
  const { snapshot, digest } = await monthlyFacts(tx, input)
  const { size, currency, due, received, adjustment, outstanding, discrepancies, zone } = snapshot
  return {
    ids: input.ids,
    month: input.month,
    payerId: input.payerId,
    digest,
    size,
    currency,
    due,
    received,
    adjustment,
    outstanding,
    discrepancies,
    zone,
  }
}

export async function createStatement(
  tx: EntityManager,
  input: Selection,
  approvalId: string,
  expectedDigest: string,
) {
  const { snapshot, digest } = await monthlyFacts(tx, input)
  if (expectedDigest !== digest) throw new CoreError(409, '对账数据已变更，需重新复核')
  const [header] = await tx.query(
    `WITH source AS (SELECT $1::jsonb AS s,($2||'-01')::date AS start_date)
    INSERT INTO reconciliation_statements(user_id,payer_id,period_start,period_end,currency,status,receivable_total,
      received_total,approved_adjustment_total,outstanding_total,snapshot_version,immutable_snapshot)
    SELECT (s->>'user_id')::uuid,(s->>'payer_id')::uuid,start_date,(start_date+interval '1 month')::date-1,s->>'currency',
      CASE WHEN (s->>'discrepancies')::int>0 THEN 'discrepancy' ELSE 'reviewing' END,
      (s->>'due')::numeric,(s->>'received')::numeric,(s->>'adjustment')::numeric,(s->>'outstanding')::numeric,
      (SELECT coalesce(max(snapshot_version),0)+1 FROM reconciliation_statements WHERE user_id=(s->>'user_id')::uuid
        AND payer_id=(s->>'payer_id')::uuid AND period_start=start_date AND currency=s->>'currency'),s
    FROM source RETURNING id,snapshot_version,status`,
    [snapshot, input.month],
  )
  await tx.query(
    `INSERT INTO reconciliation_items(user_id,statement_id,schedule_id,item_snapshot,billing_mode,
      units,unit_rate,receivable_amount,received_amount,difference_amount)
    SELECT user_id,id,(line->>'schedule_id')::uuid,line,line->>'billing_mode',
      (line->>'units')::numeric,(line->>'unit_rate')::numeric,(line->>'receivable')::numeric,
      (line->>'received')::numeric,(line->>'outstanding')::numeric
    FROM reconciliation_statements CROSS JOIN LATERAL jsonb_array_elements(immutable_snapshot->'items') line
    WHERE id=$1`,
    [header.id],
  )
  await tx.query(`INSERT INTO admin_monthly_snapshots(statement_id,approval_id,digest) VALUES ($1,$2,$3)`, [
    header.id,
    approvalId,
    digest,
  ])
  await tx.query(
    `INSERT INTO reconciliation_audit_logs(user_id,statement_id,action,after_snapshot)
    VALUES($1,$2,'admin.monthly_snapshot',$3)`,
    [snapshot.user_id, header.id, { approvalId, digest }],
  )
  return { ...header, digest }
}

export async function financialExportSelection(tx: EntityManager, ids: string[]) {
  const [scope] = await tx.query(
    `SELECT count(*)::int AS size,array_agg(DISTINCT currency ORDER BY currency) AS currencies,
    count(DISTINCT user_id)::int AS accounts FROM transactions WHERE id=ANY($1::uuid[])`,
    [ids],
  )
  if (scope.size !== ids.length) throw new CoreError(404, '选定流水不存在')
  return { ids, ...scope }
}

export async function useFinancialGrant(
  tx: EntityManager,
  approvalId: string,
  actor: string,
  revoke: boolean,
) {
  const [grant] = await tx.query(
    `WITH claimed AS (UPDATE admin_finance_export_grants
    SET ${revoke ? 'revoked_at' : 'used_at'}=clock_timestamp() WHERE approval_id=$1 AND admin_id=$2
    AND used_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp()
    RETURNING transaction_ids) SELECT * FROM claimed`,
    [approvalId, actor],
  )
  if (!grant) throw new CoreError(409, '下载授权不存在、已使用或已过期')
  if (revoke) return { status: 'revoked' }
  const rows = await tx.query(
    `SELECT id AS transaction_id,type,amount::text AS amount,currency,occurred_at,
    left(encode(sha256(convert_to($2::text||user_id::text,'UTF8')),'hex'),16) AS owner_alias
    FROM transactions WHERE id=ANY($1::uuid[]) ORDER BY currency,id`,
    [grant.transaction_ids, approvalId],
  )
  if (rows.length !== grant.transaction_ids.length) throw new CoreError(409, '流水记录不完整')
  return { rows }
}
