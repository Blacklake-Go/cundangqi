import type { EntityManager } from 'typeorm'
import {
  cardList,
  coreQuery,
  CoreError,
  paginate,
  permit,
  permitPage,
  type Actor,
  type Page,
  type Query,
} from './policy'
import { financeLists, financeSummarySql } from './finance'

const accounts = `SELECT u.id,u.created_at AS _order,u.root_code AS "Root ID",p.nickname AS "姓名",p.stage_name AS "艺名/昵称",
  u.first_registered_channel AS "首次注册渠道",c.channels AS "已绑定平台数",
  CASE WHEN EXISTS (SELECT FROM user_identity_credentials WHERE user_id=u.id AND provider='phone' AND status='verified')
    THEN '已绑定' ELSE '未绑定' END AS "手机号绑定状态",
  CASE WHEN p.phone IS NOT NULL THEN CASE WHEN length(p.phone)>=10 THEN left(p.phone,3)||'****'||right(p.phone,4) ELSE '***' END END AS "手机号",
  CASE WHEN p.email IS NOT NULL THEN '***@***' END AS "邮箱",
  c.recent AS "最近登录平台",c.last_login AS "最近登录时间",u.status AS "状态",u.created_at AS "注册时间",
  (SELECT count(*) FROM user_identity_credentials WHERE user_id=u.id AND status='verified') AS "已验证身份数",
  c.codes AS _search FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id
  LEFT JOIN LATERAL (SELECT count(DISTINCT channel_code) FILTER(WHERE status='active') AS channels,
    max(last_login_at) AS last_login,(array_agg(channel_code ORDER BY last_login_at DESC) FILTER (WHERE last_login_at IS NOT NULL))[1] AS recent,
    array_agg(channel_account_code) AS codes FROM user_channel_accounts WHERE user_id=u.id) c ON true`
const identities = `SELECT c.id,c.first_registered_at AS _order,u.root_code AS "Root ID",c.channel_code AS "平台",
  c.channel_account_code AS "平台账户 ID", c.status AS "状态",c.first_registered_at AS "首次关联",c.last_login_at AS "最近登录",
  (SELECT count(*) FROM user_installations i WHERE i.channel_account_id=c.id) AS "设备数量",
  (SELECT jsonb_agg(jsonb_build_object('类型',provider,'状态',status,'标识','***','验证时间',verified_at,'最近使用',last_used_at))
    FROM user_identity_credentials WHERE user_id=u.id) AS "根账户登录身份",
  CASE WHEN u.wechat_openid IS NOT NULL AND c.channel_code='wechat_miniprogram' THEN '***' END AS "微信标识"
  FROM user_channel_accounts c JOIN users u ON u.id=c.user_id`
const sessions = `SELECT r.id,r.created_at AS _order,u.root_code AS "Root ID",c.channel_code AS "登录平台",c.channel_account_code AS "平台账户 ID",
  i.os_name AS "系统",i.app_version AS "应用版本",r.created_at AS "登录时间",r.last_seen_at AS "最近活动",r.expires_at AS "过期时间",
  CASE WHEN r.revoked_at IS NOT NULL THEN 'revoked' WHEN r.expires_at<=now() THEN 'expired' ELSE 'active' END AS "状态"
  FROM refresh_tokens r JOIN users u ON u.id=r.user_id LEFT JOIN user_channel_accounts c ON c.id=r.channel_account_id
  LEFT JOIN user_installations i ON i.id=r.installation_id`
const requests = `SELECT r.id,r.created_at AS _order,u.root_code AS "Root ID", r.kind AS "请求类型", r.status AS "状态",
  r.assigned_to AS "经办人",r.verified_at AS "身份核验",r.confirmed_at AS "用户确认",r.created_at AS "申请时间",
  u.delete_after AS "冷静期截止" FROM user_data_requests r JOIN users u ON u.id=r.user_id`
const audit = `SELECT a.id,a.created_at AS _order,a.actor_role AS "角色",a.created_at AS "时间",a.module AS "模块",a.action AS "操作内容",
  a.resource_id AS "对象",a.outcome AS "状态",a.before_diff AS "变更前",a.after_diff AS "变更后",a.request_id AS "请求编号" FROM admin_audit_events a`
