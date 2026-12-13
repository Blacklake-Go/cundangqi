import { expect, it } from 'vitest'
import { startTest } from './support'
import { readManagement } from '../packages/domain/src'

it('measures only mature retention cohorts and deduplicates repeat visits and features', async () => {
  const { db, close } = await startTest()
  try {
    const actor = {
      id: '',
      roles: ['role_super_admin'],
      permissions: ['analytics:view'],
      canAccess: () => true,
    }
    const list = (id: string) =>
      readManagement(db.manager, 'ADMIN-DATA-' + id, { page: 1, pageSize: 20, dir: 'desc' }, actor)
    const [owner] = await db.query(
      "INSERT INTO users(created_at) VALUES(now()-interval '40 days') RETURNING id",
    )
    await db.query('INSERT INTO users DEFAULT VALUES')
    await db.query(
      `INSERT INTO refresh_tokens(user_id,token_hash,created_at,expires_at) SELECT $1,gen_random_uuid()::text,now()-interval '39 days',now() FROM generate_series(1,2)`,
      [owner.id],
    )
    expect((await list('001')).metrics).toMatchObject({ '累计注册用户（去重）': 2, 周期新增注册: 1 })
    expect((await list('003')).metrics).toMatchObject({ '近 30 日去重活跃用户（MAU）': 0 })
    const cohort = await list('002')
    expect(cohort.metrics).toMatchObject({ '昨日 DAU（去重）': 0, '近 30 日 MAU': 0 })
    expect(cohort.rows[0]['D1 留存（%）']).toBeNull()
    expect(cohort.rows[1]).toMatchObject({ 'D1 留存（%）': 100, 'D3 留存（%）': 0 })
    await db.query(
      "INSERT INTO analytics_events(user_id,feature,channel) VALUES($1,'a','ios'),($1,'a','web')",
      [owner.id],
    )
    expect((await list('006')).rows[0]).toMatchObject({
      '30日活跃用户': 1,
      人均使用次数: 2,
      '事件活跃渗透率（%）': 100,
    })
  } finally {
    await close()
  }
})

it('keeps growth cohorts and occupations independent of detail pagination and excludes immature observation days', async () => {
  const { db, close } = await startTest()
  try {
    const midnight = "date_trunc('day',now(),'Asia/Shanghai')"
    const [wechat] = await db.query(`INSERT INTO users(first_registered_channel,created_at)
      VALUES('wechat_miniprogram',${midnight}-interval '8 days'+interval '1 hour') RETURNING id`)
    await db.query(`INSERT INTO users(first_registered_channel,created_at)
      VALUES('web',${midnight}-interval '6 days'),('ios',${midnight}-interval '50 days'),('web',now())`)
    await db.query(
      `INSERT INTO users(canonical_user_id,created_at) VALUES($1,${midnight}-interval '2 days')`,
      [wechat.id],
    )
    await db.query(
      `INSERT INTO user_profiles(user_id,profession_types)
      VALUES($1,ARRAY['主播','主播','商业主持','contact@example.invalid'])`,
      [wechat.id],
    )
    await db.query(
      `INSERT INTO schedules(user_id,title,category,status,start_at,end_at,created_at)
      VALUES($1,'隔离档期','拍摄','confirmed',now(),now()+interval '1 hour',${midnight}-interval '8 days'+interval '2 hours')`,
      [wechat.id],
    )
    await db.query(
      `INSERT INTO refresh_tokens(user_id,token_hash,expires_at,created_at)
      SELECT $1,gen_random_uuid()::text,now()+interval '1 day',${midnight}-interval '1 day' FROM generate_series(1,2)`,
      [wechat.id],
    )
    const actor = {
      id: '',
      roles: ['role_product_admin'],
      permissions: ['analytics:view'],
      canAccess: () => true,
    }
    const list = (period?: '7d' | '30d' | '90d', status?: string) =>
      readManagement(
        db.manager,
        'ADMIN-DATA-001',
        { page: 1, pageSize: 1, dir: 'desc', period, status },
        actor,
      )
    const week = await list('7d')
    expect(week.metrics).toMatchObject({ '累计注册用户（去重）': 4, 周期新增注册: 2 })
    expect(week.growth?.trend).toHaveLength(7)
    expect(week.rows).toMatchObject([{ 首触平台: 'Web 用户端', 新增注册: 2, '7 日留存率': null }])
    const month = await list(undefined, '微信小程序')
    expect(month.metrics?.周期新增注册).toBe(3)
    expect(month.growth?.trend).toHaveLength(30)
    expect(month.growth?.occupations).toEqual(
      expect.arrayContaining([
        { label: '个人主播 / 直播达人', count: 1 },
        { label: '主持人', count: 1 },
        { label: '未填写', count: 2 },
      ]),
    )
    expect(JSON.stringify(month)).not.toContain('contact@example.invalid')
    expect(month.rows).toMatchObject([
      { 首触平台: '微信小程序', 新增注册: 1, 首日建档率: 100, '7 日留存率': 100, 付费转化率: null },
    ])
    const quarter = await list('90d')
    expect(quarter.growth?.trend).toHaveLength(90)
    expect(quarter.growth?.trend.reduce((sum, day) => sum + day.mobile, 0)).toBe(1)
    expect(quarter.metrics?.周期新增注册).toBe(4)
    expect(quarter.rows).toHaveLength(1)
    expect(quarter.total).toBe(3)
  } finally {
    await close()
  }
})

