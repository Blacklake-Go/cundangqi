import type { EntityManager } from 'typeorm'
import { readV3DeletionQueue } from './v3-deletion'
import { readV3AccountReviews, readV3Security } from './v3-security'
import { readV3UserAudit } from './v3-user-audit'
import { readV3DashboardMetrics } from './v3-dashboard-metrics'
import { readV3DifferenceSettlements, readV3Reconciliation } from './v3-reconciliation-differences'
import { v3RegistrationChannel } from './v3-registration'
import { userTotals } from './read'
import {
  cardList,
  CoreError,
  coreQuery,
  paginate,
  permit,
  permitPage,
  type Actor,
  type Page,
  type Query,
} from './policy'

const adminChannel = (sql: string) =>
  `CASE WHEN ${sql}='wechat' THEN 'wechat_miniprogram' ELSE ${sql}::text END`
const avatarSourceLabel = `CASE p.avatar_source
  WHEN 'user_upload' THEN '用户主动更换'
  WHEN 'third_party_wechat' THEN '三方登录授权（微信）'
  WHEN 'third_party_google' THEN '三方登录授权（Google）'
  WHEN 'third_party_apple' THEN '三方登录授权（Apple）'
  WHEN 'third_party_qq' THEN '三方登录授权（QQ）'
  WHEN 'third_party_x' THEN '三方登录授权（X）'
  WHEN 'third_party_douyin' THEN '三方登录授权（抖音）'
  WHEN 'third_party_bilibili' THEN '三方登录授权（哔哩哔哩）'
  WHEN 'third_party_tiktok' THEN '三方登录授权（TikTok）'
  ELSE CASE WHEN p.avatar_url IS NOT NULL THEN '三方登录授权' ELSE '未设置' END
END`
const accounts = `SELECT u.id,u.created_at _order,p.avatar_url "头像",u.root_code "Root ID",
  COALESCE(p.full_name,p.nickname) "姓名",p.stage_name "艺名/昵称",
  ${avatarSourceLabel} "头像来源",
  u.status "状态",u.created_at "注册时间",${v3RegistrationChannel} "首次注册渠道",
  ARRAY(SELECT DISTINCT value FROM unnest(array_append(coalesce(pro.roles,'{}'), p.profession)) AS f(value)
    WHERE value IS NOT NULL ORDER BY value) "职业类型",
  (SELECT count(*) FROM public.user_channel_accounts c WHERE c.user_id=u.id)::int "已绑定平台数",
  (SELECT count(*) FROM public.user_identity_credentials c WHERE c.user_id=u.id AND c.revoked_at IS NULL)::int "已验证身份数",
  CASE WHEN EXISTS(SELECT FROM public.user_identity_credentials c
    WHERE c.user_id=u.id AND c.provider='phone' AND c.revoked_at IS NULL) THEN '已绑定' ELSE '未绑定' END "手机号绑定状态",
  ${adminChannel('recent.channel')} "最近登录平台",recent.created_at "最近登录时间"
  FROM public.users u LEFT JOIN public.user_profiles p ON p.user_id=u.id
  LEFT JOIN public.user_professional_profiles pro ON pro.user_id=u.id
  LEFT JOIN LATERAL (SELECT i.channel,r.created_at FROM public.user_sessions r
    JOIN public.user_installations i ON (i.id,i.user_id)=(r.installation_id,r.user_id)
    WHERE r.user_id=u.id ORDER BY r.created_at DESC,r.id DESC LIMIT 1) recent ON true`
const identities = `SELECT c.channel_account_code id,c.created_at _order,u.root_code "Root ID",
  ${adminChannel('c.channel')} "平台",c.channel_account_code "平台账户 ID",c.created_at "首次关联",'active' "状态",
  (SELECT count(*) FROM public.user_installations i WHERE (i.user_id,i.channel)=(c.user_id,c.channel)) "设备数量",
  (SELECT jsonb_agg(jsonb_build_object('类型',p.provider,'状态',CASE WHEN p.revoked_at IS NULL THEN 'verified' ELSE 'revoked' END,
    '标识','***','验证时间',p.verified_at) ORDER BY p.verified_at)
    FROM public.user_identity_credentials p WHERE p.user_id=u.id) "根账户登录身份"
  FROM public.user_channel_accounts c JOIN public.users u ON u.id=c.user_id`