const userAudit = audit + ` WHERE a.module IN ('users','sessions','privacy','security')`
const tasks = `SELECT t.id,t.created_at AS _order,u.root_code AS "用户",t.title AS "标题",t.category AS "分类",t.priority AS "优先级",
  t.due_at AS "截止时间",t.status AS "状态",t.schedule_id AS "关联档期"
  FROM tasks t JOIN users u ON u.id=t.user_id WHERE t.deleted_at IS NULL`
const follows = `SELECT f.id,f.updated_at AS _order,u.root_code AS "用户",f.client_display_name AS "客户",f.stage AS "状态",
  f.next_followup_at AS "下次跟进",f.converted_schedule_id AS "转化档期",
  (SELECT jsonb_agg(jsonb_build_object('方式',method,'阶段',stage_after,'时间',created_at) ORDER BY created_at DESC)
    FROM business_followup_logs WHERE followup_id=f.id) AS "跟进记录"
  FROM business_followups f JOIN users u ON u.id=f.user_id WHERE f.deleted_at IS NULL`
function schedules(actor: Actor) {
  const finance = actor.permissions.includes('finance:view')
  return `SELECT s.id,s.start_at AS _order,u.root_code AS "用户",s.title AS "标题",s.category AS "类型",s.status AS "状态",
    s.start_at AS "开始",s.end_at AS "结束",s.timezone AS "时区",c.name AS "关联客户",
    ${finance ? 's.quote_amount::text AS "报价",s.currency AS "币种",b.status AS "结算状态",' : ''}
    (SELECT jsonb_agg(jsonb_build_object('状态',to_status,'时间',created_at) ORDER BY created_at DESC)
      FROM schedule_status_logs WHERE schedule_id=s.id) AS "时间轴"
    FROM schedules s JOIN users u ON u.id=s.user_id LEFT JOIN clients c ON c.id=s.client_id
    LEFT JOIN settlements b ON b.schedule_id=s.id WHERE s.deleted_at IS NULL`
}

