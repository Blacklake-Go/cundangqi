import { randomInt } from 'node:crypto'
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common'
import { DataSource, type EntityManager } from 'typeorm'
import type { Response } from 'express'
import { changePasswordSchema, loginSchema, mfaSchema, resetRequestSchema, resetSchema, usesPasswordOnly } from '@cundangqi/contracts'
import { ACCESS, adminFor, Authenticated, type AdminRequest } from './access'
import { audit } from './audit'
import { digest, hashPassword, matchStep, resetHash, token, verifyPassword } from './crypto'
import { CHALLENGE, SESSION, cookie, throttle } from './guard'
import { hasActiveMailTransport, sendAdminPasswordResetMailWithDb } from './mailer'

const publicAuth = () => SetMetadata(ACCESS, 'public')
const flags = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' } as const
const invalid = () => new UnauthorizedException('凭证无效或已过期')
const badLogin = () => new UnauthorizedException('邮箱或密码不正确')
async function newSession(tx: EntityManager, id: string, value: string, verification: 'password' | 'challenge' | Date) {
  const seconds = verification === 'challenge' ? 300 : 8 * 3600
  await tx.query(
    `INSERT INTO admin_sessions(admin_id,token_hash,expires_at,mfa_at,password_verified_at)
    VALUES($1,$2,now()+$3*interval '1 second',$4,CASE WHEN $5 THEN now() END)`,
    [id, digest(value), seconds, verification instanceof Date ? verification : null, verification === 'password'],
  )
  return seconds * 1000
}

async function savePassword(tx: EntityManager, adminId: string, password: string) {
  await tx.query('UPDATE admin_credentials SET password_hash=$2,changed_at=now() WHERE admin_id=$1', [adminId, password])
  await tx.query('DELETE FROM admin_password_resets WHERE admin_id=$1', [adminId])
  await tx.query('UPDATE admin_sessions SET revoked_at=now() WHERE admin_id=$1 AND revoked_at IS NULL', [adminId])
}

async function verifyFactor(tx: EntityManager, adminId: string, code: string, stepUp: boolean) {
  if (!stepUp && code.length > 6) {
    const [used] = await tx.query(
      `WITH used AS (
      UPDATE admin_recovery_codes SET used_at=now()
      WHERE admin_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING admin_id
    ) SELECT * FROM used`,
      [adminId, digest(code)],
    )
    if (!used) throw invalid()
    // Recovery permits a restricted session but never grants a recent TOTP step-up.
    return new Date(0)
  }
  if (!/^\d{6}$/.test(code)) throw invalid()
  const [factor] = await tx.query('SELECT * FROM admin_mfa_credentials WHERE admin_id=$1 FOR UPDATE', [
    adminId,
  ])
  if (!factor) throw invalid()
  const step = matchStep(adminId, factor.encrypted_secret, code)
  if (!step || step <= Number(factor.last_step)) throw invalid()
  await tx.query('UPDATE admin_mfa_credentials SET last_step=$2 WHERE admin_id=$1', [adminId, step])
  return new Date()
}

@Controller('api/v1/admin/auth')
export class AdminAuthController {
  constructor(@Inject(DataSource) private db: DataSource) {}

  @Get('me')
  @Authenticated()
  me(@Req() req: AdminRequest) {
    return req.admin
  }

