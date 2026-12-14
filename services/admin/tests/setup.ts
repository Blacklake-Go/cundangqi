import { randomUUID, randomBytes } from 'node:crypto'
import { launch } from '../scripts/local.mjs'
import { provisionAdmin } from '../apps/api/dist/security'

export default async function setup() {
  const service = await launch(true)
  if (!service) throw Error('Unable to start test service')
  try {
    const { db } = service
    const users = []
    for (let i = 0; i < 15; i++) {
      const credentials = {
        email: randomUUID() + '@example.invalid',
        password: randomBytes(24).toString('hex') + '!a9',
        totpSecret: randomBytes(16)
          .toString('hex')
          .toUpperCase()
          .replace(/[0189]/g, 'Z'),
      }
      const admin = await provisionAdmin(db, {
        ...credentials,
        name: '验收管理员 ' + i,
        role: i === 1 || i === 12 || i === 13 ? 'role_support' : 'role_super_admin',
      })
      users.push({ ...credentials, admin })
    }
    const [user] = await db.query('INSERT INTO users(wechat_openid) VALUES($1) RETURNING id', [randomUUID()])
    await db.query(
      "INSERT INTO user_profiles(user_id,nickname,profession_types) VALUES($1,'回归用户',ARRAY['商业主持'])",
      [user.id],
    )
    await db.query(`INSERT INTO users(first_registered_channel,created_at)
      SELECT channel,date_trunc('day',now(),'Asia/Shanghai')-interval '2 days'
      FROM (VALUES ('wechat_miniprogram'),('web'),('ios')) AS sample(channel)`)
    await db.query(
      "INSERT INTO user_security_events(user_id,event_type,severity) VALUES($1,'device_blocked','high')",
      [user.id],
    )
    const [schedule] = await db.query(
      "INSERT INTO schedules(user_id,title,category,status,start_at,end_at) VALUES($1,'验收档期','拍摄','confirmed',now(),now()+interval '1 hour') RETURNING id",
      [user.id],
    )
    await db.query(
      "INSERT INTO settlements(user_id,schedule_id,receivable_amount,outstanding_amount,status) VALUES($1,$2,1000,1000,'unpaid')",
      [user.id, schedule.id],
    )
    const [article] = await db.query(
      "INSERT INTO announcements(title,body) VALUES('验收草稿','仅隔离测试库') RETURNING id",
    )
    const [source, target, leaving] = await db.query(`INSERT INTO users(wechat_openid,created_at)
      SELECT gen_random_uuid()::text,now()-interval '7 days' FROM generate_series(1,3) RETURNING id`)
    await db.query(
      `INSERT INTO user_merge_records(source_user_id,target_user_id,source_verified_at,target_verified_at,confirmed_at)
      VALUES ($1,$2,now(),now(),now())`,
      [source.id, target.id],
    )
    await db.query(
      `INSERT INTO user_data_requests(user_id,kind,verified_at,confirmed_at)
      VALUES ($1,'deletion',now(),now())`,
      [leaving.id],
    )
    const [sessionOwner, otherSessionOwner] = await db.query(`INSERT INTO users(wechat_openid,created_at)
      SELECT gen_random_uuid()::text,now()-interval '14 days' FROM generate_series(1,2)
      RETURNING id,root_code`)
    await db.query(
      `INSERT INTO user_channel_accounts(user_id,channel_code,app_key) VALUES
        ($1,'web','web'),($1,'ios','ios'),($2,'web','web')`,
      [sessionOwner.id, otherSessionOwner.id],
    )
    await db.query(
      `WITH device AS (
        INSERT INTO user_installations(user_id,channel_account_id,installation_id_hash,os_name,app_version)
        SELECT user_id,id,gen_random_uuid()::text,'Windows','1.2.3' FROM user_channel_accounts
        WHERE user_id=$1 AND channel_code='web' RETURNING id,user_id,channel_account_id
      ) INSERT INTO refresh_tokens(user_id,channel_account_id,installation_id,token_hash,expires_at,last_seen_at)
      SELECT user_id,channel_account_id,id,gen_random_uuid()::text,now()+interval '1 day',now() FROM device
      UNION ALL SELECT user_id,id,NULL,gen_random_uuid()::text,
        CASE WHEN channel_code='ios' THEN now()-interval '1 day' ELSE now()+interval '1 day' END,NULL
      FROM user_channel_accounts WHERE (user_id=$1 AND channel_code IN ('wechat_miniprogram','ios'))
        OR (user_id=$2 AND channel_code='web')`,
      [sessionOwner.id, otherSessionOwner.id],
    )
    process.env.CDQ_E2E = JSON.stringify({
      users,
      sessionRoot: sessionOwner.root_code,
      otherSessionRoot: otherSessionOwner.root_code,
      ids: {
        'ADMIN-USER-002': user.id,
        'ADMIN-BIZ-002': schedule.id,
        'ADMIN-OPS-002': article.id,
        'ADMIN-APP-002': 'web',
        'ADMIN-SYS-002': users[0].admin,
      },
    })
    return service.close
  } catch (e) {
    await service.close()
    throw e
  }
}
