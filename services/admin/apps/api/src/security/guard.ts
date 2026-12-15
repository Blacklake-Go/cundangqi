import { randomUUID } from 'node:crypto'
import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
  type CallHandler,
  type NestInterceptor,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { DataSource } from 'typeorm'
import { catchError, mergeMap, type Observable } from 'rxjs'
import type { Response } from 'express'
import { usesPasswordOnly } from '@cundangqi/contracts'
import { ACCESS, type AccessPolicy, adminFor, requireAccess, type AdminRequest } from './access'
import { digest } from './crypto'
import { audit } from './audit'

export const SESSION = '__Host-cdq-admin'
export const CHALLENGE = '__Host-cdq-mfa'

export function cookie(req: AdminRequest, name: string): string | undefined {
  const value = req.headers.cookie
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + '='))
    ?.slice(name.length + 1)
  return value && /^[\w-]{43}$/.test(value) ? digest(value) : undefined
}

export async function throttle(db: DataSource, key: string, limit: number, seconds: number) {
  const [row] = await db.query(
    `INSERT INTO admin_rate_limits AS t (bucket,attempts,expires_at)
    VALUES($1,1,now()+$2*interval '1 second')
    ON CONFLICT(bucket) DO UPDATE SET
      attempts = CASE WHEN t.expires_at<=now() THEN 1 ELSE t.attempts+1 END,
      expires_at = CASE WHEN t.expires_at<=now() THEN EXCLUDED.expires_at ELSE t.expires_at END
    RETURNING attempts`,
    [digest(key), seconds],
  )
  if (row.attempts > limit)
    throw new HttpException({ code: 'RATE_LIMITED', message: '请求过于频繁，请稍后再试' }, 429)
}

const access = (ref: Reflector, ctx: ExecutionContext) =>
  ref.getAllAndOverride<AccessPolicy>(ACCESS, [ctx.getHandler(), ctx.getClass()])

function requestEvent(ctx: ExecutionContext, outcome: 'success' | 'failure' | 'denied') {
  return { module: ctx.getClass().name, action: ctx.getHandler().name, outcome }
}

@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    @Inject(DataSource) private db: DataSource,
    @Inject(Reflector) private reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const http = ctx.switchToHttp()
    const req = http.getRequest<AdminRequest>()
    const res = http.getResponse<Response>()
    req.requestId ??= randomUUID()
    res.set('Cache-Control', 'no-store')
    res.set('X-Request-ID', req.requestId)
    try {
      const ip = req.ip?.replace(/^::ffff:/, '')
      const [row] = await this.db.query(
        `SELECT NOT EXISTS (SELECT FROM admin_ip_allowlist)
        OR EXISTS(SELECT FROM admin_ip_allowlist WHERE $1::inet <<= network) AS allowed`,
        [ip],
      )
      if (!row.allowed) throw new ForbiddenException('网络不可用')
      const policy = access(this.reflector, ctx)
      const write = !['GET', 'HEAD'].includes(req.method)
      if (
        write &&
        (!process.env.ADMIN_ORIGIN ||
          req.headers.origin !== process.env.ADMIN_ORIGIN ||
          (req.body != null && !req.is('application/json')))
      ) {
        throw new ForbiddenException('请求来源不允许')
      }
      if (policy === 'public') {
        await throttle(this.db, 'auth:' + ip, 30, 60)
        return true
      }
      const hash = cookie(req, SESSION)
      if (!hash) {
        if (req.headers.authorization || req.headers.cookie?.match(/(?:^|;\s*)user_session=/)) {
          throw new ForbiddenException('需要管理员身份')
        }
        throw new UnauthorizedException('管理员登录已失效')
      }
      const [session] = await this.db.query(
        `SELECT admin_id,mfa_at,password_verified_at FROM admin_sessions
        WHERE token_hash=$1 AND (mfa_at IS NOT NULL OR password_verified_at IS NOT NULL)
        AND revoked_at IS NULL AND expires_at>now()`,
        [hash],
      )
      if (!session) throw new UnauthorizedException('管理员登录已失效')
      const admin = await adminFor(this.db.manager, session.admin_id, session.mfa_at, session.password_verified_at)
      if (usesPasswordOnly(admin.roles) !== Boolean(session.password_verified_at)) {
        throw new UnauthorizedException('管理员登录已失效')
      }
      req.admin = admin
      await throttle(this.db, 'admin:' + req.admin.id, 600, 60)
      return true
    } catch (err) {
      await audit(this.db.manager, req, requestEvent(ctx, 'denied'))
      throw err
    }
  }
}

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    @Inject(DataSource) private db: DataSource,
    @Inject(Reflector) private reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const policy = access(this.reflector, ctx)
    if (policy === 'public' || policy === 'authenticated') return true
    const req = ctx.switchToHttp().getRequest<AdminRequest>()
    try {
      if (!policy) throw new ForbiddenException('接口权限未声明')
      requireAccess(req.admin, policy.permission, policy.stepUp)
      return true
    } catch (err) {
      await audit(this.db.manager, req, requestEvent(ctx, 'denied'))
      throw err
    }
  }
}

@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  constructor(@Inject(DataSource) private db: DataSource) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AdminRequest>()
    return next.handle().pipe(
      mergeMap(async (data) => {
        if (['GET', 'HEAD'].includes(req.method))
          await audit(this.db.manager, req, requestEvent(ctx, 'success'))
        return data
      }),
      catchError(async (err) => {
        await audit(
          this.db.manager,
          req,
          requestEvent(ctx, err instanceof ForbiddenException ? 'denied' : 'failure'),
        )
        throw err
      }),
    )
  }
}
