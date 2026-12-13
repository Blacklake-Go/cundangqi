import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as upstream } from 'node:http'
import { createServer, request } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { expect, test } from 'vitest'
import { provisionAdmin, totp } from '../apps/api/src/security'
import { startTest } from './support'

test('TLS proxy preserves the verified origin and secure login cookies for the restricted API', async () => {
  const t = await startTest(true)
  const dir = mkdtempSync(join(tmpdir(), 'cdq-release-https-'))
  const originBefore = process.env.ADMIN_ORIGIN
  let proxy: ReturnType<typeof createServer> | undefined
  try {
    const key = join(dir, 'key.pem')
    const cert = join(dir, 'cert.pem')
    const opensslConfig = join(dir, 'openssl.cnf')
    writeFileSync(opensslConfig, '[req]\ndistinguished_name=dn\n[dn]\n[cert]\nsubjectAltName=IP:127.0.0.1\n')
    execFileSync(
      'openssl',
      [
        'req',
        '-new',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=127.0.0.1',
        '-config',
        opensslConfig,
        '-extensions',
        'cert',
        '-out',
        cert,
        '-keyout',
        key,
      ],
      { stdio: 'pipe' },
    )
    const ca = readFileSync(cert)
    await t.app.listen(0, '127.0.0.1')
    const internal = await t.app.getUrl()
    proxy = createServer({ key: readFileSync(key), cert: ca }, (req, res) => {
      const forwarded = upstream(
        internal + req.url,
        { method: req.method, headers: req.headers },
        (response) => {
          res.writeHead(response.statusCode!, response.headers)
          response.pipe(res)
        },
      )
      forwarded.on('error', () => res.writeHead(502).end())
      req.pipe(forwarded)
    })
    await once(proxy.listen(0, '127.0.0.1'), 'listening')
    const origin = 'https://127.0.0.1:' + (proxy.address() as AddressInfo).port
    process.env.ADMIN_ORIGIN = origin
    const email = randomUUID() + '@example.invalid'
    const password = randomBytes(24).toString('base64url') + '#4f'
    const secret = randomBytes(16)
      .toString('hex')
      .toUpperCase()
      .replace(/[0189]/g, 'M')
    await provisionAdmin(t.db, {
      email,
      password,
      name: 'TLS 联调',
      role: 'role_super_admin',
      totpSecret: secret,
    })

    type Reply = { status: number; cookies: string[] }
    const send = (path: string, body?: object, cookie?: string, sender = origin) =>
      new Promise<Reply>((resolve, reject) => {
        const headers: Record<string, string> = { Origin: sender }
        if (body) headers['Content-Type'] = 'application/json'
        if (cookie) headers.Cookie = cookie
        const req = request(
          origin + '/api/v1/admin/auth/' + path,
          { ca, method: body ? 'POST' : 'GET', headers },
          (res) => {
            res.resume()
            res.on('end', () =>
              resolve({ status: res.statusCode!, cookies: res.headers['set-cookie'] ?? [] }),
            )
          },
        )
        req.setTimeout(5000, () => req.destroy(new Error('TLS request timed out')))
        req.on('error', reject)
        req.end(body ? JSON.stringify(body) : undefined)
      })
    const takeCookie = ({ status, cookies }: Reply, key: string) => {
      expect(status).toBe(200)
      const value = cookies.find((v) => v.startsWith(key + '='))
      if (!value) throw Error('Missing secure cookie ' + key)
      for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) expect(value).toContain(flag)
      expect(value).not.toContain('Domain=')
      return value.split(';')[0]
    }
    expect((await send('me')).status).toBe(401)
    expect(
      (await send('login', { email, password }, undefined, 'https://untrusted.example.invalid')).status,
    ).toBe(403)
    const challenge = takeCookie(await send('login', { email, password }), '__Host-cdq-mfa')
    const session = takeCookie(await send('mfa', { code: totp(secret) }, challenge), '__Host-cdq-admin')
    expect((await send('me', undefined, session)).status).toBe(200)
    expect((await send('logout', {}, session)).status).toBe(200)
    expect((await send('me', undefined, session)).status).toBe(401)
  } finally {
    if (originBefore) process.env.ADMIN_ORIGIN = originBefore
    else delete process.env.ADMIN_ORIGIN
    if (proxy?.listening) await new Promise<void>((resolve) => proxy!.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
    await t.close()
  }
}, 90_000)