  @Post('login')
  @HttpCode(200)
  @publicAuth()
  async login(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const input = loginSchema.parse(body)
    await throttle(this.db, 'login:' + input.email, 20, 300)
    const [account] = await this.db.query(
      `SELECT u.id,c.password_hash FROM admin_users u
      JOIN admin_credentials c ON c.admin_id=u.id WHERE u.email=$1 AND u.status='active'`,
      [input.email],
    )
    if (!(await verifyPassword(input.password, account?.password_hash))) throw badLogin()
    const value = token()
    const { maxAge, mfaRequired } = await this.db.transaction(async (tx) => {
      // Recheck after scrypt and serialize against concurrent password resets.
      const [valid] = await tx.query(
        `SELECT c.admin_id FROM admin_users u JOIN admin_credentials c ON c.admin_id=u.id
        WHERE u.id=$1 AND u.status='active' AND c.password_hash=$2 FOR UPDATE OF u,c`,
        [account.id, account.password_hash],
      )
      if (!valid) throw badLogin()
      await tx.query(
        `UPDATE admin_sessions SET revoked_at=now() WHERE token_hash IN ($1,$2)
        AND revoked_at IS NULL`,
        [cookie(req, SESSION), cookie(req, CHALLENGE)],
      )
      await audit(tx, req, { module: 'auth', action: 'password_verified', actorId: account.id })
      await tx.query("UPDATE admin_rate_limits SET attempts=0,expires_at=now() WHERE bucket=$1", [
        digest('login:' + input.email),
      ])
      const admin = await adminFor(tx, account.id, null)
      const mfaRequired = !usesPasswordOnly(admin.roles)
      const maxAge = await newSession(tx, account.id, value, mfaRequired ? 'challenge' : 'password')
      return { maxAge, mfaRequired }
    })
    res.clearCookie(mfaRequired ? SESSION : CHALLENGE, flags)
    res.cookie(mfaRequired ? CHALLENGE : SESSION, value, { ...flags, maxAge })
    return { mfaRequired }
  }

  @Post('mfa')
  @HttpCode(200)
  @publicAuth()
  async mfa(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const { code } = mfaSchema.parse(body)
    const challenge = cookie(req, CHALLENGE)
    const hash = challenge ?? cookie(req, SESSION)
    if (!hash) throw invalid()
    const [session] = await this.db.query(
      `SELECT admin_id FROM admin_sessions WHERE token_hash=$1
      AND (mfa_at IS NULL)=$2 AND password_verified_at IS NULL AND revoked_at IS NULL AND expires_at>now()`,
      [hash, !!challenge],
    )
    if (!session) throw invalid()
    const id = session.admin_id
    await throttle(this.db, 'mfa:' + id, 6, 180)
    const value = token()
    const { admin, maxAge } = await this.db.transaction(async (tx) => {
      // Password reset must also revoke any session being issued concurrently.
      await tx.query('SELECT id FROM admin_users WHERE id=$1 FOR UPDATE', [id])
      if (usesPasswordOnly((await adminFor(tx, id, null)).roles)) throw invalid()
      const [valid] = await tx.query(
        `SELECT id FROM admin_sessions
        WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now() FOR UPDATE`,
        [hash],
      )
      if (!valid) throw invalid()
      const mfaAt = await verifyFactor(tx, id, code, !challenge)
      const admin = await adminFor(tx, id, mfaAt)
      await tx.query('UPDATE admin_sessions SET revoked_at=now() WHERE id=$1', [valid.id])
      const maxAge = await newSession(tx, id, value, mfaAt)
      await audit(tx, req, {
        module: 'auth',
        action: !challenge ? 'step_up' : mfaAt.valueOf() ? 'mfa_verified' : 'recovery',
        actorId: id,
      })
      return { admin, maxAge }
    })
    res.clearCookie(CHALLENGE, flags)
    res.cookie(SESSION, value, { ...flags, maxAge })
    return admin
  }

  @Post('password/change')
  @HttpCode(200)
  @Authenticated()
  async changePassword(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const input = changePasswordSchema.parse(body)
    const id = req.admin.id
    await throttle(this.db, 'password-change:' + id, 6, 600)
    const [credential] = await this.db.query('SELECT password_hash FROM admin_credentials WHERE admin_id=$1', [id])
    if (!(await verifyPassword(input.currentPassword, credential?.password_hash))) throw invalid()
    const password = await hashPassword(input.password)
    await this.db.transaction(async (tx) => {
      const [valid] = await tx.query(
        `SELECT c.admin_id FROM admin_users u JOIN admin_credentials c ON c.admin_id=u.id
        WHERE u.id=$1 AND u.status='active' AND c.password_hash=$2 FOR UPDATE OF u,c`,
        [id, credential.password_hash],
      )
      if (!valid) throw invalid()
      const [session] = await tx.query(
        `SELECT id FROM admin_sessions WHERE admin_id=$1 AND token_hash=$2
        AND revoked_at IS NULL AND expires_at>now() FOR UPDATE`,
        [id, cookie(req, SESSION)],
      )
      if (!session) throw invalid()
      await savePassword(tx, id, password)
      await audit(tx, req, { module: 'auth', action: 'password_changed', actorId: id })
    })
    res.clearCookie(SESSION, flags)
    res.clearCookie(CHALLENGE, flags)
    return { ok: true }
  }

