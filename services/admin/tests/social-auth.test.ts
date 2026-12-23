import { randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { digest, token } from '../apps/api/src/security/crypto'
import { initializeRoles } from '../apps/api/src/security/access'
import { startTest } from './support'

const INTERNAL_TOKEN = randomBytes(32).toString('hex')
const SAMPLE_PNG_BASE64 = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 0x11),
]).toString('base64')

let ctx: Awaited<ReturnType<typeof startTest>>
let superCookie = ''
let readonlyCookie = ''

async function createAdminSession(role: string) {
  const [user] = await ctx.db.query(
    "INSERT INTO admin_users(email,name,status) VALUES($1,'测试管理员','active') RETURNING id",
    [randomUUID() + '@example.invalid'],
  )
  await ctx.db.query('INSERT INTO admin_user_roles(admin_id,role) VALUES($1,$2)', [user.id, role])
  const raw = token()
  await ctx.db.query(
    `INSERT INTO admin_sessions(admin_id,token_hash,mfa_at,password_verified_at,expires_at)
     VALUES($1,$2,CASE WHEN NOT $3 THEN now() END,CASE WHEN $3 THEN now() END,now()+interval '4 hours')`,
    [user.id, digest(raw), role === 'role_super_admin'],
  )
  return '__Host-cdq-admin=' + raw
}

beforeAll(async () => {
  process.env.SOCIAL_AUTH_INTERNAL_TOKEN = INTERNAL_TOKEN
  delete process.env.WECHAT_MINI_PROGRAM_APP_ID
  delete process.env.WECHAT_MINI_PROGRAM_APP_SECRET
  delete process.env.WECHAT_APP_ID
  delete process.env.WECHAT_APP_SECRET
  ctx = await startTest()
  await ctx.db.transaction((tx) => initializeRoles(tx))
  superCookie = await createAdminSession('role_super_admin')
  readonlyCookie = await createAdminSession('role_readonly_auditor')
})

afterAll(async () => {
  await ctx?.close()
})

