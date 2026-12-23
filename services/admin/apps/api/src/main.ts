import 'reflect-metadata'
import { ConsoleController, V3_READER, V3_SESSION_WRITER, V3_FINANCE_WRITER } from './console'
import { SocialAuthAdminController, mountInternalSocialAuthRoutes } from './social-auth'
import { SupportTicketAssetsController, mountInternalSupportTicketRoutes } from './support-tickets-internal'
import { SmtpAdminController } from './smtp-admin'
import { SmsAdminController, mountInternalSmsRoutes } from './sms-admin'
import { AppShareCoversController } from './app-share-covers'
import { MacClientConfigController, mountInternalMacClientConfigRoutes } from './mac-client-config'
import { validateV3SessionWriter, validateV3FinanceWriter } from '@cundangqi/domain'
import { randomUUID } from 'node:crypto'
import {
  Global,
  Module,
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
  type Type,
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import express, { type Response } from 'express'
import { map } from 'rxjs'
import { DataSource } from 'typeorm'
import { ZodError } from 'zod'
import { SecurityModule, type AdminRequest } from './security'

const adminControllers: Type[] = [
  ConsoleController,
  SocialAuthAdminController,
  SmtpAdminController,
  SmsAdminController,
  AppShareCoversController,
  MacClientConfigController,
  SupportTicketAssetsController,
]

@Catch()
class Errors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp(),
      res = http.getResponse<Response>()
    const requestId = http.getRequest<AdminRequest>().requestId ?? randomUUID()
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : error instanceof ZodError
          ? 400
          : error instanceof Error &&
              'status' in error &&
              typeof error.status === 'number' &&
              [400, 403, 404, 409, 422, 503].includes(error.status)
            ? error.status
            : error instanceof Error &&
                'code' in error &&
                ['23505', '23514', '23503', '40001'].includes(String(error.code))
              ? 409
              : 500
    const detail = error instanceof HttpException ? error.getResponse() : null
    const code =
      detail && typeof detail === 'object' && 'code' in detail
        ? detail.code
        : ((
            {
              401: 'UNAUTHENTICATED',
              403: 'FORBIDDEN',
              404: 'NOT_FOUND',
              409: 'CONFLICT',
              500: 'INTERNAL_ERROR',
            } as Record<number, string>
          )[status] ?? 'INVALID_REQUEST')
    const message =
      error instanceof ZodError
        ? '请检查输入格式或必填项'
        : error instanceof HttpException
          ? error.message
          : status === 409
            ? '记录已变更或与已有数据冲突'
            : status === 500
              ? '服务异常，请联系管理员'
              : error instanceof Error
                ? error.message
                : '请求失败'
    if (status === 500)
      console.error('admin request failed', requestId, error instanceof Error ? error.name : 'unknown')
    res.status(status).json({ error: { code, message, requestId } })
  }
}
export async function createApp(
  db: DataSource,
  controllers: Type[] = adminControllers,
  v3: DataSource | null = null,
  v3SessionDb: DataSource | null = null,
  v3FinanceDb: DataSource | null = null,
) {
  if (v3SessionDb && !v3) throw Error('V3 session writer requires a V3 read source')
  if (v3FinanceDb && !v3) throw Error('V3 finance writer requires a V3 read source')
  if (v3) {
    const [source] = await v3.query(`SELECT current_user='cdq_v3_admin_reader'
      AND to_regclass('public.schema_versions') IS NOT NULL
      AND to_regclass('public.user_sessions') IS NOT NULL
      AND to_regclass('public.settlement_records') IS NOT NULL
      AND NOT has_schema_privilege(current_user,'public','CREATE') AS valid`)
    if (!source.valid) throw Error('Invalid V3 read-only source')
    const [scope] = await v3.query(`SELECT
      NOT has_column_privilege('public.user_sessions','token_hash','SELECT')
      AND NOT has_column_privilege('public.user_sessions','refresh_hash','SELECT')
      AND NOT has_column_privilege('public.user_identity_credentials','encrypted_subject','SELECT')
      AND NOT has_any_column_privilege('public.admin_users','SELECT')
      AND NOT has_any_column_privilege('public.admin_approval_requests','SELECT')
      AND NOT has_any_column_privilege('public.admin_approval_decisions','SELECT')
      AND NOT has_any_column_privilege('public.admin_audit_events','SELECT')
      AND NOT coalesce(has_any_column_privilege(to_regclass('public.deletion_evidence'),'SELECT'),false)
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname='public' AND (
          has_table_privilege(format('%I.%I',schemaname,tablename),'INSERT,UPDATE,DELETE,TRUNCATE')
          OR has_any_column_privilege(format('%I.%I',schemaname,tablename),'INSERT,UPDATE')
        )) AS valid`)
    if (!scope.valid) throw Error('V3 reader role requires restricted grants')
  }
  const sessionWriter = v3SessionDb && v3 ? await validateV3SessionWriter(v3SessionDb, v3) : null
  const financeWriter = v3FinanceDb && v3 ? await validateV3FinanceWriter(v3FinanceDb, v3) : null
  @Global()
  @Module({
    providers: [
      { provide: DataSource, useValue: db },
      { provide: V3_READER, useValue: v3 },
      { provide: V3_SESSION_WRITER, useValue: sessionWriter },
      { provide: V3_FINANCE_WRITER, useValue: financeWriter },
    ],
    exports: [DataSource, V3_READER, V3_SESSION_WRITER, V3_FINANCE_WRITER],
  })
  class DatabaseModule {
    async onApplicationShutdown() {
      if (v3SessionDb?.isInitialized) await v3SessionDb.destroy()
      if (v3FinanceDb?.isInitialized) await v3FinanceDb.destroy()
      if (v3?.isInitialized) await v3.destroy()
    }
  }
  @Module({ imports: [DatabaseModule, SecurityModule], controllers })
  class AppModule {}
  const app = await NestFactory.create(AppModule, {
    logger: ['error'],
    abortOnError: false,
    bodyParser: false,
  })
  const expressApp = app.getHttpAdapter().getInstance()
  const trustProxy = process.env.TRUST_PROXY?.trim()
  if (trustProxy) {
    expressApp.set(
      'trust proxy',
      trustProxy === 'true'
        ? true
        : trustProxy === 'false'
          ? false
          : /^\d+$/.test(trustProxy)
            ? Number(trustProxy)
            : trustProxy,
    )
  } else if (process.env.NODE_ENV === 'production') {
    expressApp.set('trust proxy', 'loopback, linklocal, uniquelocal')
  }
  app.use('/api/v1/admin/mac-client-config/assets', express.json({ limit: '4mb' }))
  app.use('/api/v1/internal/support-tickets', express.json({ limit: '12mb' }))
  app.use(express.json({ limit: '100kb' }))
  app.use(express.urlencoded({ extended: true, limit: '100kb' }))
  app.useGlobalFilters(new Errors())
  app.useGlobalInterceptors({
    intercept(ctx, next) {
      const req = ctx.switchToHttp().getRequest<AdminRequest>()
      return next.handle().pipe(
        map((data) => ({
          data,
          meta: {
            requestId: req.requestId,
            generatedAt: new Date().toISOString(),
            ...(data?.rows
              ? {
                  page: Number(req.query.page ?? 1),
                  pageSize: Number(req.query.pageSize ?? 20),
                  total: data.total,
                }
              : {}),
          },
        })),
      )
    },
  })
  app.use((req: { method?: string; url?: string }, res: Response, next: () => void) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      res.status(200).json({ ok: true, service: 'cundangqi-admin-api' })
      return
    }
    next()
  })
  mountInternalSocialAuthRoutes(app, db)
  mountInternalSmsRoutes(app, db)
  mountInternalSupportTicketRoutes(app, db, v3)
  mountInternalMacClientConfigRoutes(app, db)
  await app.init()
  return app
}
async function start() {
  const {
    DATABASE_URL,
    ADMIN_ORIGIN,
    ADMIN_MFA_KEY,
    PORT,
    HOST,
    ADMIN_V3_READ_DATABASE_URL,
    ADMIN_V3_SESSION_DATABASE_URL,
    ADMIN_V3_FINANCE_DATABASE_URL,
  } = process.env
  if (!DATABASE_URL || !ADMIN_ORIGIN || !ADMIN_MFA_KEY?.match(/^[\da-f]{64}$/i))
    throw Error('Missing database or admin security configuration')
  const db = await new DataSource({ type: 'postgres', url: DATABASE_URL, synchronize: false }).initialize()
  const v3 = ADMIN_V3_READ_DATABASE_URL
    ? new DataSource({
        type: 'postgres',
        url: ADMIN_V3_READ_DATABASE_URL,
        synchronize: false,
        extra: { max: 5, options: '-c default_transaction_read_only=on -c statement_timeout=5000' },
      })
    : null
  const sessionDb = ADMIN_V3_SESSION_DATABASE_URL
    ? new DataSource({
        type: 'postgres',
        url: ADMIN_V3_SESSION_DATABASE_URL,
        synchronize: false,
        extra: { max: 2, options: '-c statement_timeout=5000 -c lock_timeout=750' },
      })
    : null
  const financeDb = ADMIN_V3_FINANCE_DATABASE_URL
    ? new DataSource({
        type: 'postgres',
        url: ADMIN_V3_FINANCE_DATABASE_URL,
        synchronize: false,
        extra: { max: 2, options: '-c statement_timeout=5000 -c lock_timeout=750' },
      })
    : null
  try {
    if (v3) await v3.initialize()
    if (sessionDb) await sessionDb.initialize()
    if (financeDb) await financeDb.initialize()
    const app = await createApp(
      db,
      adminControllers,
      v3,
      sessionDb,
      financeDb,
    )
    app.enableShutdownHooks()
    await app.listen(Number(PORT ?? 4100), HOST ?? '127.0.0.1')
  } catch (e) {
    if (financeDb?.isInitialized) await financeDb.destroy()
    if (sessionDb?.isInitialized) await sessionDb.destroy()
    if (v3?.isInitialized) await v3.destroy()
    await db.destroy()
    throw e
  }
}
if (require.main === module)
  start().catch(() => {
    console.error('Admin API 启动失败，请检查数据库迁移与必需环境变量。')
    process.exitCode = 1
  })
