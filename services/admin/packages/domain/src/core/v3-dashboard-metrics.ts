import type { EntityManager } from 'typeorm'
import type { Query } from './policy'
import { v3RegistrationChannel } from './v3-registration'

const zone = "'Asia/Shanghai'"

export async function readV3DashboardMetrics(tx: EntityManager, channel?: Query['channel']) {
  const dbChannel = channel === 'wechat_miniprogram' ? 'wechat' : (channel ?? null)
  const [result] = await tx.query(
    `WITH bounds AS (
      SELECT (now() AT TIME ZONE ${zone})::date AS today
    ), channel_users AS (
      SELECT DISTINCT c.user_id
      FROM public.user_channel_accounts c
      WHERE $1::public.account_channel IS NOT NULL AND c.channel=$1::public.account_channel
    ), recent_users AS (
      SELECT (u.created_at AT TIME ZONE ${zone})::date AS day,count(*)::int AS n
      FROM public.users u,bounds b
      WHERE u.created_at>=((b.today-6)::timestamp AT TIME ZONE ${zone}) AND u.created_at<=now()
        AND ($1::public.account_channel IS NULL OR ${v3RegistrationChannel}=$2::text)
      GROUP BY day
    ), visits AS (
      SELECT s.user_id,(s.created_at AT TIME ZONE ${zone})::date AS day
      FROM public.user_sessions s
      JOIN public.user_installations i ON (i.id,i.user_id)=(s.installation_id,s.user_id)
      CROSS JOIN bounds b
      WHERE s.created_at>=((b.today-29)::timestamp AT TIME ZONE ${zone}) AND s.created_at<=now()
        AND ($1::public.account_channel IS NULL OR i.channel=$1::public.account_channel)
    ), recent_schedules AS (
      SELECT (s.created_at AT TIME ZONE ${zone})::date AS day,count(*)::int AS n
      FROM public.schedules s,bounds b WHERE s.deleted_at IS NULL
        AND s.created_at>=((b.today-6)::timestamp AT TIME ZONE ${zone}) AND s.created_at<=now()
        AND ($1::public.account_channel IS NULL OR s.user_id IN (SELECT user_id FROM channel_users))
      GROUP BY day
    ), recent_visits AS (
      SELECT v.day,count(DISTINCT v.user_id)::int AS n FROM visits v,bounds b WHERE v.day>=b.today-6 GROUP BY v.day
    ), calendar AS (
      SELECT b.today-n AS day FROM bounds b CROSS JOIN generate_series(0,6) n
    ) SELECT (SELECT count(*)::int FROM public.users u WHERE u.created_at<=now()
        AND ($1::public.account_channel IS NULL OR u.id IN (SELECT user_id FROM channel_users))) AS "用户总数",
      coalesce((SELECT n FROM recent_users WHERE day=b.today),0) AS "今日新增",
      (SELECT count(*)::int FROM public.schedules s WHERE s.deleted_at IS NULL AND s.created_at<=now()
        AND ($1::public.account_channel IS NULL OR s.user_id IN (SELECT user_id FROM channel_users))) AS "档期总数",
      coalesce((SELECT n FROM recent_schedules WHERE day=b.today),0) AS "今日新增档期",
      (SELECT count(*)::int FROM public.business_followups f WHERE f.deleted_at IS NULL
        AND ($1::public.account_channel IS NULL OR f.user_id IN (SELECT user_id FROM channel_users))) AS "商务跟进",
      (SELECT count(*)::int FROM public.business_followups f
        WHERE f.deleted_at IS NULL AND f.stage NOT IN ('converted','closed')
          AND ($1::public.account_channel IS NULL OR f.user_id IN (SELECT user_id FROM channel_users))) AS "待处理商务跟进",
      coalesce((SELECT n FROM recent_visits WHERE day=b.today),0) AS "DAU",
      (SELECT count(DISTINCT user_id)::int FROM visits WHERE day>=b.today-6) AS "WAU",
      (SELECT count(DISTINCT user_id)::int FROM visits) AS "MAU",
      c.*,(SELECT jsonb_agg(jsonb_build_object('day',d.day,'users',coalesce(u.n,0),
        'active',coalesce(v.n,0),'schedules',coalesce(s.n,0)) ORDER BY d.day)
        FROM calendar d LEFT JOIN recent_users u ON u.day=d.day LEFT JOIN recent_visits v ON v.day=d.day
        LEFT JOIN recent_schedules s ON s.day=d.day) AS trend
    FROM bounds b CROSS JOIN LATERAL (
      SELECT count(DISTINCT user_id) FILTER(WHERE channel='wechat')::int AS "微信小程序",
        count(DISTINCT user_id) FILTER(WHERE channel='ios')::int AS "iOS",
        count(DISTINCT user_id) FILTER(WHERE channel='android')::int AS "Android",
        count(DISTINCT user_id) FILTER(WHERE channel='web')::int AS "Web"
      FROM public.user_channel_accounts
    ) c`,
    [dbChannel, channel ?? null],
  )
  const { trend, ...metrics } = result
  for (const { day, users, active, schedules } of trend) {
    metrics['新增:' + day] = users
    metrics['活跃:' + day] = active
    metrics['档期:' + day] = schedules
  }
  return metrics
}