const sessions = `SELECT r.id,r.created_at _order,u.root_code "Root ID",${adminChannel('i.channel')} "登录平台",
  c.channel_account_code "平台账户 ID",'…'||right(i.id::text,6) "设备标识",
  r.created_at "登录时间",r.expires_at "访问令牌过期时间",
  coalesce(r.refresh_expires_at,r.expires_at) "过期时间",
  CASE WHEN r.revoked_at IS NOT NULL THEN 'revoked'
    WHEN coalesce(r.refresh_expires_at,r.expires_at)<=now() THEN 'expired' ELSE 'active' END "状态"
  FROM public.user_sessions r JOIN public.users u ON u.id=r.user_id
  JOIN public.user_installations i ON (i.id,i.user_id)=(r.installation_id,r.user_id)
  JOIN public.user_channel_accounts c ON (c.user_id,c.channel)=(i.user_id,i.channel)`
const tasks = `SELECT t.id,t.created_at _order,u.root_code "用户",t.title "标题",t.category "分类",t.priority "优先级",
  t.status "状态",t.due_at "截止时间",t.schedule_id "关联档期",t.client_id "关联客户",t.followup_id "关联跟进"
  FROM public.todos t JOIN public.users u ON u.id=t.user_id WHERE t.deleted_at IS NULL`
const follows = `SELECT f.id,f.updated_at _order,u.root_code "用户",f.client_name "客户",f.stage "状态",f.next_followup_at "下次跟进",
  (SELECT s.id FROM public.schedule_drafts d JOIN public.schedules s ON (s.draft_id,s.user_id)=(d.id,d.user_id)
    WHERE (d.followup_id,d.user_id)=(f.id,f.user_id) AND s.deleted_at IS NULL) "转化档期",
  (SELECT jsonb_agg(jsonb_build_object('方式',l.method,'阶段',l.stage_after,'时间',l.created_at)
    ORDER BY l.created_at DESC,l.id) FROM public.followup_logs l WHERE (l.followup_id,l.user_id)=(f.id,f.user_id)) "跟进记录"
  FROM public.business_followups f JOIN public.users u ON u.id=f.user_id WHERE f.deleted_at IS NULL`
const requests = `SELECT r.id,r.created_at _order,u.root_code "Root ID",r.kind "请求类型",r.status "状态",
  r.created_at "申请时间" FROM public.privacy_requests r JOIN public.users u ON u.id=r.user_id`
const validSettlements = `FROM public.settlement_records b WHERE b.schedule_status<>'cancelled' AND b.receivable IS NOT NULL`
const balanceState = `CASE WHEN b.receivable IS NULL THEN 'unpriced' WHEN b.schedule_status='cancelled' THEN 'cancelled'
  WHEN b.outstanding=0 THEN 'paid' WHEN b.received>0 THEN 'partial'
  WHEN b.settlement_due < (now() AT TIME ZONE coalesce(p.timezone,'Asia/Shanghai'))::date THEN 'overdue'
  ELSE 'unpaid' END`
function schedules(actor: Actor) {
  const finance = actor.permissions.includes('finance:view')
  return `SELECT s.id,s.start_at _order,u.root_code "用户",s.title "标题",s.category "类型",s.status "状态",
    s.start_at "开始",s.end_at "结束",p.timezone "时区",coalesce(c.name,s.client_name) "关联客户",
    ${finance ? `s.quote_amount::text "报价",s.currency "币种",${balanceState} "结算状态",` : ''}
    (SELECT jsonb_agg(jsonb_build_object('状态',h.status,'开始',h.start_at,'结束',h.end_at,'时间',h.created_at)
      ORDER BY h.created_at,h.id) FROM public.schedule_status_history h WHERE (h.schedule_id,h.user_id)=(s.id,s.user_id)) "时间轴"
    FROM public.schedules s JOIN public.users u ON u.id=s.user_id LEFT JOIN public.user_profiles p ON p.user_id=s.user_id
    LEFT JOIN public.clients c ON (c.id,c.user_id)=(s.client_id,s.user_id)
    ${finance ? 'LEFT JOIN public.settlement_records b ON (b.schedule_id,b.user_id)=(s.id,s.user_id)' : ''}
    WHERE s.deleted_at IS NULL`
}
export const v3FinanceSummary = `WITH facts AS (
  SELECT b.user_id,b.currency,b.quote_amount quote,b.receivable due,0 received,b.outstanding balance,b.approved_adjustment adjustment,0 expense
  ${validSettlements}
  UNION ALL SELECT e.user_id,e.currency,0,0,e.amount,0,0,0 FROM public.ledger_entries e
    WHERE e.payment_id IS NOT NULL AND e.reversal_id IS NULL
  UNION ALL SELECT e.user_id,e.currency,0,0,0,0,0,e.amount FROM public.ledger_entries e
    WHERE e.kind='expense' AND e.reversal_id IS NULL
) SELECT currency id,currency "币种",sum(quote)::text "合作总报价",sum(due)::text "应收金额",
  sum(received)::text "实际到账",sum(balance)::text "待收款",sum(adjustment)::text "已确认差额调整",
  sum(expense)::text "总支出",(sum(received)-sum(expense))::text "净现金流"
  FROM facts WHERE ($1::uuid IS NULL OR user_id=$1) GROUP BY currency`