const lists: Record<string, string> = {
  'ADMIN-DASH-003': `SELECT 'postgres' AS id,'PostgreSQL' AS "服务", CASE WHEN pg_is_in_recovery() THEN '只读恢复中' ELSE '查询正常' END AS "状态",now() AS "检测时间"
    UNION ALL SELECT 'api','Admin API','请求已到达',now()
    UNION ALL SELECT 'storage','对象存储','未接入监控',now()
    UNION ALL SELECT 'login','管理员认证与会话',CASE WHEN EXISTS(SELECT 1 FROM admin_sessions WHERE revoked_at IS NULL AND expires_at>now()) THEN '会话服务正常' ELSE '待登录' END,now()
    UNION ALL SELECT 'backup','数据库备份快照',
      coalesce((SELECT CASE WHEN verified_at IS NOT NULL THEN '已验证快照' ELSE '待验证快照' END FROM admin_backup_snapshots ORDER BY captured_at DESC LIMIT 1),'暂无登记快照'),
      coalesce((SELECT captured_at FROM admin_backup_snapshots ORDER BY captured_at DESC LIMIT 1),now())`,
  'ADMIN-DASH-004': audit,
  'ADMIN-USER-001': accounts + ' WHERE u.canonical_user_id IS NULL',
  'ADMIN-USER-003': identities,
  'ADMIN-USER-004': sessions,
  'ADMIN-USER-005': `SELECT e.id,e.created_at AS _order,u.root_code AS "用户",e.event_type AS "事件",e.severity AS "等级",
    CASE WHEN resolved_at IS NULL THEN 'open' ELSE 'resolved' END AS "状态",e.created_at AS "时间",e.resolved_at AS "处理时间"
    FROM user_security_events e JOIN users u ON u.id=e.user_id`,
  'ADMIN-USER-006': requests,
  'ADMIN-USER-007': requests + ` WHERE r.kind='deletion'`,
  'ADMIN-USER-008': `SELECT m.id,m.created_at AS _order,u.root_code AS "源账户",v.root_code AS "目标账户",
    m.source_verified_at AS "源账户核验",m.target_verified_at AS "目标账户核验",m.confirmed_at AS "用户确认",
    CASE WHEN m.merged_at IS NULL THEN 'pending' ELSE 'merged' END AS "状态",
    (SELECT count(*) FROM schedules WHERE user_id=u.id AND deleted_at IS NULL) AS "源档期数",
    (SELECT count(*) FROM clients WHERE user_id=u.id) AS "源客户数",
    (SELECT count(*) FROM tasks WHERE user_id=u.id AND deleted_at IS NULL) AS "源待办数",
    (SELECT count(*) FROM transactions WHERE user_id=u.id) AS "源流水数",
    (SELECT count(*) FROM reconciliation_statements WHERE user_id=u.id) AS "源对账单",
    (SELECT count(*) FROM portfolio_assets WHERE user_id=u.id) AS "源资料数"
    FROM user_merge_records m JOIN users u ON u.id=m.source_user_id JOIN users v ON v.id=m.target_user_id`,
  'ADMIN-USER-009': `SELECT a.id,a.created_at AS _order,a.requester_id AS "申请人",u.root_code AS "用户",a.action AS "操作",
    a.status AS "状态",a.created_at AS "申请时间" FROM admin_approval_requests a JOIN users u ON u.id::text=a.resource_id
    WHERE a.module='security' AND a.action IN ('disable','restore')`,
  'ADMIN-USER-010': `SELECT a.id,a.created_at AS _order,a.requester_id AS "申请人",a.created_at AS "申请时间",j.id AS "下载任务ID",
    CASE WHEN g.used_at IS NOT NULL THEN 'downloaded' WHEN g.revoked_at IS NOT NULL THEN 'revoked'
      WHEN g.expires_at<=now() THEN 'expired' WHEN j.id IS NOT NULL THEN 'ready' ELSE a.status END AS "状态",
    g.expires_at AS "授权截止" FROM admin_approval_requests a LEFT JOIN admin_export_jobs j ON j.approval_id=a.id
    LEFT JOIN admin_export_download_grants g ON g.job_id=j.id WHERE a.action='export' AND a.module='users'
      AND a.payload->>'exportSource' IS NOT DISTINCT FROM $1::text`,
  'ADMIN-USER-011': userAudit,
  'ADMIN-BIZ-003': tasks,
  'ADMIN-BIZ-004': `SELECT c.id,c.created_at AS _order,u.root_code AS "用户",c.name AS "客户",
    CASE WHEN c.phone IS NOT NULL THEN '***' END AS "电话",CASE WHEN c.email IS NOT NULL THEN '***@***' END AS "邮箱",
    CASE WHEN c.archived_at IS NOT NULL THEN 'archived' ELSE 'active' END AS "状态",c.created_at AS "创建时间"
    FROM clients c JOIN users u ON u.id=c.user_id`,
  'ADMIN-BIZ-005': follows,
  'ADMIN-BIZ-006': `SELECT p.id,p.created_at AS _order,u.root_code AS "用户",p.category AS "分类",p.content_type AS "文件类型",
    p.size_bytes::text AS "字节数",p.visibility AS "状态",p.created_at AS "创建时间" FROM portfolio_assets p JOIN users u ON u.id=p.user_id`,
  'ADMIN-BIZ-007': `SELECT a.id,a.created_at AS _order,u.root_code AS "用户",a.action AS "操作",a.entity_type AS "类型",
    a.entity_id AS "对象",a.request_id AS "请求编号",a.created_at AS "时间" FROM audit_logs a JOIN users u ON u.id=a.user_id`,
  ...financeLists,
}

const start = `(date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai')`
export const pendingApprovals = `SELECT id,created_at AS _order,module AS "模块",action AS "操作",status AS "状态",created_at AS "时间"
    FROM admin_approval_requests WHERE status='pending' AND action=ANY($3::text[]) AND (requester_id=$1 OR approve_permission=ANY($2::text[]))
    AND (action<>'export' OR payload->>'exportSource' IS NOT DISTINCT FROM $4::text)
    AND (action NOT IN ('adjust','finance.snapshot','finance.difference.resolve') OR payload->>'financeSource' IS NOT DISTINCT FROM $5::text)
    AND (action NOT IN ('flag','flag.rollback','flag.rollout') OR coalesce(payload#>>'{_review,audience}','legacy')=$6)`
