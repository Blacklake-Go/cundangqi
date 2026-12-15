import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import net from 'node:net'
import tls from 'node:tls'
import type { DataSource } from 'typeorm'

export type SmtpEncryption = 'tls' | 'starttls' | 'none'

export interface SmtpConfig {
  host: string
  port: number
  encryption: SmtpEncryption
  username: string
  password: string
  fromEmail: string
  fromName: string
}

export interface MailPayload {
  to: string
  subject: string
  text: string
}

const SMTP_TIMEOUT_MS = 10_000
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])
const SMTP_CRYPTO_AAD = Buffer.from('admin-smtp:password')

function smtpEncryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const hex = env.ADMIN_MFA_KEY?.trim() ?? ''
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    throw new Error('ADMIN_MFA_KEY is not configured')
  }
  return Buffer.from(hex, 'hex')
}

export function encryptSmtpPassword(plaintext: string, env: NodeJS.ProcessEnv = process.env): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', smtpEncryptionKey(env), iv)
  cipher.setAAD(SMTP_CRYPTO_AAD)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')
}

export function decryptSmtpPassword(encoded: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!encoded) return ''
  const raw = Buffer.from(encoded, 'base64')
  if (raw.length < 29) throw new Error('Invalid encrypted SMTP password')
  const decipher = createDecipheriv('aes-256-gcm', smtpEncryptionKey(env), raw.subarray(0, 12))
  decipher.setAAD(SMTP_CRYPTO_AAD)
  decipher.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
}

export interface StoredSmtpRow {
  enabled: boolean
  host: string
  port: number
  encryption: SmtpEncryption
  username: string
  encrypted_password: string
  from_email: string
  from_name: string
  last_verified_at: Date | string | null
  last_test_status: 'ok' | 'error' | null
  last_test_message: string | null
  updated_at: Date | string
}

export async function readStoredSmtpRow(db: DataSource): Promise<StoredSmtpRow | null> {
  try {
    const rows = (await db.query(
      `SELECT enabled, host, port, encryption, username, encrypted_password,
              from_email, from_name, last_verified_at, last_test_status, last_test_message, updated_at
       FROM admin_smtp_settings WHERE id = 1`,
    )) as StoredSmtpRow[]
    return rows[0] ?? null
  } catch {
    return null
  }
}

export async function resolveRuntimeSmtpConfig(
  db: DataSource,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ config: SmtpConfig | null; source: 'database' | 'env' | 'unconfigured'; disabled: boolean }> {
  const row = await readStoredSmtpRow(db)
  if (row) {
    if (!row.enabled) {
      return { config: null, source: 'database', disabled: true }
    }
    const password = decryptSmtpPassword(row.encrypted_password, env)
    if (!password) {
      return { config: null, source: 'database', disabled: false }
    }
    if (row.encryption === 'none' && !LOOPBACK_HOSTS.has(row.host.toLowerCase())) {
      throw new Error('Plain SMTP is only permitted on loopback hosts')
    }
    return {
      config: {
        host: row.host,
        port: Number(row.port),
        encryption: row.encryption,
        username: row.username,
        password,
        fromEmail: row.from_email,
        fromName: row.from_name,
      },
      source: 'database',
      disabled: false,
    }
  }
  const envConfig = readSmtpConfig(env)
  if (envConfig) {
    return { config: envConfig, source: 'env', disabled: false }
  }
  return { config: null, source: 'unconfigured', disabled: false }
}

export async function hasActiveMailTransport(
  db: DataSource,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  try {
    const resolved = await resolveRuntimeSmtpConfig(db, env)
    if (resolved.config) return true
    if (resolved.disabled) return Boolean(readHttpMailGateway(env))
  } catch {
    return false
  }
  return Boolean(readHttpMailGateway(env))
}

function assertSingleLine(value: string, label: string) {
  if (/[\r\n\0]/.test(value)) throw new Error(`Invalid ${label}`)
  return value
}

function isValidEmail(value: string) {
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)
}