const views: Record<string, string> = {
  'ADMIN-USER-003': identities,
  'ADMIN-USER-006': requests,
  'ADMIN-BIZ-003': tasks,
  'ADMIN-BIZ-004': `SELECT c.id,c.created_at _order,u.root_code "用户",c.name "客户",
    CASE WHEN c.deleted_at IS NULL THEN 'active' ELSE 'archived' END "状态",c.created_at "创建时间"
    FROM public.clients c JOIN public.users u ON u.id=c.user_id`,
  'ADMIN-BIZ-005': follows,
  'ADMIN-BIZ-006': `SELECT 'pro:'||p.user_id::text AS id,p.updated_at AS _order,u.root_code AS "用户",
    coalesce(nullif(array_to_string(p.roles,' / '),''),pr.profession,'未填写') AS "职业类型",
    '职业角色档案' AS "资料分类",p.updated_at AS "更新时间",'密文字段已隔离' AS "加密保护",'仅元数据只读' AS "访问控制"
    FROM public.user_professional_profiles p
    JOIN public.users u ON u.id=p.user_id
    LEFT JOIN public.user_profiles pr ON pr.user_id=p.user_id
    WHERE u.status<>'deleted'
    UNION ALL
    SELECT 'body:'||b.user_id::text AS id,b.updated_at AS _order,u.root_code AS "用户",
    coalesce(pr.profession,'未填写') AS "职业类型",
    '身材尺码加密档案' AS "资料分类",b.updated_at AS "更新时间",'密文字段已隔离' AS "加密保护",'仅元数据只读' AS "访问控制"
    FROM public.user_body_profiles b
    JOIN public.users u ON u.id=b.user_id
    LEFT JOIN public.user_profiles pr ON pr.user_id=b.user_id
    WHERE u.status<>'deleted'`,
  'ADMIN-BIZ-007': `SELECT e.id,e.created_at _order,u.root_code "用户",e.action "操作",e.entity_id "对象",
    e.request_id "请求编号",e.created_at "时间" FROM public.business_events e JOIN public.users u ON u.id=e.user_id`,
  'ADMIN-FIN-002': `SELECT e.id,e.occurred_at _order,u.root_code "用户",e.kind "类型",e.amount::text "金额",
    e.currency "币种",e.category "分类",e.schedule_id "关联档期",e.occurred_on "发生日期",e.reversed_at "冲正时间"
    FROM public.ledger_entries e JOIN public.users u ON u.id=e.user_id`,
  'ADMIN-FIN-003': `SELECT e.payment_id id,e.occurred_at _order,u.root_code "用户",e.schedule_id "档期",e.stage "款项阶段",
    e.amount::text "到账金额",e.currency "币种",e.occurred_on "到账日期",e.method "收款方式",e.id "关联流水"
    FROM public.ledger_entries e JOIN public.users u ON u.id=e.user_id WHERE e.payment_id IS NOT NULL AND e.reversal_id IS NULL`,
  'ADMIN-FIN-004': `SELECT b.schedule_id id,b.start_at _order,b.schedule_id "档期",u.root_code "用户",b.currency "币种",
    coalesce(b.client_id,b.schedule_id) "发款方ID",
    b.quote_amount::text "档期报价",b.receivable::text "应收金额",b.received::text "已收金额",
    b.approved_adjustment::text "已确认差额调整",b.outstanding::text "待收金额",${balanceState} "状态",b.settlement_due "约定结算日期",
    to_char(b.start_at AT TIME ZONE coalesce(p.timezone,'Asia/Shanghai'),'YYYY-MM') "档期月份"
    FROM public.settlement_records b JOIN public.users u ON u.id=b.user_id LEFT JOIN public.user_profiles p ON p.user_id=b.user_id`,
  'ADMIN-FIN-005': `SELECT s.id,s.created_at _order,u.root_code "用户",s.month "开始日期",s.currency "币种",'confirmed' "状态",
    s.receivable::text "应收金额",s.received::text "已收金额",s.outstanding::text "待收金额",
    s.approved_adjustment::text "已批准调整",s.version "快照版本",s.payer_id "发款方ID"
    FROM public.reconciliation_statements s JOIN public.users u ON u.id=s.user_id`,
}
const mergeRequests = `SELECT m.id,m.created_at _order,u.root_code "源账户",v.root_code "目标账户",
  m.created_at "申请时间",m.status "状态",
  (SELECT count(*)::int FROM public.schedules WHERE user_id=u.id AND deleted_at IS NULL) "源档期数",
  (SELECT count(*)::int FROM public.clients WHERE user_id=u.id AND deleted_at IS NULL) "源客户数",
  (SELECT count(*)::int FROM public.todos WHERE user_id=u.id AND deleted_at IS NULL) "源待办数",
  (SELECT count(*)::int FROM public.ledger_entries WHERE user_id=u.id) "源流水数",
  (SELECT count(*)::int FROM public.reconciliation_statements WHERE user_id=u.id) "源对账单",
  '仅只读查看 V3 合并申请' "处理口径"
  FROM public.user_merge_records m
  JOIN public.users u ON u.id=m.user_id
  JOIN public.users v ON v.id=m.target_user_id`
