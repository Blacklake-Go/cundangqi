import type { EntityManager } from 'typeorm'
import { growthDataSchema, type ListQuery, type Result } from '@cundangqi/contracts'
import { CoreError, paginate } from './core/policy'
import { v3RegistrationChannel } from './core/v3-registration'

const timezone = "'Asia/Shanghai'"
const profession = `CASE lower(btrim(chosen.label))
  WHEN 'streamer' THEN '个人主播 / 直播达人' WHEN '主播' THEN '个人主播 / 直播达人'
  WHEN 'actor' THEN '演员 / 演艺人员' WHEN '演员' THEN '演员 / 演艺人员'
  WHEN 'model' THEN '模特' WHEN '平面模特' THEN '模特' WHEN '模特' THEN '模特'
  WHEN 'creator' THEN '自媒体创作者 / KOL' WHEN '自媒体创作者' THEN '自媒体创作者 / KOL'
  WHEN 'host' THEN '主持人' WHEN '商业主持' THEN '主持人' WHEN '主持人' THEN '主持人'
  WHEN '' THEN '未填写' ELSE CASE WHEN chosen.label IS NULL THEN '未填写' ELSE '其他职业' END END`

export async function readGrowth(
  tx: EntityManager,
  query: ListQuery,
  source: 'legacy' | 'v3',
): Promise<Result> {
  const period = query.period ?? '30d'
  if (period === 'today') throw new CoreError(400, '用户增长支持近 7、30 和 90 日')
  const days = Number(period.slice(0, -1))
  const native = source === 'v3'
  const scope = `WITH bounds AS (
    SELECT (now() AT TIME ZONE ${timezone})::date AS today
  ), recent AS (
    SELECT u.id,u.created_at,(u.created_at AT TIME ZONE ${timezone})::date AS day,
      ${native ? v3RegistrationChannel : 'u.first_registered_channel'} AS channel
    FROM public.users u CROSS JOIN bounds
    WHERE u.created_at>=((today-($1::int-1))::timestamp AT TIME ZONE ${timezone}) AND u.created_at<=now()
      ${native ? '' : 'AND u.canonical_user_id IS NULL'}
  ), activity AS (
    SELECT r.*,today,
      CASE WHEN day<today THEN EXISTS (SELECT FROM public.schedules s WHERE s.user_id=r.id AND s.deleted_at IS NULL
        AND s.created_at>=r.created_at AND s.created_at<((day+1)::timestamp AT TIME ZONE ${timezone})) END AS activated
    FROM recent r CROSS JOIN bounds
  )`
  const [summary] = await tx.query(
    `${scope}, daily AS (
      SELECT day,count(*) FILTER(WHERE channel='wechat_miniprogram')::int AS mini,
        count(*) FILTER(WHERE channel='web')::int AS web,count(*) FILTER(WHERE channel IN('ios','android'))::int AS mobile,
        count(*) FILTER(WHERE channel IS NULL OR channel NOT IN('wechat_miniprogram','web','ios','android'))::int AS unknown
      FROM recent GROUP BY day
    ), occupations AS (
      SELECT label,count(DISTINCT id)::int AS count FROM (
        SELECT r.id,${profession} AS label FROM recent r LEFT JOIN public.user_profiles p ON p.user_id=r.id
        LEFT JOIN LATERAL unnest(${native ? 'ARRAY[p.profession]' : 'p.profession_types'}) AS chosen(label) ON true
      ) x GROUP BY label
    ) SELECT
      (SELECT count(*)::int FROM public.users WHERE created_at<=now() ${native ? '' : 'AND canonical_user_id IS NULL'}) AS total,
      count(*)::int AS added,
      round(100.0*count(*) FILTER(WHERE channel='wechat_miniprogram')/nullif(count(*),0),2)::text AS mini_share,
      round(100.0*count(*) FILTER(WHERE activated)/nullif(count(activated),0),2)::text AS activation,
      (SELECT jsonb_agg(jsonb_build_object('date',calendar.day,'miniProgram',coalesce(mini,0),
        'web',coalesce(web,0),'mobile',coalesce(mobile,0),'unknown',coalesce(unknown,0)) ORDER BY calendar.day)
        FROM (SELECT today-n AS day FROM bounds CROSS JOIN generate_series(0,$1::int-1) n) calendar
        LEFT JOIN daily USING(day)) AS trend,
      coalesce((SELECT jsonb_agg(to_jsonb(o) ORDER BY count DESC,label) FROM occupations o),'[]'::jsonb) AS occupations
    FROM activity`,
    [days],
  )
  const rows = `${scope}, channels AS (
    SELECT *,CASE WHEN channel='wechat_miniprogram' THEN '微信小程序' WHEN channel='web' THEN 'Web 用户端'
      WHEN channel IN ('ios','android') THEN 'iOS / Android' ELSE '未知' END AS platform,
      CASE WHEN day+7<today THEN EXISTS(SELECT FROM public.${native ? 'user_sessions' : 'refresh_tokens'} s
        WHERE s.user_id=activity.id AND s.created_at>=((day+7)::timestamp AT TIME ZONE ${timezone})
          AND s.created_at<((day+8)::timestamp AT TIME ZONE ${timezone})) END AS returned
    FROM activity
  ) SELECT platform AS id,platform AS "首触平台",NULL::text AS "获客渠道",count(*)::int AS "新增注册",
    count(*)::int AS _order,
    round(100.0*count(*) FILTER(WHERE activated)/nullif(count(activated),0),2) AS "首日建档率",
    round(100.0*count(*) FILTER(WHERE returned)/nullif(count(returned),0),2) AS "7 日留存率",
    NULL::numeric AS "付费转化率" FROM channels WHERE ($2::text='' OR platform=$2) GROUP BY platform`
  const result = await paginate(tx, rows, [days, query.status ?? ''], { ...query, status: undefined })
  return {
    ...result,
    growth: growthDataSchema.parse({ trend: summary.trend, occupations: summary.occupations }),
    metrics: {
      '累计注册用户（去重）': summary.total,
      周期新增注册: summary.added,
      '周期新增注册:说明': `含今日的 ${days} 个自然日`,
      '首端注册占比（小程序）': summary.mini_share === null ? '—' : summary.mini_share + '%',
      新用户首日建档率: summary.activation === null ? '—' : summary.activation + '%',
      '新用户首日建档率:说明': '注册当日创建档期，排除今天',
    },
  }
}