it('builds the Agent Hub top five and platform split from the same production time window', async () => {
  const { db, close } = await startTest()
  try {
    await db.query(`WITH platform AS (INSERT INTO ai_platforms(name) VALUES ('隔离平台') RETURNING id),
      server AS (
        INSERT INTO mcp_servers(platform_id,name,endpoint,transport)
        SELECT id,'隔离服务器','https://example.invalid/mcp','http' FROM platform RETURNING id
      ), tools AS (
        INSERT INTO agent_tools(server_id,name,scope,schema,policy)
        SELECT id,'tool-'||n,'read:test','{}','read' FROM server CROSS JOIN generate_series(1,6) n
        RETURNING id,name
      ) INSERT INTO agent_call_logs(tool_id,environment,success,latency_ms,outcome,created_at)
      SELECT id,'PROD',true,10,'ok',date_trunc('day',now(),'Asia/Shanghai')
      FROM tools CROSS JOIN LATERAL generate_series(1,right(name,1)::int)`)
    await db.query(`INSERT INTO agent_call_logs(tool_id,environment,success,latency_ms,outcome,created_at)
      SELECT id,'PROD',false,90,'rate_limited',now()-interval '10 days' FROM agent_tools WHERE name='tool-1'
      UNION ALL SELECT id,'SANDBOX',true,1,'ok',now() FROM agent_tools WHERE name='tool-1'`)
    const actor = {
      id: '',
      roles: ['role_super_admin'],
      permissions: ['agent_hub:view'],
      canAccess: () => true,
    }
    const usage = (period?: '7d' | '30d' | 'today') =>
      readManagement(db.manager, 'ADMIN-AG-010', { page: 1, pageSize: 20, dir: 'desc', period }, actor)
    const recent = await usage()
    expect(recent.total).toBe(5)
    expect(recent.rows.map((row) => row.调用次数)).toEqual([6, 5, 4, 3, 2])
    expect(recent.metrics).toMatchObject({ '7日总调用次数': 21, '调用平台:隔离平台': 21, 限流触发次数: 0 })
    expect((await usage('today')).metrics).toMatchObject({ 今日总调用次数: 21 })
    expect((await usage('30d')).metrics).toMatchObject({
      '30日总调用次数': 22,
      '调用平台:隔离平台': 22,
      限流触发次数: 1,
    })
  } finally {
    await close()
  }
})
