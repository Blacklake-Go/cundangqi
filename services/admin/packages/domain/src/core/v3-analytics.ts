import type { EntityManager } from 'typeorm'
import type { ListQuery } from '@cundangqi/contracts'
import { CoreError, paginate, type Page } from './policy'
import { v3FinanceSummary } from './v3-read'

const zone = "'Asia/Shanghai'"
const today = `(now() AT TIME ZONE ${zone})::date`
const beginning = (daysAgo: number) => `((${today}-${daysAgo})::timestamp AT TIME ZONE ${zone})`
const visits = `SELECT s.user_id,s.installation_id,s.created_at FROM public.user_sessions s
  JOIN public.users u ON u.id=s.user_id WHERE u.status<>'deleted' AND s.created_at<=now()`
const converted = `SELECT 1 FROM public.schedule_drafts d JOIN public.schedules s
  ON (s.user_id,s.draft_id)=(d.user_id,d.id)
  WHERE (d.user_id,d.followup_id)=(f.user_id,f.id) AND s.deleted_at IS NULL AND s.status<>'cancelled'`

const retention = [1, 3, 7, 14, 30].map((day) =>
  `CASE WHEN max(c.joined)+${day}<${today} THEN round(
    100.0*count(DISTINCT c.id) FILTER(WHERE (v.created_at AT TIME ZONE ${zone})::date=c.joined+${day})
    /count(DISTINCT c.id),2) END "D${day} 留存（%）"`,
).join(',')

