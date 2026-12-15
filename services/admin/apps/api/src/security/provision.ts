import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { roles } from '@cundangqi/admin-permissions'
import { initializeRoles } from './access'
import { emailSchema, newPasswordSchema, usesPasswordOnly } from '@cundangqi/contracts'
import { digest, encryptSecret, hashPassword } from './crypto'

const schema = z
  .object({
    email: emailSchema,
    password: newPasswordSchema,
    totpSecret: z.string().optional(),
    name: z.string().trim().min(1).max(80),
    role: z.enum(roles),
    recoveryCodes: z
      .array(z.string().regex(/^[A-Za-z0-9_-]{22,64}$/))
      .max(10)
      .optional(),
  })
  .strict()

export async function provisionAdmin(db: DataSource, input: z.input<typeof schema>, firstOnly = false) {
  const data = schema.parse(input)
  const passwordOnly = usesPasswordOnly([data.role])
  if (!passwordOnly && !data.totpSecret) throw new Error('此管理员角色必须登记 TOTP')
  const password = await hashPassword(data.password)
  return db.transaction(async (tx) => {
    if (firstOnly) {
      await tx.query('SELECT pg_advisory_xact_lock(60712713)')
      const [row] = await tx.query('SELECT EXISTS(SELECT FROM admin_users) AS initialized')
      if (data.role !== 'role_super_admin' || row.initialized) {
        throw new Error('仅允许初始化空库的首位超级管理员')
      }
    }
    await initializeRoles(tx)
    const [account] = await tx.query(
      `SELECT id FROM admin_users u WHERE email=$1 AND name=$2
      AND status='pending_enrollment' AND EXISTS
        (SELECT FROM admin_user_roles WHERE admin_id=u.id AND role=$3) FOR UPDATE`,
      [data.email, data.name, data.role],
    )
    const adminId: string = account?.id ?? randomUUID()
    if (account) {
      await tx.query("UPDATE admin_users SET status='active' WHERE id=$1", [adminId])
    } else {
      await tx.query('INSERT INTO admin_users(id,name,email) VALUES($1,$2,$3)', [
        adminId,
        data.name,
        data.email,
      ])
      await tx.query('INSERT INTO admin_user_roles(admin_id,role) VALUES($1,$2)', [adminId, data.role])
    }
    await tx.query('INSERT INTO admin_credentials(admin_id,password_hash) VALUES($1,$2)', [adminId, password])
    if (!passwordOnly && data.totpSecret) {
      await tx.query('INSERT INTO admin_mfa_credentials(admin_id,encrypted_secret) VALUES($1,$2)', [
        adminId,
        encryptSecret(adminId, data.totpSecret),
      ])
      for (const code of data.recoveryCodes ?? []) {
        await tx.query('INSERT INTO admin_recovery_codes(admin_id,code_hash) VALUES($1,$2)', [adminId, digest(code)])
      }
    }
    await tx.query(
      `INSERT INTO admin_audit_events(module,action,resource_type,resource_id,request_id,outcome,after_diff)
      VALUES('admins','provision','admin',$1,$2,'success',$3)`,
      [adminId, randomUUID(), { role: data.role }],
    )
    return adminId
  })
}

async function provisionLocal() {
  const env = process.env
  if (
    env.NODE_ENV === 'production' ||
    !env.DATABASE_URL ||
    !['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.DATABASE_URL).hostname)
  ) {
    throw new Error('仅用于本地数据库')
  }
  const db = await new DataSource({ type: 'postgres', url: env.DATABASE_URL }).initialize()
  try {
    await provisionAdmin(
      db,
      schema.parse({
        email: env.ADMIN_EMAIL,
        password: env.ADMIN_PASSWORD,
        totpSecret: env.ADMIN_TOTP_SECRET,
        role: env.ADMIN_ROLE,
        name: env.ADMIN_NAME,
        recoveryCodes: env.ADMIN_RECOVERY_CODES?.split(','),
      }),
    )
    console.log('已创建本地管理员')
  } finally {
    await db.destroy()
  }
}

async function bootstrapFirstAdmin() {
  const { NODE_ENV, DATABASE_URL } = process.env
  if (
    NODE_ENV !== 'production' ||
    !DATABASE_URL ||
    new URL(DATABASE_URL).pathname !== '/cundangqi_admin' ||
    process.stdin.isTTY
  ) {
    throw new Error('首位管理员初始化需要生产管理库和安全标准输入')
  }
  const input = schema.parse(JSON.parse(readFileSync(0, 'utf8')))
  const db = await new DataSource({ type: 'postgres', url: DATABASE_URL }).initialize()
  try {
    await provisionAdmin(db, input, true)
    console.log('首位管理员已创建，可使用密码登录')
  } finally {
    await db.destroy()
  }
}

if (require.main === module) {
  const bootstrap = process.argv.length === 3 && process.argv[2] === '--bootstrap-first'
  const provision = bootstrap ? bootstrapFirstAdmin : provisionLocal
  provision().catch(() => {
    console.error(
      bootstrap
        ? '管理员初始化失败。请核对管理库、账号状态和安全输入。'
        : '创建本地管理员失败，请检查本地数据库、迁移、账号是否重复以及 SECURITY.md 规定的环境变量。',
    )
    process.exitCode = 1
  })
}