function encodeHeaderWord(value: string) {
  assertSingleLine(value, 'header')
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`
}

function wrapBase64(text: string) {
  const encoded = Buffer.from(text, 'utf8').toString('base64')
  const lines: string[] = []
  for (let index = 0; index < encoded.length; index += 76) {
    lines.push(encoded.slice(index, index + 76))
  }
  return lines.join('\r\n')
}

export function readSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const host = env.ADMIN_SMTP_HOST?.trim() ?? ''
  if (!host) return null
  assertSingleLine(host, 'ADMIN_SMTP_HOST')
  const rawPort = env.ADMIN_SMTP_PORT?.trim() || '465'
  const port = Number(rawPort)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid ADMIN_SMTP_PORT')
  }
  const rawEncryption = (env.ADMIN_SMTP_ENCRYPTION?.trim() || 'tls').toLowerCase()
  if (rawEncryption !== 'tls' && rawEncryption !== 'starttls' && rawEncryption !== 'none') {
    throw new Error('Invalid ADMIN_SMTP_ENCRYPTION')
  }
  if (rawEncryption === 'none' && !LOOPBACK_HOSTS.has(host.toLowerCase())) {
    throw new Error('Plain SMTP is only permitted on loopback hosts')
  }
  const username = assertSingleLine(env.ADMIN_SMTP_USERNAME?.trim() ?? '', 'ADMIN_SMTP_USERNAME')
  const password = env.ADMIN_SMTP_PASSWORD ?? ''
  if (!username || !password) {
    throw new Error('ADMIN_SMTP_USERNAME and ADMIN_SMTP_PASSWORD are required')
  }
  const fromEmail = assertSingleLine(
    env.ADMIN_SMTP_FROM_EMAIL?.trim() || username,
    'ADMIN_SMTP_FROM_EMAIL',
  )
  if (!isValidEmail(fromEmail)) throw new Error('Invalid ADMIN_SMTP_FROM_EMAIL')
  const fromName = assertSingleLine(
    env.ADMIN_SMTP_FROM_NAME?.trim() || '存档期',
    'ADMIN_SMTP_FROM_NAME',
  )
  return {
    host,
    port,
    encryption: rawEncryption,
    username,
    password,
    fromEmail,
    fromName,
  }
}

function readHttpMailGateway(env: NodeJS.ProcessEnv = process.env) {
  const gateway = env.ADMIN_MAIL_URL?.trim() ?? ''
  const credential = env.ADMIN_MAIL_TOKEN?.trim() ?? ''
  if (!gateway || !credential || !gateway.startsWith('https://')) return null
  return { gateway, credential }
}

export function hasMailTransport(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    if (readSmtpConfig(env)) return true
  } catch {
    return false
  }
  return Boolean(readHttpMailGateway(env))
}

class SmtpSession {
  private buffer = ''
  private pending: {
    resolve: (reply: { code: number; lines: string[] }) => void
    reject: (error: Error) => void
  } | null = null
  private completedReplies: { code: number; lines: string[] }[] = []
  private closedError: Error | null = null
  private linesAcc: string[] = []

  constructor(private socket: net.Socket | tls.TLSSocket) {
    this.attachSocket(socket)
  }

  private attachSocket(socket: net.Socket | tls.TLSSocket) {
    socket.setEncoding('utf8')
    socket.setTimeout(SMTP_TIMEOUT_MS)
    socket.on('data', (chunk: string) => this.onData(chunk))
    socket.on('timeout', () => {
      const error = new Error('SMTP connection timed out')
      this.fail(error)
      socket.destroy()
    })
    socket.on('error', (error: Error) => this.fail(error))
    socket.on('close', () => this.fail(new Error('SMTP connection closed unexpectedly')))
  }

  upgradeToTls(servername: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const previous = this.socket
      previous.removeAllListeners('data')
      previous.removeAllListeners('timeout')
      previous.removeAllListeners('error')
      previous.removeAllListeners('close')
      const upgraded = tls.connect(
        {
          socket: previous,
          servername,
          minVersion: 'TLSv1.2',
        },
        () => {
          this.socket = upgraded
          this.attachSocket(upgraded)
          resolve()
        },
      )
      upgraded.once('error', (error) => reject(error))
    })
  }

  private onData(chunk: string) {
    this.buffer += chunk
    while (true) {
      const idx = this.buffer.indexOf('\r\n')
      if (idx === -1) break
      const line = this.buffer.slice(0, idx)
      this.buffer = this.buffer.slice(idx + 2)
      this.linesAcc.push(line)
      const match = /^(\d{3})([ -])/.exec(line)
      if (match && match[2] === ' ') {
        const reply = { code: Number(match[1]), lines: this.linesAcc }
        this.linesAcc = []
        if (this.pending) {
          const waiter = this.pending
          this.pending = null
          waiter.resolve(reply)
        } else {
          this.completedReplies.push(reply)
        }
      }
    }
  }

  private fail(error: Error) {
    if (!this.closedError) this.closedError = error
    if (this.pending) {
      const waiter = this.pending
      this.pending = null
      waiter.reject(error)
    }
  }

  readReply(): Promise<{ code: number; lines: string[] }> {
    if (this.completedReplies.length > 0) {
      return Promise.resolve(this.completedReplies.shift()!)
    }
    if (this.closedError) return Promise.reject(this.closedError)
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject }
    })
  }

  async command(line: string, expectedCodes: number[]): Promise<{ code: number; lines: string[] }> {
    await new Promise<void>((resolve, reject) => {
      this.socket.write(line + '\r\n', (error) => (error ? reject(error) : resolve()))
    })
    const reply = await this.readReply()
    if (!expectedCodes.includes(reply.code)) {
      throw new Error(`SMTP error ${reply.code}`)
    }
    return reply
  }

  close() {
    this.socket.destroy()
  }
}

async function openAuthenticatedSession(config: SmtpConfig): Promise<SmtpSession> {
  const socket: net.Socket | tls.TLSSocket = await new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error)
    if (config.encryption === 'tls') {
      const conn = tls.connect(
        {
          host: config.host,
          port: config.port,
          servername: config.host,
          minVersion: 'TLSv1.2',
        },
        () => {
          conn.off('error', onError)
          resolve(conn)
        },
      )
      conn.setTimeout(SMTP_TIMEOUT_MS, () => {
        conn.destroy(new Error('SMTP TLS connect timeout'))
      })
      conn.once('error', onError)
    } else {
      const conn = net.connect({ host: config.host, port: config.port }, () => {
        conn.off('error', onError)
        resolve(conn)
      })
      conn.setTimeout(SMTP_TIMEOUT_MS, () => {
        conn.destroy(new Error('SMTP connect timeout'))
      })
      conn.once('error', onError)
    }
  })

  const session = new SmtpSession(socket)
  try {
    const greeting = await session.readReply()
    if (greeting.code !== 220) throw new Error(`Unexpected SMTP greeting ${greeting.code}`)
    const ehloHost = config.fromEmail.split('@')[1] || 'localhost'
    let ehlo = await session.command(`EHLO ${ehloHost}`, [250])

    if (config.encryption === 'starttls') {
      await session.command('STARTTLS', [220])
      await session.upgradeToTls(config.host)
      ehlo = await session.command(`EHLO ${ehloHost}`, [250])
    }

    const capabilities = ehlo.lines.join('\n').toUpperCase()
    const plainToken = Buffer.from(`\u0000${config.username}\u0000${config.password}`, 'utf8').toString('base64')
    try {
      await session.command(`AUTH PLAIN ${plainToken}`, [235])
    } catch (plainError) {
      if (!capabilities.includes('LOGIN')) throw plainError
      await session.command('AUTH LOGIN', [334])
      await session.command(Buffer.from(config.username, 'utf8').toString('base64'), [334])
      await session.command(Buffer.from(config.password, 'utf8').toString('base64'), [235])
    }
    return session
  } catch (error) {
    session.close()
    throw error
  }
}

export async function verifySmtpConnection(config?: SmtpConfig): Promise<{
  host: string
  port: number
  encryption: SmtpEncryption
  fromEmail: string
}> {
  const resolved = config ?? readSmtpConfig()
  if (!resolved) throw new Error('SMTP is not configured')
  const session = await openAuthenticatedSession(resolved)
  try {
    await session.command('NOOP', [250])
    await session.command('QUIT', [221]).catch(() => undefined)
  } finally {
    session.close()
  }
  return {
    host: resolved.host,
    port: resolved.port,
    encryption: resolved.encryption,
    fromEmail: resolved.fromEmail,
  }
}

export async function sendSmtpMail(config: SmtpConfig, mail: MailPayload): Promise<void> {
  const to = assertSingleLine(mail.to.trim(), 'recipient')
  if (!isValidEmail(to)) throw new Error('Invalid recipient email')
  const subject = assertSingleLine(mail.subject.trim(), 'subject')
  const fromDomain = config.fromEmail.split('@')[1] || 'supdance.com'
  const headers = [
    `From: ${encodeHeaderWord(config.fromName)} <${config.fromEmail}>`,
    `To: <${to}>`,
    `Subject: ${encodeHeaderWord(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${fromDomain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ]
  const rawMessage = headers.join('\r\n') + '\r\n\r\n' + wrapBase64(mail.text) + '\r\n.'

  const session = await openAuthenticatedSession(config)
  try {
    await session.command(`MAIL FROM:<${config.fromEmail}>`, [250])
    await session.command(`RCPT TO:<${to}>`, [250, 251])
    await session.command('DATA', [354])
    await session.command(rawMessage, [250])
    await session.command('QUIT', [221]).catch(() => undefined)
  } finally {
    session.close()
  }
}

export async function sendAdminPasswordResetMail(
  input: { to: string; code: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const smtp = readSmtpConfig(env)
  if (smtp) {
    await sendSmtpMail(smtp, {
      to: input.to,
      subject: '存档期管理后台密码重置验证码',
      text: [
        '您好，',
        '',
        `您正在重置存档期管理后台登录密码，本次 8 位安全验证码为：${input.code}`,
        '验证码 10 分钟内有效，请勿泄露给他人。如非本人操作，请忽略此邮件并检查账号安全。',
      ].join('\n'),
    })
    return
  }
  const httpGateway = readHttpMailGateway(env)
  if (!httpGateway) throw new Error('Mail transport not configured')
  const result = await fetch(httpGateway.gateway, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {
      authorization: 'Bearer ' + httpGateway.credential,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ to: input.to, template: 'admin-password-reset', code: input.code }),
  }).catch(() => null)
  if (!result?.ok) throw new Error('Mail gateway delivery failed')
}

export async function sendAdminPasswordResetMailWithDb(
  db: DataSource,
  input: { to: string; code: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const resolved = await resolveRuntimeSmtpConfig(db, env)
  if (resolved.config) {
    await sendSmtpMail(resolved.config, {
      to: input.to,
      subject: '存档期管理后台密码重置验证码',
      text: [
        '您好，',
        '',
        `您正在重置存档期管理后台登录密码，本次 8 位安全验证码为：${input.code}`,
        '验证码 10 分钟内有效，请勿泄露给他人。如非本人操作，请忽略此邮件并检查账号安全。',
      ].join('\n'),
    })
    return
  }
  const httpGateway = readHttpMailGateway(env)
  if (!httpGateway) throw new Error('Mail transport not configured')
  const result = await fetch(httpGateway.gateway, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {
      authorization: 'Bearer ' + httpGateway.credential,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ to: input.to, template: 'admin-password-reset', code: input.code }),
  }).catch(() => null)
  if (!result?.ok) throw new Error('Mail gateway delivery failed')
}
