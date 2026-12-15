import { randomBytes } from 'node:crypto'
import net from 'node:net'
import { describe, expect, test } from 'vitest'
import {
  hasMailTransport,
  readSmtpConfig,
  sendAdminPasswordResetMail,
  verifySmtpConnection,
} from '../apps/api/src/security/mailer'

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

describe('Admin SMTP mailer', () => {
  test('rejects unencrypted SMTP for non-loopback hosts and incomplete config', () => {
    expect(hasMailTransport({})).toBe(false)
    const ephemeral = randomBytes(12).toString('hex')
    expect(() =>
      readSmtpConfig({
        ADMIN_SMTP_HOST: 'smtp.exmail.qq.com',
        ADMIN_SMTP_PORT: '25',
        ADMIN_SMTP_ENCRYPTION: 'none',
        ADMIN_SMTP_USERNAME: 'support@supdance.com',
        ADMIN_SMTP_PASSWORD: ephemeral,
      }),
    ).toThrow(/loopback/i)
    expect(() =>
      readSmtpConfig({
        ADMIN_SMTP_HOST: 'smtp.exmail.qq.com',
        ADMIN_SMTP_USERNAME: 'support@supdance.com',
      }),
    ).toThrow(/required/i)
  })

  test('verifies SMTP auth and sends UTF-8 reset code email through mock SMTP server', async () => {
    const mock = await startMockSmtp()
    try {
      const ephemeral = randomBytes(12).toString('hex')
      const env: NodeJS.ProcessEnv = {
        ADMIN_SMTP_HOST: '127.0.0.1',
        ADMIN_SMTP_PORT: String(mock.port),
        ADMIN_SMTP_ENCRYPTION: 'none',
        ADMIN_SMTP_USERNAME: 'support@supdance.com',
        ADMIN_SMTP_PASSWORD: ephemeral,
        ADMIN_SMTP_FROM_EMAIL: 'support@supdance.com',
        ADMIN_SMTP_FROM_NAME: '存档期',
      }
      expect(hasMailTransport(env)).toBe(true)

      const verified = await verifySmtpConnection(readSmtpConfig(env)!)
      expect(verified).toEqual({
        host: '127.0.0.1',
        port: mock.port,
        encryption: 'none',
        fromEmail: 'support@supdance.com',
      })

      await sendAdminPasswordResetMail({ to: 'admin@supdance.com', code: '87654321' }, env)
      expect(mock.commands.some((c) => c.startsWith('AUTH PLAIN '))).toBe(true)
      expect(mock.commands).toContain('MAIL FROM:<support@supdance.com>')
      expect(mock.commands).toContain('RCPT TO:<admin@supdance.com>')

      const raw = mock.getData()
      expect(raw).toContain('To: <admin@supdance.com>')
      expect(raw).toContain('From: =?UTF-8?B?')
      const [, base64Body] = raw.split('\r\n\r\n')
      const decoded = Buffer.from(base64Body.replace(/\r\n/g, ''), 'base64').toString('utf8')
      expect(decoded).toContain('87654321')
      expect(decoded).toContain('存档期管理后台')
    } finally {
      await mock.close()
    }
  })
})
