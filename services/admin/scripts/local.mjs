import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { DataSource } from 'typeorm'
import { cluster } from './database.mjs'
import { createRuntimeRole } from './testing-runtime-role.mjs'
import api from '../apps/api/dist/main.js'
import security from '../apps/api/dist/security/index.js'

export async function launch(test = false) {
  const port = test ? 3117 : 3000
  const isolated = test && process.env.CDQ_ISOLATED_E2E === '1'
  const apiPort = isolated ? 4417 : 4100
  const config = '.local/development.json'
  mkdirSync('.local', { recursive: true, mode: 0o700 })
  const random = () => randomBytes(32).toString('hex')
  if (!test && !existsSync(config)) {
    if (existsSync('.local/database/PG_VERSION')) throw Error('请恢复原本地密钥，不能重新生成')
    writeFileSync(config, JSON.stringify({ password: random(), key: random() }), { mode: 0o600, flag: 'wx' })
  }
  const keys = test ? { key: random() } : JSON.parse(readFileSync(config, 'utf8'))
  process.env.ADMIN_MFA_KEY = keys.key
  process.env.ADMIN_ORIGIN = 'http://localhost:' + port
  if (test) {
    delete process.env.ADMIN_MAIL_URL
    delete process.env.ADMIN_MAIL_TOKEN
  }
  const provision = !test && process.argv.includes('--provision')
  const online = provision && existsSync('.local/database/postmaster.pid')
  const pg = online
    ? { url: `postgresql://postgres:${keys.password}@127.0.0.1:55372/postgres`, stop: async () => {} }
    : await cluster(test ? {} : { port: 55372, password: keys.password, dir: '.local/database' })
  const db = new DataSource({ type: 'postgres', url: pg.url })
  let app,
    web,
    runtime = db
  const close = async () => {
    if (web && web.exitCode === null && !web.killed) {
      web.kill('SIGTERM')
      await once(web, 'exit')
    }
    try {
      await app?.close()
      if (runtime !== db && runtime.isInitialized) await runtime.destroy()
      if (db.isInitialized) await db.destroy()
    } finally {
      await pg.stop()
    }
  }
  try {
    await db.initialize()
    if (provision) {
      const {
        ADMIN_EMAIL: email,
        ADMIN_PASSWORD: password,
        ADMIN_NAME: name,
        ADMIN_ROLE: role,
        ADMIN_TOTP_SECRET: totpSecret,
      } = process.env
      await security.provisionAdmin(db, { email, password, name, role, totpSecret })
      console.log('本机管理员已登记')
      await close()
      return
    }
    if (test && process.env.CDQ_TEST_RUNTIME_ROLE === '1') {
      const url = await createRuntimeRole(db, pg.url)
      runtime = await new DataSource({ type: 'postgres', url }).initialize()
    }
    app = await api.createApp(runtime)
    await app.listen(apiPort, '127.0.0.1')
    web = spawn(
      process.execPath,
      ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)],
      {
        cwd: 'apps/admin',
        stdio: 'inherit',
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          NODE_ENV: 'production',
          ...(isolated ? { CDQ_ISOLATED_E2E: '1', ADMIN_API_URL: 'http://127.0.0.1:' + apiPort } : {}),
          NEXT_TELEMETRY_DISABLED: '1',
        },
      },
    )
    for (let n = 0; n < 120; n++) {
      if (web.exitCode !== null) throw Error('Next exited')
      if (
        await fetch('http://127.0.0.1:' + port + '/look-login')
          .then((r) => r.ok)
          .catch(() => false)
      )
        return { db, close, web }
      await new Promise((r) => setTimeout(r, 250))
    }
    throw Error('Next startup timed out')
  } catch (e) {
    await close()
    throw e
  }
}
async function startLocal() {
  const server = await launch().catch(() => {
    console.error('本机启动失败，请检查构建、端口、凭据和数据库迁移。')
    process.exitCode = 1
  })
  if (server) {
    console.log('存档期 Admin http://localhost:3000/look-login')
    let stopped = false
    async function end() {
      if (!stopped) {
        stopped = true
        await server.close()
      }
    }
    process.once('SIGINT', end)
    process.once('SIGTERM', end)
    server.web.once('exit', end)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void startLocal()
