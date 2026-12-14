import type { EntityManager } from 'typeorm'
import { paginate, type Actor, type Page, type Query } from './policy'
import { accountReviewView, canReadAccountReviews } from './v3-security'

const profileActions = `('profile.read','profile.edited','preferences.edited',
  'privacy.read','privacy.export.requested','privacy.export.granted','privacy.export.delivered','privacy.export.cancelled',
  'privacy.deletion.requested','privacy.deletion.cancelled','privacy.deletion.anonymized')`

export async function readV3UserAudit(
  tx: EntityManager,
  query: Query,
  actor: Actor,
  ownerId?: string,
): Promise<Page> {
  const canReadAudit = actor.permissions.includes('audit:view')
  const linkage = canReadAudit && (await canReadAccountReviews(tx))
  const [columns] = await tx.query(`SELECT
    bool_and(has_column_privilege(to_regclass('public.profile_audit_events'), col, 'SELECT')) AS profile
    FROM unnest(ARRAY['id','user_id','action','request_id','created_at']) col`)
  const [shape] = linkage
    ? await tx.query(
        `SELECT count(*)=2 AS statuses FROM pg_catalog.pg_attribute
      WHERE attrelid=to_regclass($1) AND attname IN ('before_status','after_status') AND NOT attisdropped`,
        [accountReviewView],
      )
    : [{ statuses: false }]
  const scope = 'WHERE ($1::uuid IS NULL OR e.user_id=$1)'
  const identityEvents = `SELECT e.id,e.created_at AS _order,e.created_at AS "时间",u.root_code AS "用户",
    CASE WHEN e.event_type IN ('account_disabled','account_restored','inactive_login_denied','phone_bind_conflict')
      THEN '账户安全' WHEN e.event_type IN ('admin_session_revoked','admin_sessions_revoked')
      THEN '会话' WHEN e.event_type IN ('deletion_cooling','account_anonymized') THEN '隐私请求' ELSE '身份' END AS "模块",
    e.event_type AS "操作内容",e.request_id AS "请求编号",
    CASE WHEN e.event_type IN ('inactive_login_denied','phone_bind_conflict') THEN '已拦截' ELSE '已记录' END AS "状态",
    ${linkage ? `CASE WHEN proof.matches=1 THEN proof.reviewer_ref END` : 'NULL::text'} AS "操作人",
    ${linkage ? `CASE WHEN proof.matches=1 THEN proof.approval_id END` : 'NULL::text'} AS "关联审批单",
    ${shape.statuses ? `CASE WHEN proof.matches=1 AND proof.before_status IS NOT NULL THEN jsonb_build_object('状态',proof.before_status) END` : 'NULL::jsonb'} AS "变更前",
    ${shape.statuses ? `CASE WHEN proof.matches=1 AND proof.after_status IS NOT NULL THEN jsonb_build_object('状态',proof.after_status) END` : 'NULL::jsonb'} AS "变更后"
    FROM public.user_identity_events e JOIN public.users u ON u.id=e.user_id
    ${
      linkage
        ? `LEFT JOIN LATERAL (SELECT count(*) AS matches,min(a.id::text) AS approval_id,min(a.reviewer_ref) AS reviewer_ref
      ${shape.statuses ? ',min(a.before_status) AS before_status,min(a.after_status) AS after_status' : ''}
      FROM ${accountReviewView} a WHERE a.event_id=e.id AND a.root_id=u.root_code::text) proof ON true`
        : ''
    }
    ${scope}`
  const profileEvents = `SELECT e.id,e.created_at AS _order,e.created_at AS "时间",u.root_code AS "用户",
    CASE WHEN e.action LIKE 'privacy.%' THEN '隐私请求' ELSE '个人资料' END AS "模块",
    e.action AS "操作内容",e.request_id AS "请求编号",'已记录' AS "状态",
    NULL::text AS "操作人",NULL::text AS "关联审批单",NULL::jsonb AS "变更前",NULL::jsonb AS "变更后"
    FROM public.profile_audit_events e JOIN public.users u ON u.id=e.user_id
    ${scope} AND e.action IN ${profileActions}`
  return paginate(
    tx,
    canReadAudit && columns.profile ? `${identityEvents} UNION ALL ${profileEvents}` : identityEvents,
    [ownerId ?? null],
    query,
  )
}
