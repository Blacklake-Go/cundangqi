import type { EntityManager } from 'typeorm'
import { schemas } from '@cundangqi/contracts'
import { CoreError, financeSummarySql } from './core'
import type { ReleaseAudience } from './products'
export const operations = {
  announcement: ['ops:create', ''],
  edit: ['ops:edit', ''],
  publish: ['ops:edit', 'ops:approve'],
  withdraw: ['ops:edit', 'ops:approve'],
  notify: ['ops:create', ''],
  template: ['ops:edit', ''],
  legal: ['agreements:edit', 'agreements:approve'],
  ticket: ['tickets:edit', ''],
  claim: ['tickets:edit', ''],
  reply: ['tickets:edit', ''],
} as const
// Mask before pagination builds its searchable representation.
const contactSafe = (field: 't.title' | 't.description' | 'm.body') =>
  `regexp_replace(${field},'[[:alnum:]._%+-]+@[[:alnum:].-]+|[+]?[0-9][0-9 ()-]{7,}[0-9]|(openid|unionid|bearer|token)[ :=]+[a-z0-9._-]+','***','gi')`
// Cohorts under observation stay null until every member has completed that local calendar day.
const retention = [1, 3, 7, 14, 30]
  .map(
    (day) => `CASE WHEN max(c.joined)+${day} < (now() AT TIME ZONE 'Asia/Shanghai')::date
 THEN round(100.0 * count(DISTINCT c.id) FILTER (WHERE (r.created_at AT TIME ZONE 'Asia/Shanghai')::date=c.joined+${day}) / count(DISTINCT c.id),2) END AS "D${day} 留存（%）"`,
  )
  .join(',')