const pending = `${pendingApprovals}
    UNION ALL SELECT id,created_at,'tickets','工单',status,created_at FROM support_tickets
    WHERE status='open' AND 'tickets:view'=ANY($2::text[])
    UNION ALL SELECT id,created_at,'privacy','注销申请',status,created_at FROM user_data_requests
    WHERE kind='deletion' AND status IN ('pending','assigned') AND 'privacy:view'=ANY($2::text[])
      AND NOT EXISTS(SELECT FROM admin_approval_requests a WHERE a.action='delete'
        AND a.resource_id=user_data_requests.id::text AND a.status='pending')
    UNION ALL SELECT id,created_at,'security','账号安全事件','open',created_at FROM user_security_events
    WHERE resolved_at IS NULL AND 'security:view'=ANY($2::text[])
    UNION ALL SELECT id,created_at,'finance','对账差异',status,created_at FROM reconciliation_statements s
    WHERE status='discrepancy' AND 'finance:view'=ANY($2::text[])
      AND (NOT EXISTS(SELECT FROM admin_monthly_snapshots m WHERE m.statement_id=s.id)
        OR EXISTS(SELECT FROM reconciliation_items i JOIN settlements b ON b.schedule_id=i.schedule_id
          WHERE i.statement_id=s.id AND b.status<>'cancelled' AND b.outstanding_amount<>0
          AND NOT EXISTS(SELECT FROM reconciliation_items later JOIN admin_monthly_snapshots m ON m.statement_id=later.statement_id
            WHERE later.schedule_id=i.schedule_id AND later.created_at>i.created_at)))`

