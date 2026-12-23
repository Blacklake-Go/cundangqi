import { randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'
import { expect, test } from 'vitest'
import { digest, token } from '../apps/api/src/security/crypto'
import { initializeRoles } from '../apps/api/src/security/access'
import { startTest } from './support'

const INTERNAL_TOKEN = randomBytes(24).toString('hex')

async function createAdminSession(t: Awaited<ReturnType<typeof startTest>>, role: string) {
  const [user] = await t.db.query(
    "INSERT INTO admin_users(email,name,status) VALUES($1,'测试管理员','active') RETURNING id",
    [randomUUID() + '@example.invalid'],
  )
  await t.db.query('INSERT INTO admin_user_roles(admin_id,role) VALUES($1,$2)', [user.id, role])
  const raw = token()
  await t.db.query(
    `INSERT INTO admin_sessions(admin_id,token_hash,mfa_at,password_verified_at,expires_at)
     VALUES($1,$2,CASE WHEN NOT $3 THEN now() END,CASE WHEN $3 THEN now() END,now()+interval '4 hours')`,
    [user.id, digest(raw), role === 'role_super_admin'],
  )
  return '__Host-cdq-admin=' + raw
}

test('admin sms settings encrypt credentials, enforce RBAC/internal token, and expose runtime config', async () => {
  const prevToken = process.env.SOCIAL_AUTH_INTERNAL_TOKEN
  process.env.SOCIAL_AUTH_INTERNAL_TOKEN = INTERNAL_TOKEN
  const t = await startTest(true)
  try {
    await t.db.transaction((tx) => initializeRoles(tx))
    const superCookie = await createAdminSession(t, 'role_super_admin')
    const readonlyCookie = await createAdminSession(t, 'role_readonly_auditor')
    const http = () => request(t.app.getHttpServer())
    await http().get('/api/v1/admin/sms/settings').set('Cookie', readonlyCookie).expect(403)
    await http().get('/api/v1/internal/sms/runtime').expect(401)
    await http().get('/api/v1/internal/sms/runtime').set('X-Internal-Token', 'wrong').expect(401)

    const initial = await http()
      .get('/api/v1/internal/sms/runtime')
      .set('X-Internal-Token', INTERNAL_TOKEN)
      .expect(200)
    expect(initial.body.enabled).toBe(false)
    expect(initial.body.regions).toEqual([])

    await http()
      .put('/api/v1/admin/sms/settings')
      .set('Cookie', superCookie)
      .set('Origin', process.env.ADMIN_ORIGIN!)
      .send({ enabled: true, smsAccount: '89741847', templateCodeKey: 'code' })
      .expect(400)

    const ak = 'AKLT' + randomBytes(12).toString('hex')
    const sk = randomBytes(24).toString('base64')
    const saved = await http()
      .put('/api/v1/admin/sms/settings')
      .set('Cookie', superCookie)
      .set('Origin', process.env.ADMIN_ORIGIN!)
      .send({
        enabled: true,
        accessKeyId: ak,
        secretAccessKey: sk,
        smsAccount: '89741847',
        templateCodeKey: 'code',
        cnSign: '青杉文媛',
        cnLoginTemplateId: 'S1T_1y2pbw59qn5du',
      })
      .expect(200)

    expect(saved.body.data.enabled).toBe(true)
    expect(saved.body.data.cnReady).toBe(true)
    expect(saved.body.data.intlReady).toBe(false)
    expect(saved.body.data.regions).toEqual(['+86'])
    expect(saved.body.data.hasAccessKeyId).toBe(true)
    expect(saved.body.data.hasSecretAccessKey).toBe(true)
    expect(saved.body.data.accessKeyIdHint).toBe('****' + ak.slice(-4))
    expect(JSON.stringify(saved.body)).not.toContain(ak)
    expect(JSON.stringify(saved.body)).not.toContain(sk)

    const runtime = await http()
      .get('/api/v1/internal/sms/runtime')
      .set('X-Internal-Token', INTERNAL_TOKEN)
      .expect(200)
    expect(runtime.body.source).toBe('database')
    expect(runtime.body.enabled).toBe(true)
    expect(runtime.body.regions).toEqual(['+86'])
    expect(runtime.body.config.accessKeyId).toBe(ak)
    expect(runtime.body.config.secretKey).toBe(sk)
    expect(runtime.body.config.cn.sign).toBe('青杉文媛')
    expect(runtime.body.config.cn.templates.login).toBe('S1T_1y2pbw59qn5du')

    // Updating non-secret fields keeps existing encrypted AK/SK intact.
    const disabled = await http()
      .put('/api/v1/admin/sms/settings')
      .set('Cookie', superCookie)
      .set('Origin', process.env.ADMIN_ORIGIN!)
      .send({
        enabled: false,
        smsAccount: '89741847',
        templateCodeKey: 'code',
        cnSign: '青杉文媛',
        cnLoginTemplateId: 'S1T_1y2pbw59qn5du',
      })
      .expect(200)
    expect(disabled.body.data.enabled).toBe(false)
    expect(disabled.body.data.hasAccessKeyId).toBe(true)
    expect(disabled.body.data.hasSecretAccessKey).toBe(true)

    const runtimeOff = await http()
      .get('/api/v1/internal/sms/runtime')
      .set('X-Internal-Token', INTERNAL_TOKEN)
      .expect(200)
    expect(runtimeOff.body.enabled).toBe(false)
    expect(runtimeOff.body.config).toBeNull()

    await http()
      .post('/api/v1/internal/sms/status')
      .set('X-Internal-Token', INTERNAL_TOKEN)
      .send({ ok: true, message: '验证码发送成功' })
      .expect(200)
    const afterStatus = await http()
      .get('/api/v1/admin/sms/settings')
      .set('Cookie', superCookie)
      .expect(200)
    expect(afterStatus.body.data.lastVerifiedAt).toBeTruthy()
    expect(afterStatus.body.data.lastSendStatus).toBe('ok')

    const [rawRow] = await t.db.query('SELECT encrypted_access_key_id, encrypted_secret_access_key FROM admin_sms_settings WHERE id = 1')
    expect(rawRow.encrypted_access_key_id).not.toContain(ak)
    expect(rawRow.encrypted_secret_access_key).not.toContain(sk)
  } finally {
    if (prevToken === undefined) delete process.env.SOCIAL_AUTH_INTERNAL_TOKEN
    else process.env.SOCIAL_AUTH_INTERNAL_TOKEN = prevToken
    await t.close()
  }
}, 90_000)
