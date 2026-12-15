import { randomBytes } from 'node:crypto'
import net from 'node:net'
import request from 'supertest'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { provisionAdmin, totp } from '../apps/api/src/security'
import { startTest } from './support'

function startMockSmtp() {
  const commands: string[] = []
  let receivedData = ''
  const server = net.createServer((socket) => {
    let buf = ''
    let readingData = false
    socket.write('220 mock.smtp.local ESMTP ready\r\n')
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      while (true) {
        if (readingData) {
          const end = buf.indexOf('\r\n.\r\n')
          if (end === -1) break
          receivedData = buf.slice(0, end)
          buf = buf.slice(end + 5)
          readingData = false
          socket.write('250 2.0.0 queued\r\n')
          continue
        }
        const idx = buf.indexOf('\r\n')
        if (idx === -1) break
        const line = buf.slice(0, idx)
        buf = buf.slice(idx + 2)
        commands.push(line)
        const upper = line.toUpperCase()
        if (upper.startsWith('EHLO ')) {
          socket.write('250-mock.smtp.local\r\n250 AUTH PLAIN LOGIN\r\n')
        } else if (upper.startsWith('AUTH PLAIN ')) {
          socket.write('235 2.7.0 Authentication successful\r\n')
        } else if (upper.startsWith('MAIL FROM:') || upper.startsWith('RCPT TO:') || upper === 'NOOP') {
          socket.write('250 2.1.0 Ok\r\n')
        } else if (upper === 'DATA') {
          readingData = true
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
        } else if (upper === 'QUIT') {
          socket.write('221 2.0.0 Bye\r\n')
          socket.end()
        } else {
          socket.write('500 Unknown command\r\n')
        }
      }
    })
  })
  return new Promise<{
    port: number
    commands: string[]
    getData: () => string
    close: () => Promise<void>
  }>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      resolve({
        port,
        commands,
        getData: () => receivedData,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

let ctx: Awaited<ReturnType<typeof startTest>>
beforeAll(async () => {
  ctx = await startTest(true)
}, 120000)

afterAll(async () => {
  await ctx?.close()
})

function activeCookie(headers: Record<string, unknown>): string {
  const raw = headers['set-cookie']
  const list = Array.isArray(raw) ? (raw as string[]) : raw ? [String(raw)] : []
  const entry = list.find((item) => !item.includes('Max-Age=0') && !item.includes('Expires=Thu, 01 Jan 1970'))
  if (!entry) throw new Error('missing active cookie')
  return entry.split(';')[0]
}

async function loginAs(role: 'role_super_admin' | 'role_support') {
  const email = `${role}-${randomBytes(4).toString('hex')}@test.local`
  const secret = randomBytes(16).toString('base64url') + '#a1'
  const totpSecret = randomBytes(16)
    .toString('hex')
    .toUpperCase()
    .replace(/[0189]/g, 'Z')
  await provisionAdmin(ctx.db, {
    email,
    password: secret,
    role,
    name: role === 'role_super_admin' ? '超管测试' : '客服测试',
    totpSecret,
    recoveryCodes: [randomBytes(24).toString('base64url')],
  })
  const agent = request(ctx.app.getHttpServer())
  const loginRes = await agent
    .post('/api/v1/admin/auth/login')
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .send({ email, password: secret })
    .expect(200)
  if (!loginRes.body.data.mfaRequired) return activeCookie(loginRes.headers)
  const challengeCookie = activeCookie(loginRes.headers)
  const mfaRes = await agent
    .post('/api/v1/admin/auth/mfa')
    .set('Origin', process.env.ADMIN_ORIGIN!)
    .set('Cookie', challengeCookie)
    .send({ code: totp(totpSecret) })
    .expect(200)
  return activeCookie(mfaRes.headers)
}

test('SMTP control panel enforces RBAC, encrypts secrets in DB, verifies handshake, and sends test mail', async () => {
  const supportCookie = await loginAs('role_support')
  const superCookie = await loginAs('role_super_admin')
  const api = request(ctx.app.getHttpServer())
  const origin = process.env.ADMIN_ORIGIN!

  await api.get('/api/v1/admin/smtp/settings').set('Cookie', supportCookie).expect(403)

  const initial = await api.get('/api/v1/admin/smtp/settings').set('Cookie', superCookie).expect(200)
  expect(initial.body.data.source).toBe('unconfigured')
  expect(initial.body.data.hasPassword).toBe(false)

  const mock = await startMockSmtp()
  try {
    const ephemeral = randomBytes(12).toString('hex')

    await api
      .put('/api/v1/admin/smtp/settings')
      .set('Origin', origin)
      .set('Cookie', superCookie)
      .send({
        enabled: true,
        host: 'smtp.exmail.qq.com',
        port: 25,
        encryption: 'none',
        username: 'support@supdance.com',
        password: ephemeral,
        fromEmail: 'support@supdance.com',
        fromName: '存档期',
      })
      .expect(400)

    const saved = await api
      .put('/api/v1/admin/smtp/settings')
      .set('Origin', origin)
      .set('Cookie', superCookie)
      .send({
        enabled: true,
        host: '127.0.0.1',
        port: mock.port,
        encryption: 'none',
        username: 'support@supdance.com',
        password: ephemeral,
        fromEmail: 'support@supdance.com',
        fromName: '存档期',
      })
      .expect(200)

    expect(saved.body.data.source).toBe('database')
    expect(saved.body.data.enabled).toBe(true)
    expect(saved.body.data.hasPassword).toBe(true)
    expect(JSON.stringify(saved.body)).not.toContain(ephemeral)

    const [row] = await ctx.db.query('SELECT encrypted_password FROM admin_smtp_settings WHERE id = 1')
    expect(row.encrypted_password).toBeTruthy()
    expect(row.encrypted_password).not.toContain(ephemeral)

    const updatedWithoutPassword = await api
      .put('/api/v1/admin/smtp/settings')
      .set('Origin', origin)
      .set('Cookie', superCookie)
      .send({
        enabled: true,
        host: '127.0.0.1',
        port: mock.port,
        encryption: 'none',
        username: 'support@supdance.com',
        fromEmail: 'support@supdance.com',
        fromName: '存档期测试',
      })
      .expect(200)
    expect(updatedWithoutPassword.body.data.fromName).toBe('存档期测试')
    expect(updatedWithoutPassword.body.data.hasPassword).toBe(true)

    const verified = await api
      .post('/api/v1/admin/smtp/verify')
      .set('Origin', origin)
      .set('Cookie', superCookie)
      .send({})
      .expect(200)
    expect(verified.body.data.ok).toBe(true)
    expect(verified.body.data.host).toBe('127.0.0.1')

    const sent = await api
      .post('/api/v1/admin/smtp/test-send')
      .set('Origin', origin)
      .set('Cookie', superCookie)
      .send({ to: 'receiver@supdance.com' })
      .expect(200)
    expect(sent.body.data.ok).toBe(true)
    expect(mock.getData()).toContain('To: <receiver@supdance.com>')

    const after = await api.get('/api/v1/admin/smtp/settings').set('Cookie', superCookie).expect(200)
    expect(after.body.data.lastTestStatus).toBe('ok')
    expect(after.body.data.recentAudit.length).toBeGreaterThanOrEqual(4)
    const actions = after.body.data.recentAudit.map((a: { action: string }) => a.action)
    expect(actions).toContain('smtp.settings.update')
    expect(actions).toContain('smtp.verify')
    expect(actions).toContain('smtp.test_send')

    const email = 'reset-' + randomBytes(8).toString('hex') + '@example.invalid'
    const password = randomBytes(20).toString('hex')
    await provisionAdmin(ctx.db, { email, password, role: 'role_super_admin', name: '找回密码测试' })
    const postAuth = (path: string) => api.post('/api/v1/admin/auth/' + path).set('Origin', origin)
    const before = await postAuth('login').send({ email, password }).expect(200)
    await postAuth('reset/request').send({ email }).expect(200)
    const mail = mock.getData()
    expect(mail).toContain('To: <' + email + '>')
    const code = Buffer.from(mail.split('\r\n\r\n')[1], 'base64').toString().match(/\d{8}/)?.[0]
    expect(code).toBeDefined()
    const replacement = 'ordinary words for a long passphrase'
    await postAuth('reset').send({ email, code, password: replacement }).expect(200)
    await postAuth('reset').send({ email, code, password: replacement }).expect(401)
    await api.get('/api/v1/admin/auth/me').set('Cookie', activeCookie(before.headers)).expect(401)
    const signedIn = await postAuth('login').send({ email, password: replacement }).expect(200)
    expect(signedIn.body.data.mfaRequired).toBe(false)
  } finally {
    await mock.close()
  }
}, 90_000)
