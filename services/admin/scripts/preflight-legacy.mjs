import pg from 'pg'

const source = process.env.CDQ_LEGACY_DATABASE_URL
if (!source) {
  console.error('请通过环境变量 CDQ_LEGACY_DATABASE_URL 注入只读数据库连接。')
  process.exit(1)
}

const checks = {
  usersNonUuid: `SELECT count(*) FROM "User" WHERE NOT pg_input_is_valid(id,'uuid')`,
  duplicatePhoneGroups: `SELECT count(*) FROM
    (SELECT phone FROM "User" WHERE nullif(btrim(phone),'') IS NOT NULL GROUP BY phone HAVING count(*)>1) p`,
  missingScheduleOwners: `SELECT count(*) FROM "Schedule" s LEFT JOIN "User" u ON s."userId"=u.id WHERE u.id IS NULL`,
  missingTodoOwners: `SELECT count(*) FROM "Todo" t LEFT JOIN "User" u ON t."userId"=u.id WHERE u.id IS NULL`,
  invalidTodoScheduleLinks: `SELECT count(*) FROM "Todo" t LEFT JOIN "Schedule" s
    ON s.id=t."scheduleId" AND s."userId"=t."userId" WHERE t."scheduleId" IS NOT NULL AND s.id IS NULL`,
  invalidScheduleTimes: `WITH candidate AS (
    SELECT "startDate" || ' ' || "startTime" AS starts, "endDate" || ' ' || "endTime" AS ends FROM "Schedule"
  ) SELECT count(*) FROM candidate WHERE CASE
    WHEN starts !~ '^\\d{4}-\\d{2}-\\d{2} [0-2]\\d:[0-5]\\d$' OR ends !~ '^\\d{4}-\\d{2}-\\d{2} [0-2]\\d:[0-5]\\d$'
      OR NOT pg_input_is_valid(starts, 'timestamp') OR NOT pg_input_is_valid(ends, 'timestamp') THEN true
    ELSE starts::timestamp>=ends::timestamp END`,
  usersWithoutWeChatIdentity: `SELECT count(*) FROM "User" u
    WHERE NOT EXISTS (SELECT 1 FROM "WechatIdentity" w WHERE w."userId"=u.id)`,
  schedulesNonUuid: `SELECT count(*) FROM "Schedule" WHERE NOT pg_input_is_valid(id,'uuid')`,
  todosNonUuid: `SELECT count(*) FROM "Todo" WHERE NOT pg_input_is_valid(id,'uuid')`,
  schedulesWithoutOwnedCategory: `SELECT count(*) FROM "Schedule" s
    WHERE NOT EXISTS (SELECT 1 FROM "ScheduleCategory" c WHERE c."userId"=s."userId" AND c.key=s.type)`,
  statusesNeedingReview: `SELECT count(*) FROM "Schedule" WHERE status NOT IN ('booked','tentative')`,
  todoPrioritiesOutsideDocumentedLegacyRange: `SELECT count(*) FROM "Todo" WHERE priority NOT BETWEEN 0 AND 3`,
  feeFlagsWithoutReceiptLedger: `SELECT count(*) FROM "Schedule" WHERE "feeStatus" IN ('deposit_paid','fully_paid')`,
  singleOwnerMultipleWeChatApplications: `SELECT count(*) FROM (
    SELECT "userId" FROM "WechatIdentity" GROUP BY "userId" HAVING count(DISTINCT ("channel","appId"))>1
  ) w`,
}

const client = new pg.Client({ connectionString: source, connectionTimeoutMillis: 3000 })
try {
  await client.connect()
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  await client.query("SET LOCAL statement_timeout='5s'")
  const results = {}
  for (const [key, sql] of Object.entries(checks)) {
    const { rows } = await client.query(sql)
    results[key] = Number(rows[0].count)
  }
  await client.query('ROLLBACK')
  console.log(JSON.stringify(results, null, 2))
} catch (err) {
  console.error('源库预检失败（' + (err.code ?? err.name) + '）')
  process.exitCode = 1
} finally {
  await client.end()
}
