import 'reflect-metadata'
import { randomBytes } from 'node:crypto'
import { DataSource } from 'typeorm'
import { createApp } from '../apps/api/src/main'
import { cluster } from '../scripts/database.mjs'
import { createRuntimeRole } from '../scripts/testing-runtime-role.mjs'

export async function startTest(useRuntimeRole = process.env.CDQ_TEST_RUNTIME_ROLE === '1') {
  process.env.ADMIN_MFA_KEY = randomBytes(32).toString('hex')
  process.env.ADMIN_ORIGIN = 'http://localhost:3000'
  delete process.env.ADMIN_MAIL_URL
  delete process.env.ADMIN_MAIL_TOKEN
  delete process.env.ADMIN_SMTP_HOST
  delete process.env.ADMIN_SMTP_PORT
  delete process.env.ADMIN_SMTP_ENCRYPTION
  delete process.env.ADMIN_SMTP_USERNAME
  delete process.env.ADMIN_SMTP_PASSWORD
  delete process.env.ADMIN_SMTP_FROM_EMAIL
  delete process.env.ADMIN_SMTP_FROM_NAME
  const pg = await cluster()
  const db = new DataSource({ type: 'postgres', url: pg.url })
  let runtime = db
  try {
    await db.initialize()
    if (useRuntimeRole) {
      const url = await createRuntimeRole(db, pg.url)
      runtime = await new DataSource({ type: 'postgres', url }).initialize()
    }
    const app = await createApp(runtime)
    return {
      db,
      runtime,
      app,
      close: async () => {
        try {
          await app.close()
          if (runtime !== db) await runtime.destroy()
          await db.destroy()
        } finally {
          await pg.stop()
        }
      },
    }
  } catch (e) {
    if (runtime !== db && runtime.isInitialized) await runtime.destroy()
    if (db.isInitialized) await db.destroy()
    await pg.stop()
    throw e
  }
}