export const userTotals = {
  用户总数: 'true',
  正常用户: "状态='active'",
  今日新增: `注册时间>=${start}`,
  禁用账户: "状态='disabled'",
}
export const accountReviewCards = {
  全部审批单: 'true',
  待复核: "状态='pending'",
  已批准禁用: "状态='approved' AND 操作='disable'",
  已恢复账户: "状态='approved' AND 操作='restore'",
}
export const dashboardQueueCards = {
  全部待办: 'true',
  待审批生产发布: "操作='release'",
  用户注销申请: "操作 IN ('delete','注销申请')",
  数据导出申请: "操作='export'",
  账号安全事件: "操作='账号安全事件'",
  待审核功能配置: "操作 IN ('flag','flag.rollback','agent.config')",
  工单与财务异常: "操作 IN ('工单','对账差异')",
}
const cards: Record<string, Record<string, string>> = {
  'ADMIN-DASH-002': dashboardQueueCards,
  'ADMIN-USER-001': userTotals,
  'ADMIN-USER-007': {
    全部注销申请: 'true',
    待初审: "状态='pending'",
    '业务/财务核查中': "状态='assigned'",
    '已批准 (冷静期)': "状态='cooldown'",
  },
  'ADMIN-USER-008': {
    全部合并申请: 'true',
    待审核: "状态='pending'",
    已通过: "状态='merged'",
    高风险冲突: "状态='pending' AND (源档期数+源客户数+源待办数+源流水数+源对账单+源资料数)>0",
  },
  'ADMIN-USER-009': accountReviewCards,
  'ADMIN-USER-010': {
    全部导出任务: 'true',
    '等待 / 生成中': "状态='pending'",
    已完成可下载: "状态='ready'",
    '失败 / 过期 / 撤销': "状态 IN ('rejected','expired','revoked')",
  },
}
async function metrics(tx: EntityManager, actor: Actor, channel?: Query['channel']) {
  const ch = channel ?? null
  const [totals] = await tx.query(
    `SELECT count(*) FILTER(WHERE $1::text IS NULL OR EXISTS (
        SELECT 1 FROM user_channel_accounts c WHERE c.user_id=users.id AND c.channel_code=$1 AND c.status='active'
      ))::int AS "用户总数",
      count(*) FILTER(WHERE created_at>=${start}
        AND ($1::text IS NULL OR first_registered_channel=$1))::int AS "今日新增"
    FROM users WHERE canonical_user_id IS NULL`,
    [ch],
  )
  const [extra] = await tx.query(
    `WITH channel_users AS (
      SELECT DISTINCT c.user_id FROM user_channel_accounts c
      WHERE $7::text IS NOT NULL AND c.channel_code=$7 AND c.status='active'
    )
    SELECT count(DISTINCT u.id) FILTER(WHERE r.created_at>=${start})::int AS "DAU",
      count(DISTINCT u.id) FILTER(WHERE r.created_at>=${start}-interval '6 days')::int AS "WAU",
      count(DISTINCT u.id) FILTER(WHERE r.id IS NOT NULL)::int AS "MAU",
      (SELECT count(*)::int FROM schedules WHERE deleted_at IS NULL
        AND ($7::text IS NULL OR user_id IN (SELECT user_id FROM channel_users))) AS "档期总数",
      (SELECT count(*)::int FROM schedules WHERE deleted_at IS NULL AND created_at>=${start}
        AND ($7::text IS NULL OR user_id IN (SELECT user_id FROM channel_users))) AS "今日新增档期",
      (SELECT count(*)::int FROM business_followups WHERE deleted_at IS NULL
        AND ($7::text IS NULL OR user_id IN (SELECT user_id FROM channel_users))) AS "商务跟进",
      (SELECT count(*)::int FROM business_followups WHERE deleted_at IS NULL AND stage NOT IN ('converted','closed')
        AND ($7::text IS NULL OR user_id IN (SELECT user_id FROM channel_users))) AS "待处理商务跟进",
      (SELECT count(*)::int FROM (${pending}) queue) AS "待处理"
    FROM users u
    LEFT JOIN refresh_tokens r ON r.user_id=u.id
      AND r.created_at>=${start}-interval '29 days'
      AND ($7::text IS NULL OR EXISTS (
        SELECT 1 FROM user_channel_accounts c WHERE c.id=r.channel_account_id AND c.channel_code=$7
      ))
    WHERE u.canonical_user_id IS NULL`,
    [actor.id, actor.permissions, actor.approvalActions ?? [], null, null, 'legacy', ch],
  )
  const [channels] =
    await tx.query(`SELECT count(DISTINCT user_id) FILTER(WHERE channel_code='wechat_miniprogram')::int AS "微信小程序",
    count(DISTINCT user_id) FILTER(WHERE channel_code='ios')::int AS "iOS",
    count(DISTINCT user_id) FILTER(WHERE channel_code='android')::int AS "Android",
    count(DISTINCT user_id) FILTER(WHERE channel_code='web')::int AS "Web"
    FROM user_channel_accounts c JOIN users u ON c.user_id=u.id WHERE c.status='active' AND u.canonical_user_id IS NULL`)
  const trend = await tx.query(
    `SELECT to_char(d AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD') AS day,
      (SELECT count(*)::int FROM users WHERE canonical_user_id IS NULL AND created_at>=d AND created_at<d+interval '1 day'
        AND ($1::text IS NULL OR first_registered_channel=$1)) AS users,
      (SELECT count(DISTINCT r.user_id)::int FROM refresh_tokens r JOIN users u ON u.id=r.user_id
        WHERE u.canonical_user_id IS NULL AND r.created_at>=d AND r.created_at<d+interval '1 day'
          AND ($1::text IS NULL OR EXISTS (
            SELECT 1 FROM user_channel_accounts c WHERE c.id=r.channel_account_id AND c.channel_code=$1
          ))) AS active,
      (SELECT count(*)::int FROM schedules WHERE deleted_at IS NULL AND created_at>=d AND created_at<d+interval '1 day'
        AND ($1::text IS NULL OR EXISTS (
          SELECT 1 FROM user_channel_accounts c WHERE c.user_id=schedules.user_id AND c.channel_code=$1 AND c.status='active'
        ))) AS schedules
    FROM generate_series(${start}-interval '6 days',${start},interval '1 day') d`,
    [ch],
  )
  for (const row of trend) {
    totals['新增:' + row.day] = row.users
    totals['活跃:' + row.day] = row.active
    totals['档期:' + row.day] = row.schedules
  }
  if (actor.permissions.includes('tickets:view')) {
    const [tickets] = await tx.query("SELECT count(*)::int AS n FROM support_tickets WHERE status='open'")
    totals.待处理工单 = tickets.n
  }
  if (actor.permissions.includes('finance:view')) {
    const [cny] = await tx.query(`SELECT * FROM (${financeSummarySql}) f WHERE id='CNY'`, [null])
    if (cny)
      Object.assign(totals, {
        合作总报价: cny.合作总报价,
        实际到账: cny.实际到账,
        待收款业务余额: cny.待收款,
      })
  }
  return { ...totals, ...extra, ...channels }
}