const mergeCards = {
  全部合并申请: 'true',
  待审核: "状态='pending'",
  已通过: "状态='approved'",
  高风险冲突: "状态='pending' AND (源档期数+源客户数+源待办数+源流水数+源对账单)>0",
}
const detailTabs = {
  '1': [null, 'SELECT a.*,c.phone_masked "手机号",p.qq_profile "QQ资料",p.qq_profile_updated_at "QQ资料更新时间",p.wechat_profile "微信资料",p.wechat_profile_updated_at "微信资料更新时间" FROM (' +
    accounts + " WHERE u.id=$1) a" +
    " LEFT JOIN public.user_identity_credentials c ON c.user_id=a.id AND c.provider='phone' AND c.revoked_at IS NULL" +
    " LEFT JOIN public.user_profiles p ON p.user_id=a.id"],
  '2': ['users:view', identities + ' WHERE u.id=$1'],
  '3': ['sessions:view', sessions + ' WHERE u.id=$1'],
  '5': ['todos:view', tasks + ' AND u.id=$1'],
  '6': ['followups:view', follows + ' AND u.id=$1'],
  '7': ['finance:view', v3FinanceSummary],
  '8': ['privacy:view', requests + ' WHERE u.id=$1'],
  '10': ['clients:view', views['ADMIN-BIZ-004'] + ' WHERE u.id=$1'],
  '11': [
    'assets:view',
    'SELECT * FROM (' + views['ADMIN-BIZ-006'] + ') assets WHERE assets."用户"=(SELECT root_code FROM public.users WHERE id=$1)',
  ],
  '12': ['finance:view', views['ADMIN-FIN-002'] + ' WHERE u.id=$1'],
  '13': ['finance:view', views['ADMIN-FIN-003'] + ' AND u.id=$1'],
  '14': ['finance:view', views['ADMIN-FIN-004'] + ' WHERE u.id=$1'],
  '16': ['biz_audit:view', views['ADMIN-BIZ-007'] + ' WHERE u.id=$1'],
} as const
const detailTabPermissions: Record<string, readonly string[]> = {
  '9': ['audit:view', 'privacy:view'],
  '11': ['assets:view', 'assets:decrypt_sensitive'],
  '12': ['finance:view', 'finance:export'],
  '14': ['finance:view', 'finance:edit'],
  '15': ['finance:view', 'finance:approve'],
}
export async function readV3(tx: EntityManager, id: string, query: Query, actor: Actor): Promise<Page> {
  permitPage(actor, id)
  const q = coreQuery.parse(query)
  if (id === 'ADMIN-USER-005') return readV3Security(tx, q, actor)
  if (id === 'ADMIN-USER-007') return readV3DeletionQueue(tx, q)
  if (id === 'ADMIN-USER-008') return cardList(tx, mergeRequests, [], q, mergeCards)
  if (id === 'ADMIN-USER-009') return readV3AccountReviews(tx, q, actor)
  if (id === 'ADMIN-USER-011') return readV3UserAudit(tx, q, actor)
  if (id === 'ADMIN-FIN-005') return readV3Reconciliation(tx, views[id], q)
  if (id === 'ADMIN-FIN-004' && q.differenceId) return readV3DifferenceSettlements(tx, views[id], q)
  if (id === 'ADMIN-DASH-001') {
    const metrics = await readV3DashboardMetrics(tx, q.channel)
    if (actor.permissions.includes('finance:view')) {
      const [cny] = await tx.query(
        `SELECT "合作总报价","实际到账","待收款" AS "待收款业务余额"
        FROM (${v3FinanceSummary}) f WHERE id='CNY'`,
        [null],
      )
      if (cny) Object.assign(metrics, cny)
    }
    metrics['待处理工单:说明'] = 'V3 工单来源待接入'
    return { rows: [], total: 0, metrics }
  }
  if (id === 'ADMIN-USER-001') {
    const [facet] = await tx.query(`SELECT array_agg(DISTINCT value ORDER BY value) professions
      FROM (
        SELECT p.profession AS value FROM public.users u
          JOIN public.user_profiles p ON p.user_id=u.id WHERE p.profession IS NOT NULL
        UNION
        SELECT unnest(pro.roles) AS value FROM public.users u
          JOIN public.user_professional_profiles pro ON pro.user_id=u.id
      ) f WHERE value IS NOT NULL`)
    const page = await cardList(
      tx,
      `SELECT * FROM (${accounts}) a
      WHERE ($1::text IS NULL OR $1=ANY(a."职业类型"))
        AND ($2::text IS NULL OR a."首次注册渠道"=$2)`,
      [q.profession ?? null, q.channel ?? null],
      q,
      userTotals,
    )
    return { ...page, facets: { professions: facet.professions ?? [] } }
  }
  if (id === 'ADMIN-USER-002') {
    const tab = q.tab ?? '1'
    const [owner] = await tx.query('SELECT id,root_code FROM public.users WHERE id::text=$1 OR root_code=$1', [q.id])
    if (!owner) throw new CoreError(404, '用户不存在')
    if (tab === '15') {
      permit(actor, ...detailTabPermissions['15'])
      return readV3Reconciliation(tx, views['ADMIN-FIN-005'] + ' WHERE u.id=$1', q, {
        id: owner.id,
        rootCode: owner.root_code,
      })
    }
    const [permission, sql] =
      tab === '9'
        ? (['audit:view', null] as const)
        : tab === '4'
          ? (['schedules:view', schedules(actor) + ' AND u.id=$1'] as const)
          : detailTabs[tab]
    if (permission) permit(actor, ...(detailTabPermissions[tab] ?? [permission]))
    if (sql === null) return readV3UserAudit(tx, q, actor, owner.id)
    return paginate(tx, sql, [owner.id], q)
  }
  if (id === 'ADMIN-USER-004')
    return paginate(
      tx,
      `SELECT * FROM (${sessions}) s WHERE ($1::text IS NULL OR s."登录平台"=$1)`,
      [q.channel ?? null],
      q,
    )
  if (id === 'ADMIN-USER-006')
    return paginate(tx, requests + ' WHERE ($1::text IS NULL OR r.kind=$1)', [q.requestKind ?? null], q)
  if (id === 'ADMIN-BIZ-001') {
    const [facet] = await tx.query(`SELECT array_agg(DISTINCT category ORDER BY category) categories
      FROM public.schedules WHERE deleted_at IS NULL`)
    const page = await paginate(
      tx,
      schedules(actor) +
        ` AND ($1::text IS NULL OR s.category=$1)
      AND ($2::date IS NULL OR (s.start_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
      AND s.end_at>($2::date::timestamp AT TIME ZONE 'Asia/Shanghai')))`,
      [q.category ?? null, q.date ?? null],
      q,
    )
    return { ...page, facets: { categories: facet.categories ?? [] } }
  }
  if (id === 'ADMIN-BIZ-002') {
    const page = await paginate(tx, schedules(actor) + ' AND s.id::text=$1', [q.id], q)
    if (!page.total) throw new CoreError(404, '档期不存在')
    return page
  }
  if (id === 'ADMIN-FIN-001') {
    const page = await paginate(tx, v3FinanceSummary, [null], q)
    const row = page.rows.find((r) => r.id === 'CNY')
    if (row)
      page.metrics = Object.fromEntries(
        Object.entries(row).filter(
          ([key, value]) => !['id', '币种'].includes(key) && typeof value === 'string',
        ),
      ) as Record<string, string>
    return page
  }
  const sql = views[id]
  if (!sql) throw new CoreError(503, '当前页面尚未接入 V3 业务数据')
  return paginate(tx, sql, [], q)
}