it('manages 9 third-party providers with AES-256-GCM encryption, masked echo protection, revision lock, brand icons, and internal runtime API', async () => {
  const http = () => request(ctx.app.getHttpServer())

  // Non-privileged role cannot read social auth settings
  await http().get('/api/v1/admin/social-auth/settings').set('Cookie', readonlyCookie).expect(403)

  // Super admin reads initial settings (5 CN including wechat_miniprogram + 4 Intl)
  const initial = await http()
    .get('/api/v1/admin/social-auth/settings')
    .set('Cookie', superCookie)
    .expect(200)
  expect(initial.body.data.mainlandProviders).toHaveLength(5)
  expect(initial.body.data.intlProviders).toHaveLength(4)
  expect(initial.body.data.mainlandProviders[0].id).toBe('wechat_miniprogram')

  // Save credentials for wechat_miniprogram & douyin
  const mpId = 'app_' + randomBytes(6).toString('hex') + 'cdef'
  const mpCredential = randomBytes(12).toString('hex') + '9876'
  const douyinCredential = randomBytes(12).toString('hex') + '4321'
  const qqCredential = randomBytes(12).toString('hex') + '2468'
  const saved = await http()
    .put('/api/v1/admin/social-auth/settings')
    .set('Cookie', superCookie)
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .send({
      revision: initial.body.data.revision,
      defaultFallbackRegion: 'cn',
      providers: {
        wechat_miniprogram: {
          clientId: mpId,
          clientSecret: mpCredential,
          qrPage: 'pages/auth/login/index',
          qrEnvVersion: 'release',
          enabled: true,
        },
        douyin: {
          clientId: 'aw99887766kuf',
          clientSecret: douyinCredential,
          enabled: true,
        },
        qq: {
          clientId: '123456789',
          clientSecret: qqCredential,
          requestUnionId: true,
          enabled: true,
        },
      },
    })
    .expect(200)

  expect(saved.body.data.revision).not.toBe(initial.body.data.revision)
  const mpView = saved.body.data.providers.wechat_miniprogram
  expect(mpView.status).toBe('online')
  expect(mpView.maskedClientId).toBe('****cdef')
  expect(mpView.maskedSecret).toBe('••••••••9876')
  expect(saved.body.data.providers.qq.requestUnionId).toBe(true)

  // Raw DB record must NEVER store plaintext secret
  const [rawRow] = await ctx.db.query('SELECT providers_json::text AS raw FROM social_auth_settings WHERE id=1')
  expect(rawRow.raw).not.toContain(mpCredential)
  expect(rawRow.raw).not.toContain(douyinCredential)
  expect(rawRow.raw).not.toContain(qqCredential)

  // Stale revision must be rejected with 409
  await http()
    .put('/api/v1/admin/social-auth/settings')
    .set('Cookie', superCookie)
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .send({
      revision: initial.body.data.revision,
      defaultFallbackRegion: 'intl',
    })
    .expect(409)

  // Submitting masked previews must NOT overwrite real encrypted credentials
  const maskedSave = await http()
    .put('/api/v1/admin/social-auth/settings')
    .set('Cookie', superCookie)
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .send({
      revision: saved.body.data.revision,
      providers: {
        wechat_miniprogram: {
          clientId: '****cdef',
          clientSecret: '•'.repeat(8) + '9876',
        },
      },
    })
    .expect(200)
  expect(maskedSave.body.data.providers.wechat_miniprogram.maskedClientId).toBe('****cdef')

  // Internal runtime endpoint requires valid X-Internal-Token and returns decrypted credentials
  await http().get('/api/v1/internal/social-auth/runtime').expect(401)
  await http().get('/api/v1/internal/social-auth/runtime').set('X-Internal-Token', 'wrong').expect(401)
  const runtimeRes = await http()
    .get('/api/v1/internal/social-auth/runtime')
    .set('X-Internal-Token', INTERNAL_TOKEN)
    .expect(200)
  expect(runtimeRes.body.providers.wechat_miniprogram.clientId).toBe(mpId)
  expect(runtimeRes.body.providers.wechat_miniprogram.clientSecret).toBe(mpCredential)
  expect(runtimeRes.body.providers.wechat_miniprogram.enabled).toBe(true)
  expect(runtimeRes.body.providers.qq.requestUnionId).toBe(true)

  // Internal verified hook records verifiedLoginAt
  await http()
    .post('/api/v1/internal/social-auth/verified')
    .set('X-Internal-Token', INTERNAL_TOKEN)
    .send({ provider: 'wechat_miniprogram' })
    .expect(200)
  const afterVerified = await http()
    .get('/api/v1/admin/social-auth/settings')
    .set('Cookie', superCookie)
    .expect(200)
  expect(afterVerified.body.data.providers.wechat_miniprogram.verifiedLoginAt).toBeTruthy()

  // Upload & serve brand icon
  const iconUpload = await http()
    .post('/api/v1/admin/social-auth/brand-icons')
    .set('Cookie', superCookie)
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .send({ contentType: 'image/png', dataBase64: SAMPLE_PNG_BASE64 })
    .expect(200)
  expect(iconUpload.body.data.filename).toMatch(/^[a-f0-9]{32}\.png$/)
  const fetchedIcon = await http()
    .get(iconUpload.body.data.adminUrl)
    .set('Cookie', superCookie)
    .expect(200)
  expect(fetchedIcon.headers['content-type']).toContain('image/png')

  // Operations overview & policy update
  const overview = await http()
    .get('/api/v1/admin/social-auth/operations/overview')
    .set('Cookie', superCookie)
    .expect(200)
  const updatedPolicies = await http()
    .put('/api/v1/admin/social-auth/operations/policies')
    .set('Cookie', superCookie)
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .send({
      revision: overview.body.data.revision,
      autoDirectRegistration: false,
      mandatoryEmailOnboarding: true,
      signupBonusCredits: 0,
      orphanAccountSafety: true,
    })
    .expect(200)
  expect(updatedPolicies.body.data.policies.autoDirectRegistration).toBe(false)
  expect(updatedPolicies.body.data.policies.mandatoryEmailOnboarding).toBe(true)

  // Runtime endpoint propagates updated policies to user-api
  const runtimeAfterPolicy = await http()
    .get('/api/v1/internal/social-auth/runtime')
    .set('X-Internal-Token', INTERNAL_TOKEN)
    .expect(200)
  expect(runtimeAfterPolicy.body.policies.autoDirectRegistration).toBe(false)
  expect(runtimeAfterPolicy.body.policies.mandatoryEmailOnboarding).toBe(true)
})