  @Post('refresh')
  @HttpCode(200)
  @Authenticated()
  async refresh(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response) {
    const value = token()
    const maxAge = await this.db.transaction(async (tx) => {
      const [session] = await tx.query(
        `WITH updated AS (
        UPDATE admin_sessions SET token_hash=$2 WHERE token_hash=$1
        AND revoked_at IS NULL AND expires_at>now() RETURNING expires_at
      ) SELECT * FROM updated`,
        [cookie(req, SESSION), digest(value)],
      )
      if (!session) throw invalid()
      await audit(tx, req, { module: 'auth', action: 'refresh' })
      return session.expires_at.getTime() - Date.now()
    })
    res.cookie(SESSION, value, { ...flags, maxAge })
    return req.admin
  }

  @Post('logout')
  @HttpCode(200)
  @Authenticated()
  async logout(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response) {
    await this.db.transaction(async (tx) => {
      await tx.query('UPDATE admin_sessions SET revoked_at=now() WHERE token_hash IN ($1,$2)', [
        cookie(req, SESSION),
        cookie(req, CHALLENGE),
      ])
      await audit(tx, req, { module: 'auth', action: 'logout' })
    })
    res.clearCookie(SESSION, flags)
    res.clearCookie(CHALLENGE, flags)
    return { ok: true }
  }

  @Post('reset/request')
  @HttpCode(200)
  @publicAuth()
  async requestReset(@Req() req: AdminRequest, @Body() body: unknown) {
    const input = resetRequestSchema.parse(body)
    await throttle(this.db, 'mail:' + input.email, 3, 600)
    if (!(await hasActiveMailTransport(this.db))) {
      throw new ServiceUnavailableException('企业邮箱服务未配置')
    }
    await this.db.transaction(async (tx) => {
      const [user] = await tx.query("SELECT id FROM admin_users WHERE email=$1 AND status='active'", [input.email])
      if (user) {
        const code = String(randomInt(100000000)).padStart(8, '0')
        await tx.query(
          `INSERT INTO admin_password_resets (admin_id,code_hash,expires_at)
          VALUES($1,$2,now()+interval '10 minutes') ON CONFLICT(admin_id)
          DO UPDATE SET code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at`,
          [user.id, resetHash(user.id, code)],
        )
        try {
          await sendAdminPasswordResetMailWithDb(this.db, { to: input.email, code })
        } catch {
          throw new ServiceUnavailableException('企业邮箱服务不可用')
        }
      }
      await audit(tx, req, { module: 'auth', action: 'reset_requested', actorId: user?.id })
    })
    return { ok: true }
  }

  @Post('reset')
  @HttpCode(200)
  @publicAuth()
  async reset(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const input = resetSchema.parse(body)
    await throttle(this.db, 'reset:' + input.email, 6, 600)
    const password = await hashPassword(input.password)
    await this.db.transaction(async (tx) => {
      const [user] = await tx.query(
        `SELECT u.id FROM admin_users u JOIN admin_credentials c ON c.admin_id=u.id
        WHERE u.email=$1 AND u.status='active' FOR UPDATE OF u,c`, [input.email],
      )
      if (!user) throw invalid()
      const [used] = await tx.query(
        `WITH used AS (
        DELETE FROM admin_password_resets WHERE admin_id=$1 AND code_hash=$2 AND expires_at>now() RETURNING admin_id
      ) SELECT * FROM used`,
        [user.id, resetHash(user.id, input.code)],
      )
      if (!used) throw invalid()
      await savePassword(tx, user.id, password)
      await audit(tx, req, { module: 'auth', action: 'password_reset', actorId: user.id })
    })
    res.clearCookie(SESSION, flags)
    res.clearCookie(CHALLENGE, flags)
    return { ok: true }
  }
}
