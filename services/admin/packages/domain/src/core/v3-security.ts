import type { EntityManager } from 'typeorm'
import { cardList, CoreError, paginate, type Actor, type Page, type Query } from './policy'
import { accountReviewCards } from './read'
import { canReadV3Projection } from './v3-projection'

const eventTypes = `('inactive_login_denied','phone_bind_conflict','admin_session_revoked',
  'admin_sessions_revoked','account_disabled','account_restored')`

export const accountReviewView = 'cdq_admin_account_audit.account_reviews'

export const canReadAccountReviews = (tx: EntityManager) =>
  canReadV3Projection(tx, 'cdq_admin_account_audit', accountReviewView)

export async function readV3AccountReviews(tx: EntityManager, query: Query, actor: Actor): Promise<Page> {
  if (!(await canReadAccountReviews(tx))) throw new CoreError(503, '当前 V3 业务源尚未启用账户复核投影')
  return cardList(
    tx,
    `SELECT id,id AS "审批单号",root_id AS "用户",action AS "操作",
    requested_at AS _order,requested_at AS "申请时间",'V3 原生复核' AS "来源",
    CASE WHEN $1::boolean THEN requester_ref END AS "申请人",
    CASE WHEN $1::boolean THEN reviewer_ref END AS "复核员",
    decided_at AS "复核时间",executed_at AS "执行时间",
    CASE WHEN status='approved' AND event_id IS NULL THEN 'awaiting_audit' ELSE status END AS "状态"
    FROM ${accountReviewView}`,
    [actor.permissions.includes('audit:view')],
    query,
    accountReviewCards,
  )
}

export async function readV3Security(tx: EntityManager, query: Query, actor: Actor): Promise<Page> {
  const page = await paginate(
    tx,
    `SELECT e.id,e.created_at AS _order,u.root_code AS "用户",e.event_type AS "事件",
      e.created_at AS "时间",'recorded' AS "状态"
    FROM public.user_identity_events e JOIN public.users u ON u.id=e.user_id
    WHERE e.event_type IN ${eventTypes}`,
    [],
    query,
  )
  const [counts] = await tx.query(`SELECT
    (SELECT count(*)::int FROM public.user_identity_events WHERE event_type='inactive_login_denied'
      AND created_at>=date_trunc('day',now(),'Asia/Shanghai')) AS blocked,
    (SELECT count(*)::int FROM public.user_identity_events WHERE event_type='account_disabled'
      AND created_at>=now()-interval '7 days') AS disabled`)
  const auditDetails = actor.permissions.includes('audit:view') && (await canReadAccountReviews(tx))
  const disableHistory = await tx.query(`SELECT e.id,u.root_code AS "rootId",
    to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "executedAt",
    ${
      auditDetails
        ? `CASE WHEN a.matches=1 THEN a.reviewer_ref ELSE '—' END AS operator,
      CASE WHEN a.matches=1 THEN '已独立复核执行' END AS "reviewNote"`
        : `'—' AS operator,NULL::text AS "reviewNote"`
    }
    FROM public.user_identity_events e JOIN public.users u ON u.id=e.user_id
    ${
      auditDetails
        ? `LEFT JOIN LATERAL (SELECT count(*) matches,min(reviewer_ref) reviewer_ref
      FROM ${accountReviewView} a WHERE a.event_id=e.id AND a.action='disable') a ON true`
        : ''
    }
    WHERE e.event_type='account_disabled' AND e.created_at>=now()-interval '7 days'
    ORDER BY e.created_at DESC,e.id LIMIT 5`)
  return {
    ...page,
    disableHistory,
    metrics: {
      '今日登录异常告警:说明': `异地登录告警未采集。今日停用账号登录拦截 ${counts.blocked} 次`,
      '多次登录失败触发锁定:说明': '当前用户网关未提供失败锁定统计',
      '异常设备拦截:说明': '当前用户网关未提供设备风控统计',
      '近 7 日账号禁用记录': counts.disabled,
    },
  }
}
