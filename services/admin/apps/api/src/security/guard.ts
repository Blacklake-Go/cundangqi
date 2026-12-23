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
import { ACCESS, type AccessPolicy, requireAccess, resolveSessionAdmin, type AdminRequest } from './access'
import { digest } from './crypto'
import { audit } from './audit'

export const SESSION = '__Host-cdq-admin'
export const CHALLENGE = '__Host-cdq-mfa'
const DEFAULT_ALLOWLIST_CACHE_TTL_MS = 15_000
const MAX_ALLOWLIST_ENTRIES = 1024
const MAX_LOCAL_LIMIT_ENTRIES = 4096
const ROUTINE_READ_EVENTS = new Set([
  'AdminAuthController.me',
  'ConsoleController.list',
  'ConsoleController.capabilities',
  'ConsoleController.pending',
  'SocialAuthAdminController.getBrandIcon',
])

type AllowlistCache = {
  version: number
  configured: boolean
  expiresAt: number
  entries: Map<string, { allowed: boolean; expiresAt: number }>
}
const allowlistCaches = new WeakMap<DataSource, AllowlistCache>()
let allowlistCacheVersion = 0
const localRateBuckets = new Map<string, { count: number; expiresAt: number }>()

function allowlistCacheTtlMs() {
  const raw = Number(process.env.ADMIN_ALLOWLIST_CACHE_TTL_MS ?? DEFAULT_ALLOWLIST_CACHE_TTL_MS)
  return Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : DEFAULT_ALLOWLIST_CACHE_TTL_MS
}

export function invalidateAllowlistCache(db?: DataSource) {
  if (db) allowlistCaches.delete(db)
  else allowlistCacheVersion += 1
}

async function isIpAllowed(db: DataSource, ip: string | undefined): Promise<boolean> {
  const ttl = allowlistCacheTtlMs()
  const now = Date.now()
  if (ttl <= 0) {
    const [row] = await db.query(
      `SELECT NOT EXISTS (SELECT FROM admin_ip_allowlist)
       OR EXISTS(SELECT FROM admin_ip_allowlist WHERE $1::inet <<= network) AS allowed`,
      [ip],
    )
    return Boolean(row.allowed)
  }
  let cache = allowlistCaches.get(db)
  if (!cache || cache.version !== allowlistCacheVersion || cache.expiresAt <= now) {
    const [row] = await db.query('SELECT EXISTS (SELECT 1 FROM admin_ip_allowlist) AS configured')
    cache = {
      version: allowlistCacheVersion,
      configured: Boolean(row.configured),
      expiresAt: now + ttl,
      entries: new Map(),
    }
    allowlistCaches.set(db, cache)
  }
  if (!cache.configured) return true
  const key = ip ?? ''
  const hit = cache.entries.get(key)
  if (hit && hit.expiresAt > now) return hit.allowed
  const [row] = await db.query(
    'SELECT EXISTS(SELECT 1 FROM admin_ip_allowlist WHERE $1::inet <<= network) AS allowed',
    [ip],
  )
  const allowed = Boolean(row.allowed)
  if (cache.entries.size >= MAX_ALLOWLIST_ENTRIES) {
    for (const [entryKey, entry] of cache.entries) {
      if (entry.expiresAt <= now) cache.entries.delete(entryKey)
    }
    if (cache.entries.size >= MAX_ALLOWLIST_ENTRIES) {
      const oldest = cache.entries.keys().next().value
      if (oldest !== undefined) cache.entries.delete(oldest)
    }
  }
  cache.entries.set(key, { allowed, expiresAt: now + ttl })
  return allowed
}

// shortcut: per-process limiter for high-frequency authenticated reads; move to Redis/DB when running multiple admin-api replicas
export function throttleLocal(key: string, limit: number, seconds: number) {
  const now = Date.now()
  const bucket = digest(key)
  const existing = localRateBuckets.get(bucket)
  if (!existing || existing.expiresAt <= now) {
    if (localRateBuckets.size >= MAX_LOCAL_LIMIT_ENTRIES) {
      for (const [entryKey, entry] of localRateBuckets) {
        if (entry.expiresAt <= now) localRateBuckets.delete(entryKey)
      }
      if (localRateBuckets.size >= MAX_LOCAL_LIMIT_ENTRIES) {
        const oldest = localRateBuckets.keys().next().value
        if (oldest !== undefined) localRateBuckets.delete(oldest)
      }
    }
    localRateBuckets.set(bucket, { count: 1, expiresAt: now + seconds * 1000 })
    return
  }
  existing.count += 1
  if (existing.count > limit)
    throw new HttpException({ code: 'RATE_LIMITED', message: '请求过于频繁，请稍后再试' }, 429)
}

function shouldAuditReadSuccess(ctx: ExecutionContext): boolean {
  const mode = process.env.ADMIN_AUDIT_READ_MODE ?? 'minimal'
  if (mode === 'all') return true
  if (mode === 'none') return false
  return !ROUTINE_READ_EVENTS.has(`${ctx.getClass().name}.${ctx.getHandler().name}`)
}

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
      if (!(await isIpAllowed(this.db, ip))) throw new ForbiddenException('网络不可用')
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
      const admin = await resolveSessionAdmin(this.db, hash)
      if (usesPasswordOnly(admin.roles) !== Boolean(admin.passwordVerifiedAt)) {
        throw new UnauthorizedException('管理员登录已失效')
      }
      req.admin = admin
      throttleLocal('admin:' + req.admin.id, 600, 60)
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
        if (['GET', 'HEAD'].includes(req.method) && shouldAuditReadSuccess(ctx))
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