const analytics: Record<string, { rows: string; metrics: string; args: unknown[] }> = {
  'ADMIN-DATA-002': {
    rows: `WITH cohorts AS (
      SELECT id,(created_at AT TIME ZONE ${zone})::date joined,
        date_trunc('week',created_at AT TIME ZONE ${zone})::date cohort
      FROM public.users WHERE status<>'deleted' AND created_at<=now()
    ) SELECT cohort id,cohort _order,cohort "注册周",count(DISTINCT c.id) "注册用户",${retention},
      count(DISTINCT c.id) FILTER(WHERE (v.created_at AT TIME ZONE ${zone})::date>=cohort+7
        AND (v.created_at AT TIME ZONE ${zone})::date<cohort+14) "次周回访",
      count(DISTINCT c.id) FILTER(WHERE v.created_at>=now()-interval '24 hours') "24小时活跃",
      count(DISTINCT c.id) FILTER(WHERE v.created_at>=now()-interval '7 days') "7日活跃",
      count(DISTINCT c.id) FILTER(WHERE v.created_at>=now()-interval '30 days') "30日活跃"
      FROM cohorts c LEFT JOIN (${visits}) v ON v.user_id=c.id AND v.created_at>=c.joined::timestamp AT TIME ZONE ${zone}
      GROUP BY cohort`,
    metrics: `WITH activity AS (
      SELECT count(DISTINCT user_id) FILTER(WHERE created_at>=${beginning(1)}
        AND created_at<${beginning(0)})::int d,
        count(DISTINCT user_id) FILTER(WHERE created_at>=${beginning(6)})::int w,
        count(DISTINCT user_id)::int m
      FROM (${visits}) v WHERE created_at>=${beginning(29)}
    ) SELECT d "昨日 DAU（去重）",w "近 7 日 WAU",m "近 30 日 MAU",
      round(100.0*d/nullif(m,0),2)||'%' "用户粘性（DAU / MAU）",
      '按原生会话签发日去重' "昨日 DAU（去重）:说明" FROM activity`,
    args: [],
  },
  'ADMIN-DATA-003': {
    rows: `WITH combinations AS (
      SELECT string_agg(CASE WHEN c.channel='wechat' THEN 'wechat_miniprogram' ELSE c.channel::text END,
        ' + ' ORDER BY c.channel) combo FROM public.user_channel_accounts c
      JOIN public.users u ON u.id=c.user_id WHERE u.status<>'deleted' AND c.created_at<=now() GROUP BY c.user_id
    ) SELECT combo id,combo "平台组合",count(*) "去重人数",
      round(100.0*count(*)/sum(count(*)) OVER(),2) "占比（%）" FROM combinations GROUP BY combo`,
    metrics: `WITH activity AS (
      SELECT v.user_id,count(DISTINCT i.channel)::int channels FROM (${visits}) v
      JOIN public.user_installations i ON (i.id,i.user_id)=(v.installation_id,v.user_id)
      WHERE v.created_at>=${beginning(29)} GROUP BY v.user_id
    ) SELECT count(*)::int "近 30 日去重活跃用户（MAU）",
      count(*) FILTER(WHERE channels>=2)::int "双端及以上协同用户",
      coalesce(sum(channels),0)::int "分端活跃人次回总（未去重）",
      '按原生会话统计，各端独立人数相加' "分端活跃人次回总（未去重）:说明" FROM activity`,
    args: [],
  },
  'ADMIN-DATA-004': {
    rows: `SELECT s.status id,s.status "状态",count(*) "档期数",
      round(100.0*count(*)/sum(count(*)) OVER(),2) "占比（%）",
      round(avg(extract(epoch FROM s.end_at-s.start_at))/3600,2) "平均时长（小时）",
      count(DISTINCT s.user_id) "用户数",count(*) FILTER(WHERE s.status<>'cancelled' AND EXISTS(
        SELECT FROM public.schedule_drafts d JOIN public.business_followups f
        ON (d.user_id,d.followup_id)=(f.user_id,f.id)
        WHERE (s.user_id,s.draft_id)=(d.user_id,d.id) AND f.deleted_at IS NULL
      )) "跟进转化" FROM public.schedules s WHERE s.deleted_at IS NULL AND s.created_at<=now() GROUP BY s.status`,
    metrics: `SELECT count(*)::int "近 30 日新建档期总数",
      round(count(*)::numeric/nullif(count(DISTINCT user_id),0),2) "人均月创建档期数",
      '近 30 日有建档行为的用户' "人均月创建档期数:说明",
      (SELECT round(100.0*count(*) FILTER(WHERE EXISTS(${converted}))/nullif(count(*),0),2)||'%'
        FROM public.business_followups f WHERE f.deleted_at IS NULL
          AND f.created_at>=${beginning(29)} AND f.created_at<=now()) "商务线索转正式档期率",
      round(100.0*count(*) FILTER(WHERE status='completed' AND end_at<=now())
        /nullif(count(*) FILTER(WHERE end_at<=now()),0),2)||'%' "档期完成履约率",
      '本期新建且已到期的档期' "档期完成履约率:说明"
      FROM public.schedules WHERE deleted_at IS NULL AND created_at>=${beginning(29)} AND created_at<=now()`,
    args: [],
  },
  'ADMIN-DATA-005': {
    rows: v3FinanceSummary,
    metrics: `SELECT '¥'||"合作总报价" "商务合作报价总额（未含核减）",
      '¥'||"实际到账" "实际已入账净额（实收口径）",
      '¥'||"待收款" "待收款业务余额（应收未收）",
      '仅人民币，其他币种分行展示' "商务合作报价总额（未含核减）:说明"
      FROM (${v3FinanceSummary}) f WHERE id='CNY'`,
    args: [null],
  },
  'ADMIN-DATA-006': {
    rows: `WITH mau AS (
        SELECT count(DISTINCT user_id)::int AS total FROM (${visits}) v WHERE v.created_at>=${beginning(29)}
      ),
      usage AS (
        SELECT 'schedules' AS id, '档期日历' AS feature, s.user_id FROM public.schedules s
          JOIN public.users u ON u.id=s.user_id
          WHERE u.status<>'deleted' AND s.deleted_at IS NULL AND s.created_at>=${beginning(29)} AND s.created_at<=now()
        UNION ALL
        SELECT 'todos', '待办提醒', t.user_id FROM public.todos t
          JOIN public.users u ON u.id=t.user_id
          WHERE u.status<>'deleted' AND t.deleted_at IS NULL AND t.created_at>=${beginning(29)} AND t.created_at<=now()
        UNION ALL
        SELECT 'clients', '客户档案', c.user_id FROM public.clients c
          JOIN public.users u ON u.id=c.user_id
          WHERE u.status<>'deleted' AND c.deleted_at IS NULL AND c.created_at>=${beginning(29)} AND c.created_at<=now()
        UNION ALL
        SELECT 'followups', '商务跟进', f.user_id FROM public.business_followups f
          JOIN public.users u ON u.id=f.user_id
          WHERE u.status<>'deleted' AND f.deleted_at IS NULL AND f.created_at>=${beginning(29)} AND f.created_at<=now()
        UNION ALL
        SELECT 'ledger', '财务记账', l.user_id FROM public.ledger_entries l
          JOIN public.users u ON u.id=l.user_id
          WHERE u.status<>'deleted' AND l.occurred_at>=${beginning(29)} AND l.occurred_at<=now()
        UNION ALL
        SELECT 'reconciliation', '月度快速对账', r.user_id FROM public.reconciliation_statements r
          JOIN public.users u ON u.id=r.user_id
          WHERE u.status<>'deleted' AND r.created_at>=${beginning(29)} AND r.created_at<=now()
      )
      SELECT u.id, u.feature "功能",
        count(DISTINCT u.user_id)::int "30日活跃用户",
        count(*)::int "使用次数",
        round(count(*)::numeric/nullif(count(DISTINCT u.user_id),0),2) "人均使用次数",
        round(100.0*count(DISTINCT u.user_id)/nullif((SELECT total FROM mau),0),2) "MAU 渗透率（%）",
        '近 30 日原生业务记录' "数据口径"
      FROM usage u GROUP BY u.id, u.feature`,
    metrics: `WITH mau AS (
        SELECT count(DISTINCT user_id)::int AS total FROM (${visits}) v WHERE v.created_at>=${beginning(29)}
      ),
      usage AS (
        SELECT 'schedules' AS id, s.user_id FROM public.schedules s JOIN public.users u ON u.id=s.user_id
          WHERE u.status<>'deleted' AND s.deleted_at IS NULL AND s.created_at>=${beginning(29)} AND s.created_at<=now()
        UNION ALL
        SELECT 'todos', t.user_id FROM public.todos t JOIN public.users u ON u.id=t.user_id
          WHERE u.status<>'deleted' AND t.deleted_at IS NULL AND t.created_at>=${beginning(29)} AND t.created_at<=now()
        UNION ALL
        SELECT 'clients', c.user_id FROM public.clients c JOIN public.users u ON u.id=c.user_id
          WHERE u.status<>'deleted' AND c.deleted_at IS NULL AND c.created_at>=${beginning(29)} AND c.created_at<=now()
        UNION ALL
        SELECT 'followups', f.user_id FROM public.business_followups f JOIN public.users u ON u.id=f.user_id
          WHERE u.status<>'deleted' AND f.deleted_at IS NULL AND f.created_at>=${beginning(29)} AND f.created_at<=now()
        UNION ALL
        SELECT 'ledger', l.user_id FROM public.ledger_entries l JOIN public.users u ON u.id=l.user_id
          WHERE u.status<>'deleted' AND l.occurred_at>=${beginning(29)} AND l.occurred_at<=now()
        UNION ALL
        SELECT 'reconciliation', r.user_id FROM public.reconciliation_statements r JOIN public.users u ON u.id=r.user_id
          WHERE u.status<>'deleted' AND r.created_at>=${beginning(29)} AND r.created_at<=now()
      )
      SELECT (SELECT total FROM mau) "近 30 日去重活跃用户（MAU）",
        count(*)::int "近 30 日核心功能使用总次数",
        count(DISTINCT id)::int "活跃核心模块数",
        '基于近 30 日原生业务表与会话 MAU 计算' "近 30 日核心功能使用总次数:说明"
      FROM usage`,
    args: [],
  },
}

export async function readV3Analytics(tx: EntityManager, id: string, query: ListQuery): Promise<Page> {
  const view = analytics[id]
  if (!view) throw new CoreError(503, '当前页面尚未接入 V3 业务数据')
  const page = await paginate(tx, view.rows, [...view.args], query)
  const [summary] = await tx.query(view.metrics, view.args)
  page.metrics = Object.fromEntries(Object.entries(summary ?? {}).filter(([, value]) => value !== null)) as
    Record<string, string | number>
  return page
}
