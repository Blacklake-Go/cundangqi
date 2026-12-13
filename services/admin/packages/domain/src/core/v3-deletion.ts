import type { EntityManager } from 'typeorm'
import { cardList, CoreError, type Page, type Query } from './policy'
import { canReadV3Projection } from './v3-projection'
import {
  canReadReconciliationDifferences,
  reconciliationDifferencesView,
} from './v3-reconciliation-differences'

const evidenceView = 'cdq_admin_privacy_audit.deletion_status'
const preflight = (
  evidence: boolean,
  activeDifferences: boolean,
) => `SELECT r.id,r.created_at _order,u.root_code "Root ID",r.created_at "申请时间",
  u.status "账户状态",${
    evidence
      ? `CASE WHEN u.status='deleting' AND proof.cooling_until IS NOT NULL
    THEN CASE WHEN proof.cooling_until>now() THEN 'cooldown' ELSE 'cooldown_elapsed' END ELSE r.status END`
      : 'r.status'
  } "状态",
  concat('在途档期 ',s.in_flight,' · 待核结算 ',b.unsettled,' · 待审调整 ',b.adjustments,' · 对账差额 ',d.open_groups)
    "业务与财务核查",
  ${
    evidence
      ? `CASE WHEN proof.confirmation_recorded THEN '独立身份核验待提供'
    ELSE '待提供独立核验与二次确认' END`
      : "'待提供独立核验与二次确认'"
  } "身份核验",
  jsonb_build_object(
    '在途档期',s.in_flight,'未定价或余额未归零',b.unsettled,'待审调整',b.adjustments,
    '有差额的对账分组',d.open_groups,
    '合同核查',${
      evidence
        ? `CASE WHEN proof.contract_clearance_recorded THEN '已留存合同核查凭据'
      ELSE '未见有效合同核查凭据' END`
        : "'当前数据源未接入合同台账'"
    },
    '用户自助导出',CASE WHEN ${
      evidence
        ? 'proof.export_completed_before_request'
        : `EXISTS (
      SELECT FROM public.privacy_requests e WHERE e.user_id=r.user_id AND e.kind='export' AND e.status='completed'
    )`
    } THEN '有完成记录' ELSE '未查到完成记录' END,
    '冷静期截止',${
      evidence
        ? `CASE WHEN u.status='deleting' THEN
      to_char(proof.cooling_until AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END`
        : 'NULL::text'
    },
    '数据来源','V3 实时档期、结算和对账记录'
  ) ${
    evidence
      ? `|| jsonb_build_object('用户确认记录',CASE WHEN proof.confirmation_recorded THEN '已留存确认记录'
      ELSE '未见有效确认记录' END)`
      : ''
  } "注销预检",
  r.status='pending' AND (s.in_flight+b.unsettled+b.adjustments+d.open_groups)>0 AS _review_needed
  FROM public.privacy_requests r JOIN public.users u ON u.id=r.user_id
  ${evidence ? `LEFT JOIN ${evidenceView} proof ON proof.request_id=r.id` : ''}
  LEFT JOIN public.user_profiles p ON p.user_id=r.user_id
  CROSS JOIN LATERAL (
    SELECT count(*)::int in_flight FROM public.schedules s
    WHERE s.user_id=r.user_id AND s.deleted_at IS NULL AND s.status IN ('pending','confirmed')
  ) s
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER(WHERE b.schedule_status<>'cancelled' AND (b.outstanding IS NULL OR b.outstanding<>0))::int unsettled,
      coalesce(sum(b.pending_adjustments),0)::int adjustments
    FROM public.settlement_records b WHERE b.user_id=r.user_id
  ) b
  CROSS JOIN LATERAL (
    ${
      activeDifferences
        ? `SELECT count(*)::int open_groups FROM ${reconciliationDifferencesView} d WHERE d.root_id=u.root_code`
        : `SELECT count(*)::int open_groups FROM (
      SELECT DISTINCT d.month,d.currency,d.payer_id
      FROM public.reconciliation_differences d WHERE d.user_id=r.user_id AND EXISTS (
        SELECT FROM public.settlement_records live
        WHERE live.user_id=r.user_id AND live.schedule_status<>'cancelled'
          AND (coalesce(live.client_id,live.schedule_id),live.currency)=(d.payer_id,d.currency)
          AND date_trunc('month',live.start_at AT TIME ZONE coalesce(p.timezone,'Asia/Shanghai'))::date=d.month
      )
    ) open_diff`
    }
  ) d
  WHERE r.kind='deletion'`

const filters = {
  全部注销申请: 'true',
  待初审: "状态='pending'",
  '业务/财务核查中': '_review_needed',
}
const cooldownCard = '已批准 (冷静期)'

export async function readV3DeletionQueue(tx: EntityManager, q: Query): Promise<Page> {
  const evidence = await canReadV3Projection(tx, 'cdq_admin_privacy_audit', evidenceView)
  const activeDifferences = await canReadReconciliationDifferences(tx)
  if (!evidence && [cooldownCard, 'cooldown', 'cooldown_elapsed'].some((state) => state === q.status))
    throw new CoreError(422, 'V3 当前未提供可核验的冷静期记录')
  const page = await cardList(
    tx,
    preflight(evidence, activeDifferences),
    [],
    q,
    evidence ? { ...filters, [cooldownCard]: "状态='cooldown'" } : filters,
  )
  return {
    ...page,
    rows: page.rows.map(({ _review_needed, ...row }) => row),
    disabledFilters: evidence ? undefined : { [cooldownCard]: 'V3 当前未提供可核验的冷静期记录' },
  }
}
