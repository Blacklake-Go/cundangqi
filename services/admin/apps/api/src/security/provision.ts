import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { roles } from '@cundangqi/admin-permissions'
import { initializeRoles } from './access'
import { emailSchema, newPasswordSchema } from '@cundangqi/contracts'
import { digest, encryptSecret, hashPassword } from './crypto'

const schema = z
  .object({
    email: emailSchema,
    password: newPasswordSchema,
    totpSecret: z.string(),
    name: z.string().trim().min(1).max(80),
    role: z.enum(roles),
    recoveryCodes: z
      .array(z.string().regex(/^[A-Za-z0-9_-]{22,64}$/))
      .max(10)
      .optional(),
  })
  .strict()

export async function provisionAdmin(db: DataSource, input: z.input<typeof schema>) {
  const data = schema.parse(input)
  const password = await hashPassword(data.password)
  return db.transaction(async (tx) => {
    await initializeRoles(tx)
    const [account] = await tx.query(
      `SELECT id FROM admin_users u WHERE email=$1 AND name=$2
      AND status='pending_enrollment' AND EXISTS
        (SELECT FROM admin_user_roles WHERE admin_id=u.id AND role=$3) FOR UPDATE`,
      [data.email, data.name, data.role],
    )
    const adminId: string = account?.id ?? randomUUID()
    const secret = encryptSecret(adminId, data.totpSecret)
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
    await tx.query('INSERT INTO admin_mfa_credentials(admin_id,encrypted_secret) VALUES($1,$2)', [
      adminId,
      secret,
    ])
    for (const code of data.recoveryCodes ?? []) {
      await tx.query('INSERT INTO admin_recovery_codes(admin_id,code_hash) VALUES($1,$2)', [
        adminId,
        digest(code),
      ])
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

if (require.main === module) {
  provisionLocal().catch(() => {
    console.error('创建本地管理员失败，请检查本地数据库、迁移、账号是否重复以及 SECURITY.md 规定的环境变量。')
    process.exitCode = 1
  })
}
