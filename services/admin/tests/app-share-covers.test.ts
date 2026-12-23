import { randomBytes } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { provisionAdmin, totp } from '../apps/api/src/security'
import { startTest } from './support'

let ctx: Awaited<ReturnType<typeof startTest>>
beforeAll(async () => {
  ctx = await startTest(true)
}, 120000)
afterAll(async () => await ctx?.close())

function activeCookie(headers: Record<string, unknown>) {
  const raw = headers['set-cookie']
  const list = Array.isArray(raw) ? raw as string[] : raw ? [String(raw)] : []
  const entry = list.find((item) => item.startsWith('__Host-cdq-admin=') && !item.includes('Max-Age=0'))
  if (!entry) throw new Error('missing admin session cookie')
  return entry.split(';')[0]
}

async function login(role: 'role_product_admin' | 'role_support' | 'role_readonly_auditor') {
  const email = `${role}-${randomBytes(4).toString('hex')}@test.local`
  const password = randomBytes(16).toString('base64url') + '#a1'
  const secret = randomBytes(16).toString('hex').toUpperCase().replace(/[0189]/g, 'Z')
  await provisionAdmin(ctx.db, { email, password, role, name: '封面配置验收', totpSecret: secret })
  const api = request(ctx.app.getHttpServer())
  const login = await api.post('/api/v1/admin/auth/login')
    .set('Origin', process.env.ADMIN_ORIGIN!).send({ email, password }).expect(200)
  const raw = login.headers['set-cookie']
  const cookies = Array.isArray(raw) ? raw as string[] : raw ? [String(raw)] : []
  const challenge = cookies.find((item) => item.startsWith('__Host-cdq-mfa='))
  if (!challenge) throw new Error('missing MFA challenge cookie')
  const mfa = await api.post('/api/v1/admin/auth/mfa')
    .set('Origin', process.env.ADMIN_ORIGIN!).set('Cookie', challenge.split(';')[0])
    .send({ code: totp(secret) }).expect(200)
  return activeCookie(mfa.headers)
}

test('share cover settings enforce permissions, persist both image URLs, and audit the change', async () => {
  const productCookie = await login('role_product_admin')
  const supportCookie = await login('role_support')
  const readonlyCookie = await login('role_readonly_auditor')
  const api = request(ctx.app.getHttpServer())
  const path = '/api/v1/admin/app-share-covers'
  const origin = process.env.ADMIN_ORIGIN!

  await api.get(path).set('Cookie', supportCookie).expect(403)
  await api.get(path).set('Cookie', readonlyCookie).expect(403)
  const initial = await api.get(path).set('Cookie', productCookie).expect(200)
  expect(initial.body.data).toMatchObject({ friendImageUrl: null, timelineImageUrl: null, revision: 0, updatedAt: null })

  const invalid = await api.put(path).set('Origin', origin).set('Cookie', productCookie)
    .send({ friendImageUrl: 'http://example.com/friend.jpg', timelineImageUrl: null, revision: 0, reason: '调整封面' })
    .expect(400)
  expect(invalid.body.error.message).toContain('输入格式')

  await api.put(path).set('Origin', origin).set('Cookie', productCookie)
    .send({ friendImageUrl: 'https://cdn.example.com/friend.jpg?signature=sample', timelineImageUrl: null, revision: 0, reason: '禁止带查询参数' })
    .expect(400)

  await api.put(path).set('Origin', origin).set('Cookie', productCookie)
    .send({
      friendImageUrl: 'https://cdn.example.com/friend.jpg',
      timelineImageUrl: 'https://cdn.example.com/moments.jpg',
      revision: 0,
      reason: '统一小程序分享视觉',
    }).expect(200).expect(({ body }) => {
      expect(body.data.friendImageUrl).toBe('https://cdn.example.com/friend.jpg')
      expect(body.data.timelineImageUrl).toBe('https://cdn.example.com/moments.jpg')
      expect(body.data.updatedAt).toEqual(expect.any(String))
      expect(body.data.revision).toBe(1)
    })

  await api.put(path).set('Origin', origin).set('Cookie', productCookie)
    .send({ friendImageUrl: null, timelineImageUrl: null, revision: 0, reason: '陈旧表单不能覆盖' })
    .expect(409)
  const current = await api.get(path).set('Cookie', productCookie).expect(200)
  expect(current.body.data).toMatchObject({
    friendImageUrl: 'https://cdn.example.com/friend.jpg',
    timelineImageUrl: 'https://cdn.example.com/moments.jpg',
    revision: 1,
  })

  const [audit] = await ctx.db.query(
    `SELECT action,resource_id,reason,outcome FROM admin_audit_events
     WHERE module='apps' AND action='app.share-covers.update' ORDER BY created_at DESC LIMIT 1`,
  )
  expect(audit).toMatchObject({ action: 'app.share-covers.update', resource_id: 'mini_program', reason: '统一小程序分享视觉', outcome: 'success' })
})