export const operationViews: Record<string, string> = {
  'OPS-001': `SELECT id,title "标题",body "公告内容",app_id "应用",starts_at "生效时间",updated_at _order,
 CASE WHEN status='published' AND starts_at>now() THEN 'scheduled' ELSE status END "状态" FROM announcements`,
  'OPS-003': `SELECT n.id,u.root_code "用户",channel "渠道",n.status "状态",n.created_at "入队时间",n.created_at _order,
 (SELECT count(*) FROM notification_delivery_logs l WHERE l.job_id=n.id AND l.status='delivered') "送达回执" FROM notification_jobs n JOIN users u ON n.user_id=u.id`,
  'OPS-004': `SELECT id,title "模板名称",id "模板 ID",quota "登记配额",'未连接微信网关' "状态" FROM wechat_templates`,
  'OPS-005': `SELECT v.id,d.title "标题",v.version "版本",v.body "正文",v.created_at "发布时间",v.created_at _order,
 (SELECT count(*) FROM user_legal_consents c WHERE c.version_id=v.id) "同意用户数" FROM legal_document_versions v JOIN legal_documents d ON d.id=v.document_id`,
  'OPS-006': `SELECT t.id,coalesce(t.external_root_code,u.root_code) "用户",
 CASE t.category WHEN 'bug' THEN 'Bug 反馈' WHEN 'feature' THEN '功能建议' WHEN 'experience' THEN '体验优化' WHEN 'other' THEN '其他问题' ELSE '客服工单' END "类型",
 ${contactSafe('t.title')} "标题",
 nullif(${contactSafe('t.description')}, '') "反馈内容",
 t.attachments "截图附件",
 t.client_source "来源",
 t.status "状态",t.created_at _order,
 (SELECT a.admin_id FROM support_ticket_assignments a WHERE a.ticket_id=t.id ORDER BY created_at DESC LIMIT 1) "处理人",
 (SELECT jsonb_agg(jsonb_build_object('时间',m.created_at,'回复',${contactSafe('m.body')}) ORDER BY created_at) FROM support_ticket_messages m WHERE m.ticket_id=t.id) "回复记录"
 FROM support_tickets t LEFT JOIN users u ON u.id=t.user_id WHERE t.audience=$1`,
  'DATA-002': `WITH cohorts AS (SELECT id,(created_at AT TIME ZONE 'Asia/Shanghai')::date joined,date_trunc('week',created_at AT TIME ZONE 'Asia/Shanghai') cohort FROM users WHERE canonical_user_id IS NULL)
 SELECT cohort::date id,cohort::date "注册周",cohort _order,count(DISTINCT c.id) "注册用户",${retention},
 count(DISTINCT c.id) FILTER(WHERE r.created_at AT TIME ZONE 'Asia/Shanghai'>=cohort+interval '7 days' AND r.created_at AT TIME ZONE 'Asia/Shanghai'<cohort+interval '14 days') "次周回访",
 count(DISTINCT c.id) FILTER(WHERE r.created_at>=now()-interval '24 hours') "24小时活跃",
 count(DISTINCT c.id) FILTER(WHERE r.created_at>=now()-interval '7 days') "7日活跃",
 count(DISTINCT c.id) FILTER(WHERE r.created_at>=now()-interval '30 days') "30日活跃"
 FROM cohorts c LEFT JOIN refresh_tokens r ON c.id=r.user_id GROUP BY cohort`,
  'DATA-003': `WITH combos AS (SELECT user_id,string_agg(DISTINCT channel_code,' + ' ORDER BY channel_code) combo FROM user_channel_accounts c JOIN users u ON u.id=c.user_id
 WHERE c.status='active' AND u.canonical_user_id IS NULL GROUP BY user_id) SELECT combo id,combo "平台组合",count(*) "去重人数",round(100.0*count(*)/sum(count(*)) OVER(),2) "占比（%）" FROM combos GROUP BY combo`,
  'DATA-004': `SELECT status id,status "状态",count(*) "档期数",round(100.0*count(*)/sum(count(*)) OVER(),2) "占比（%）",round(avg(extract(epoch FROM end_at-start_at))/3600,2) "平均时长（小时）",count(DISTINCT user_id) "用户数", count(*) FILTER(WHERE EXISTS (SELECT FROM business_followups b WHERE b.converted_schedule_id=s.id)) "跟进转化" FROM schedules s WHERE deleted_at IS NULL GROUP BY status`,
  'DATA-005': financeSummarySql,
  'DATA-006': `WITH activity AS (
    SELECT feature,channel,user_id FROM analytics_events e JOIN users u ON e.user_id=u.id
    WHERE e.created_at>=now()-interval '30 days' AND u.canonical_user_id IS NULL)
    SELECT feature id,feature "功能",count(DISTINCT user_id) "30日活跃用户",count(*) "使用次数",
    mode() WITHIN GROUP (ORDER BY channel) "主力渠道",round(count(*)::numeric/count(DISTINCT user_id),2) "人均使用次数",
    round(100.0*count(DISTINCT user_id)/(SELECT count(DISTINCT user_id) FROM activity),2) "事件活跃渗透率（%）"
    FROM activity GROUP BY feature`,
}
export async function operationChange(
  tx: EntityManager,
  action: keyof typeof operations,
  input: unknown,
  actor: string,
  approval?: string,
  audience?: ReleaseAudience,
) {
  if (operations[action][1] && !approval) throw new CoreError(403, '需要审批')
  switch (action) {
    case 'announcement':
    case 'edit': {
      const x = schemas[action].parse(input)
      const args = [x.title, x.body, x.app, x.startsAt]
      const [row] =
        action === 'announcement'
          ? await tx.query(
              'INSERT INTO announcements(title,body,app_id,starts_at) VALUES($1,$2,$3,coalesce($4,now())) RETURNING id',
              args,
            )
          : await tx.query(
              `WITH changed AS (UPDATE announcements SET title=$1,body=$2,app_id=$3,starts_at=coalesce($4,starts_at),updated_at=clock_timestamp() WHERE id=$5 AND status='draft' RETURNING id) SELECT * FROM changed`,
              [...args, schemas.edit.parse(x).id],
            )
      if (!row) throw new CoreError(409, '只能编辑草稿')
      return row
    }
    case 'publish':
    case 'withdraw': {
      const { id } = schemas[action].parse(input)
      const [row] = await tx.query(
        `WITH changed AS (UPDATE announcements SET status=$2,updated_at=now() WHERE id=$1 AND status=$3 RETURNING id) SELECT * FROM changed`,
        [id, action === 'publish' ? 'published' : 'revoked', action === 'publish' ? 'draft' : 'published'],
      )
      if (!row) throw new CoreError(409, '公告状态已变更')
      return row
    }
    case 'template': {
      const x = schemas.template.parse(input)
      return (
        await tx.query('INSERT INTO wechat_templates(id,title,quota) VALUES($1,$2,$3) RETURNING id', [
          x.templateId,
          x.title,
          x.quota,
        ])
      )[0]
    }
    case 'notify': {
      const x = schemas.notify.parse(input)
      const [consent] = await tx.query(
        `SELECT 1 FROM notification_consents c JOIN users u ON c.user_id=u.id
    WHERE u.id=$1 AND u.status='active' AND c.channel=$2 AND c.revoked_at IS NULL AND c.authorized_until>now() FOR UPDATE`,
        [x.userId, x.channel],
      )
      if (!consent) throw new CoreError(403, '没有有效的渠道授权')
      if (x.channel === 'wechat') {
        const [template] = await tx.query(
          'SELECT id FROM wechat_templates WHERE id=$1 AND quota>0 FOR UPDATE',
          [x.templateId],
        )
        if (!template) throw new CoreError(409, '无可用模板或配额')
        await tx.query('UPDATE wechat_templates SET quota=quota-1 WHERE id=$1', [x.templateId])
      }
      return (
        await tx.query(
          'INSERT INTO notification_jobs(user_id,channel,template_id,body) VALUES($1,$2,$3,$4) RETURNING id,status',
          [x.userId, x.channel, x.templateId, x.body],
        )
      )[0]
    }
    case 'legal': {
      const x = schemas.legal.parse(input)
      const [doc] = await tx.query(
        'INSERT INTO legal_documents(title) VALUES($1) ON CONFLICT(title) DO UPDATE SET title=excluded.title RETURNING id',
        [x.title],
      )
      return (
        await tx.query(
          'INSERT INTO legal_document_versions(document_id,version,body,approval_id) VALUES ($1,$2,$3,$4) RETURNING id',
          [doc.id, x.version, x.body, approval],
        )
      )[0]
    }
    case 'ticket': {
      const x = schemas.ticket.parse(input)
      if (audience) {
        const user = await audience.lookupUser?.(x.userId)
        if (!user) throw new CoreError(404, '用户不存在')
        return (
          await tx.query(
            'INSERT INTO support_tickets(title,audience,external_user_id,external_root_code) VALUES($1,$2,$3,$4) RETURNING id',
            [x.title, audience.key, user.id, user.rootCode],
          )
        )[0]
      }
      return (
        await tx.query('INSERT INTO support_tickets(title,user_id) VALUES($1,$2) RETURNING id', [
          x.title,
          x.userId,
        ])
      )[0]
    }
    case 'claim':
    case 'reply': {
      const { id } = schemas[action].parse(input)
      const [row] = await tx.query(
        "SELECT id FROM support_tickets WHERE id=$1 AND status='open' AND audience=$2 FOR UPDATE",
        [id, audience?.key ?? 'legacy'],
      )
      if (!row) throw new CoreError(409, '无待处理工单')
      if (action === 'claim')
        await tx.query('INSERT INTO support_ticket_assignments(ticket_id,admin_id) VALUES ($1,$2)', [
          id,
          actor,
        ])
      else {
        const x = schemas.reply.parse(input)
        const [last] = await tx.query(
          'SELECT admin_id FROM support_ticket_assignments WHERE ticket_id=$1 ORDER BY created_at DESC LIMIT 1',
          [id],
        )
        if (last?.admin_id !== actor) throw new CoreError(403, '请先认领工单')
        await tx.query('INSERT INTO support_ticket_messages(ticket_id,admin_id,body) VALUES ($1,$2,$3)', [
          id,
          actor,
          x.body,
        ])
        if (x.close) await tx.query("UPDATE support_tickets SET status='closed' WHERE id=$1", [id])
      }
      return row
    }
  }
}
