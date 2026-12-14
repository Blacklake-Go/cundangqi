import type { EntityManager } from 'typeorm'
import { productionCallWindow } from './agent'
import { financeSummarySql } from './core/finance'

const midnight = "(date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai')"
const start = midnight + "-interval '29 days'"
const sessions = `SELECT DISTINCT r.user_id,c.channel_code FROM refresh_tokens r JOIN users u ON u.id=r.user_id
 LEFT JOIN user_channel_accounts c ON c.id=r.channel_account_id WHERE u.canonical_user_id IS NULL AND r.created_at>=${start}`

// Page figures cover the whole authorized population, never just the visible rows.
const queries: Record<string, string> = {
  'ADMIN-DATA-002': `WITH activity AS (SELECT
 count(DISTINCT r.user_id) FILTER(WHERE r.created_at>=${midnight}-interval '1 day' AND r.created_at<${midnight})::int d,
 count(DISTINCT r.user_id) FILTER(WHERE r.created_at>=${midnight}-interval '6 days')::int w,
 count(DISTINCT r.user_id)::int m FROM refresh_tokens r JOIN users u ON u.id=r.user_id WHERE r.created_at>=${start} AND u.canonical_user_id IS NULL)
 SELECT d "昨日 DAU（去重）",w "近 7 日 WAU",m "近 30 日 MAU",round(100.0*d/nullif(m,0),2)||'%' "用户粘性（DAU / MAU）",
 '按刷新令牌签发日去重' "昨日 DAU（去重）:说明" FROM activity`,
  'ADMIN-DATA-003': `WITH users_by_device AS (SELECT user_id,count(channel_code) channels FROM (${sessions}) s GROUP BY user_id)
 SELECT count(*)::int "近 30 日去重活跃用户（MAU）",count(*) FILTER(WHERE channels>=2)::int "双端及以上协同用户",
 coalesce(sum(channels),0)::int "分端活跃人次回总（未去重）",'各端独立人数相加' "分端活跃人次回总（未去重）:说明" FROM users_by_device`,
  'ADMIN-DATA-004': `SELECT count(*)::int "近 30 日新建档期总数",round(count(*)::numeric/nullif(count(DISTINCT user_id),0),2) "人均月创建档期数",
 '近 30 日有建档行为的用户' "人均月创建档期数:说明",
 (SELECT round(100.0*count(converted_schedule_id)/nullif(count(*),0),2)||'%' FROM business_followups WHERE deleted_at IS NULL AND created_at>=${start}) "商务线索转正式档期率",
 round(100.0*count(*) FILTER(WHERE status='completed' AND end_at<=now())/nullif(count(*) FILTER(WHERE end_at<=now()),0),2)||'%' "档期完成履约率",
 '本期新建且已到期的档期' "档期完成履约率:说明" FROM schedules WHERE deleted_at IS NULL AND created_at>=${start}`,
  'ADMIN-DATA-005': `SELECT '¥'||"合作总报价" "商务合作报价总额（未含核减）",'¥'||"实际到账" "实际已入账净额（实收口径）",
 '¥'||"待收款" "待收款业务余额（应收未收）",'仅人民币，其他币种分行展示' "商务合作报价总额（未含核减）:说明"
 FROM (${financeSummarySql}) f WHERE id='CNY'`,
  'ADMIN-AG-001': `SELECT (SELECT count(*)::int FROM ai_platforms) "目标 AI 平台",
 (SELECT count(*)::int FROM agent_tools WHERE status='published') "已发布 Tools",
 (SELECT count(DISTINCT skill_id)::int FROM agent_skill_versions) "已发布 Skills",
 (SELECT count(*)::int FROM user_agent_connections WHERE status='active') "活跃用户连接",
 (SELECT count(*)::int FROM agent_call_logs WHERE environment='PROD' AND created_at>=now()-interval '24 hours') "24h Tool 调用量",
 '仅统计生产调用日志' "24h Tool 调用量:说明"`,
  'ADMIN-AG-010': `WITH calls AS (
    SELECT l.success,l.latency_ms,l.outcome,p.name FROM agent_call_logs l
    JOIN agent_tools t ON t.id=l.tool_id JOIN mcp_servers s ON s.id=t.server_id
    JOIN ai_platforms p ON p.id=s.platform_id WHERE l.audience=$2 AND ${productionCallWindow}
  ), totals AS (
    SELECT count(*)::int calls,round(avg(success::int)*100,2)||'%' "平均成功率",
      percentile_disc(0.95) WITHIN GROUP (ORDER BY latency_ms)||' ms' "P95 响应延迟",
      count(*) FILTER(WHERE outcome='rate_limited')::int "限流触发次数" FROM calls
  ), platforms AS (
    SELECT jsonb_object_agg('调用平台:'||name,total) counts
    FROM (SELECT name,count(*)::int total FROM calls GROUP BY name) grouped
  ), label AS (
    SELECT CASE $1::text WHEN 'today' THEN '今日总调用次数'
      WHEN '30d' THEN '30日总调用次数' ELSE '7日总调用次数' END title
  ) SELECT (to_jsonb(totals)-'calls')||coalesce(platforms.counts,'{}'::jsonb)
    ||jsonb_build_object(label.title,totals.calls,label.title||':说明','生产日志，排除沙箱校验') AS metrics
    FROM totals CROSS JOIN platforms CROSS JOIN label`,
}
export async function readMetrics(tx: EntityManager, pageId: string, period = '7d', audience = 'legacy') {
  const sql = queries[pageId]
  if (!sql) return undefined
  const params = pageId === 'ADMIN-DATA-005' ? [null] : pageId === 'ADMIN-AG-010' ? [period, audience] : []
  const [result] = await tx.query(sql, params)
  const row = pageId === 'ADMIN-AG-010' ? result?.metrics : result
  return Object.fromEntries(Object.entries(row ?? {}).filter(([, v]) => v !== null)) as Record<
    string,
    string | number
  >
}