async function userDetail(tx: EntityManager, q: Query, actor: Actor) {
  const [owner] = await tx.query('SELECT id FROM users WHERE id::text=$1 OR root_code=$1', [q.id])
  if (!owner) throw new CoreError(404, '用户不存在')
  const args = [owner.id]
  switch (q.tab ?? '1') {
    case '1':
      return paginate(tx, accounts + ' WHERE u.id=$1', args, q)
    case '2':
      return paginate(
        tx,
        `SELECT c.*,platform AS "平台",coalesce(c."状态",'unbound') AS "绑定状态"
      FROM unnest(ARRAY['wechat_miniprogram','web','ios','android']) AS platform
      LEFT JOIN (${identities} WHERE u.id=$1) c ON c."平台"=platform`,
        args,
        q,
      )
    case '3':
      permit(actor, 'sessions:view')
      return paginate(tx, sessions + ' WHERE u.id=$1', args, q)
    case '4':
      permit(actor, 'schedules:view')
      return paginate(tx, schedules(actor) + ' AND u.id=$1', args, q)
    case '5':
      permit(actor, 'todos:view')
      return paginate(tx, tasks + ' AND u.id=$1', args, q)
    case '6':
      permit(actor, 'followups:view')
      return paginate(tx, follows + ' AND u.id=$1', args, q)
    case '7':
      permit(actor, 'finance:view')
      return paginate(tx, financeSummarySql, args, q)
    case '8':
      permit(actor, 'privacy:view')
      return paginate(tx, requests + ' WHERE u.id=$1', args, q)
    case '9':
      permit(actor, 'audit:view', 'privacy:view')
      return paginate(tx, userAudit + ' AND a.resource_id=$1', args, q)
    case '10':
      permit(actor, 'clients:view')
      return paginate(tx, lists['ADMIN-BIZ-004'] + ' WHERE u.id=$1', args, q)
    case '11':
      permit(actor, 'assets:view', 'assets:decrypt_sensitive')
      return paginate(tx, lists['ADMIN-BIZ-006'] + ' WHERE u.id=$1', args, q)
    case '12':
      permit(actor, 'finance:view', 'finance:export')
      return paginate(
        tx,
        financeLists['ADMIN-FIN-002'] + ' WHERE u.id=$2',
        [actor.permissions.includes('finance:export') ? actor.id : null, owner.id],
        q,
      )
    case '13':
      permit(actor, 'finance:view')
      return paginate(tx, financeLists['ADMIN-FIN-003'] + ' WHERE u.id=$1', args, q)
    case '14':
      permit(actor, 'finance:view', 'finance:edit')
      return paginate(tx, financeLists['ADMIN-FIN-004'] + ' WHERE u.id=$1', args, q)
    case '15':
      permit(actor, 'finance:view', 'finance:approve')
      return paginate(tx, financeLists['ADMIN-FIN-005'] + ' WHERE u.id=$1', args, q)
    case '16':
      permit(actor, 'biz_audit:view')
      return paginate(tx, lists['ADMIN-BIZ-007'] + ' WHERE u.id=$1', args, q)
    default:
      throw new CoreError(400, '未知用户标签')
  }
}

export async function readCore(
  tx: EntityManager,
  id: string,
  query: Omit<Query, 'tab'> & { tab?: string },
  actor: Actor,
  exportSource: string | null = null,
  financeSource: string | null = null,
  releaseAudience = 'legacy',
): Promise<Page> {
  permitPage(actor, id)
  const parsed = coreQuery.safeParse(query)
  if (!parsed.success) throw new CoreError(400, '查询参数无效')
  const q = parsed.data
  if (q.differenceId) throw new CoreError(400, '该筛选适用于 V3 原生对账差异')
  if (id === 'ADMIN-USER-002') return userDetail(tx, q, actor)
  if (id === 'ADMIN-USER-010') return cardList(tx, lists[id], [exportSource], q, cards[id])
  if (id === 'ADMIN-FIN-006') return paginate(tx, lists[id], [financeSource], q)
  if (id === 'ADMIN-DASH-002')
    return cardList(
      tx,
      exportSource ? pendingApprovals : pending,
      [
        actor.id,
        actor.permissions,
        actor.approvalActions ?? [],
        exportSource,
        financeSource,
        releaseAudience,
      ],
      q,
      cards[id],
    )
  if (id === 'ADMIN-DASH-001') {
    const page = await paginate(
      tx,
      pending,
      [actor.id, actor.permissions, actor.approvalActions ?? [], null, null, 'legacy'],
      q,
    )
    page.metrics = await metrics(tx, actor, q.channel)
    return page
  }
  if (id === 'ADMIN-FIN-001') {
    const page = await paginate(tx, financeSummarySql, [null], q)
    const cny = page.rows.find((row) => row.id === 'CNY')
    if (cny)
      page.metrics = Object.fromEntries(
        Object.entries(cny).filter(([k]) => !['币种', 'id'].includes(k)),
      ) as Record<string, string>
    return page
  }
  if (id === 'ADMIN-FIN-002')
    return paginate(tx, lists[id], [actor.permissions.includes('finance:export') ? actor.id : null], q)
  if (id === 'ADMIN-BIZ-001') {
    const page = await paginate(
      tx,
      schedules(actor) +
        ` AND ($1::text IS NULL OR s.category=$1)
       AND ($2::date IS NULL OR (
         s.start_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
         AND s.end_at>($2::date::timestamp AT TIME ZONE 'Asia/Shanghai')))`,
      [q.category ?? null, q.date ?? null],
      q,
    )
    const [facet] = await tx.query(`SELECT array_agg(DISTINCT category ORDER BY category) AS categories
      FROM schedules WHERE deleted_at IS NULL`)
    return { ...page, facets: { categories: facet.categories ?? [] } }
  }
  if (id === 'ADMIN-BIZ-002') {
    const page = await paginate(tx, schedules(actor) + ' AND s.id::text=$1', [q.id], q)
    if (!page.total) throw new CoreError(404, '档期不存在')
    return page
  }
  if (id === 'ADMIN-USER-001') {
    const page = await cardList(
      tx,
      lists[id] +
        ` AND ($1::text IS NULL OR u.first_registered_channel=$1)
       AND ($2::text IS NULL OR $2=ANY(p.profession_types))`,
      [q.channel ?? null, q.profession ?? null],
      q,
      cards[id],
    )
    const [facet] = await tx.query(`SELECT array_agg(DISTINCT profession ORDER BY profession) AS professions
      FROM user_profiles p JOIN users u ON p.user_id=u.id CROSS JOIN LATERAL unnest(p.profession_types) AS f(profession)
      WHERE u.canonical_user_id IS NULL AND length(btrim(profession)) BETWEEN 1 AND 100`)
    return { ...page, facets: { professions: facet.professions ?? [] } }
  }
  if (id === 'ADMIN-USER-004')
    return paginate(tx, sessions + ' WHERE ($1::text IS NULL OR c.channel_code=$1)', [q.channel ?? null], q)
  if (id === 'ADMIN-USER-006')
    return paginate(tx, requests + ' WHERE ($1::text IS NULL OR r.kind=$1)', [q.requestKind ?? null], q)
  if (!lists[id]) throw new CoreError(404, '无此页面')
  if (cards[id]) return cardList(tx, lists[id], [], q, cards[id])
  const page = await paginate(tx, lists[id], [], q)
  if (id === 'ADMIN-USER-005') {
    const disables = `FROM admin_audit_events a
      JOIN users u ON u.id::text=a.resource_id
      WHERE a.module='security' AND a.action='disable.executed' AND a.outcome='success'
        AND a.approval_id IS NOT NULL AND a.created_at>=${start}-interval '6 days'`
    const [security] = await tx.query(`SELECT
      count(*) FILTER(WHERE event_type='login_anomaly')::int AS "今日登录异常告警",
      count(*) FILTER(WHERE event_type='login_lockout')::int AS "多次登录失败触发锁定",
      count(*) FILTER(WHERE event_type='device_blocked')::int AS "异常设备拦截",
      (SELECT count(*)::int ${disables}) AS "近 7 日账号禁用记录"
      FROM user_security_events WHERE created_at>=${start}`)
    page.metrics = security
    // Display the already-masked audit note, never the original approval payload.
    page.disableHistory = await tx.query(
      `SELECT a.id,u.root_code AS "rootId",to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "executedAt",
      coalesce((SELECT name FROM admin_users WHERE id=a.actor_admin_id),a.actor_role,'—') AS operator,
      CASE WHEN $1::boolean THEN a.reason END AS "reviewNote" ${disables} ORDER BY a.created_at DESC,a.id LIMIT 5`,
      [actor.permissions.includes('audit:view')],
    )
  }
  return page
}
