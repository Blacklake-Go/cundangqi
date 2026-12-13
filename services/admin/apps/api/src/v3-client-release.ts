import { randomUUID } from 'node:crypto'
import { Router, type Request, type RequestHandler } from 'express'
import { z } from 'zod'
import {
  clientReleaseContextSchema,
  clientReleaseQuerySchema,
  type ClientReleaseContext,
} from '@cundangqi/contracts'
import { readV3ClientRelease, v3BusinessSourceKey, type ClientReleaseQuery } from '@cundangqi/domain'

const clock = z.iso.datetime({ precision: 6 })
const sessionSchema = z.object({
  user_id: z.uuid(),
  channel: z.string(),
  family_started_at: clock.nullable().optional(),
})
const channelByApp = { mini_program: 'wechat', web: 'web', ios: 'ios', android: 'android' } as const
const lifecycle = new Set([
  'POST /auth/wechat/login',
  'POST /auth/refresh',
  'POST /auth/logout',
  'GET /legal/current',
])

// Call in the same V3 transaction as requireSession.
export async function withV3SessionFamily<T extends { user_id: string; session_id: string; channel: string }>(
  tx: { query: (sql: string, params: string[]) => Promise<{ rows: { family_started_at: string | null }[] }> },
  session: T,
) {
  const {
    rows: [family],
  } = await tx.query(
    `SELECT to_char(min(history.created_at) AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS family_started_at
    FROM public.user_sessions current_session JOIN public.user_sessions history
      ON (history.user_id,history.family_id)=(current_session.user_id,current_session.family_id)
    WHERE (current_session.id,current_session.user_id)=($1,$2)`,
    [session.session_id, session.user_id],
  )
  return { ...session, family_started_at: family?.family_started_at ?? null }
}

// Mount behind the V3 request middleware and before Nest initializes. authenticate
// uses the native session guard and attaches the oldest timestamp of the same family.
export function createV3ReleaseRouter(
  input: ClientReleaseContext,
  v3DatabaseUrl: string,
  authenticate: (req: Request) => Promise<unknown>,
  query: ClientReleaseQuery,
  options: { enforceBusinessRequests?: boolean } = {},
): Router {
  const context = clientReleaseContextSchema.parse(input)
  const audience = 'v3:' + v3BusinessSourceKey(v3DatabaseUrl)
  const router = Router()

  const handle =
    (configuration: boolean): RequestHandler =>
    async (req, response, next) => {
      const method = req.method === 'HEAD' ? 'GET' : req.method
      if (!configuration && lifecycle.has(method + ' ' + req.path.replace(/\/$/, ''))) return next()
      const inherited = (req as Request & { request_id?: string }).request_id
      const requestId = z.uuid().safeParse(inherited).data ?? randomUUID()
      response.set({ 'X-Request-Id': requestId, 'Cache-Control': 'private, no-store' })
      const reject = (status: number, code: string, message: string) =>
        response.status(status).json({ request_id: requestId, error: { code, message } })

      try {
        const actor = sessionSchema.safeParse(await authenticate(req))
        if (!actor.success) return reject(401, 'AUTH_REQUIRED', '用户会话不可用')
        if (actor.data.channel !== channelByApp[context.app])
          return reject(403, 'FORBIDDEN', '会话与目标客户端不匹配')
        const parsed = clientReleaseQuerySchema.safeParse(
          configuration ? req.query : { version: req.headers['x-client-version'] },
        )
        if (!parsed.success) return reject(400, 'VALIDATION_ERROR', '客户端版本参数无效')
        const state = await readV3ClientRelease(
          query,
          context,
          actor.data.user_id,
          parsed.data.version,
          audience,
        )
        if (!state) return reject(403, 'FORBIDDEN', '发布配置不可用')
        const { config, maintenanceStartedAt } = state
        if (configuration) return response.json({ request_id: requestId, data: config })
        if (config.upgradeRequired) return reject(426, 'UPGRADE_REQUIRED', '请升级客户端后再继续')
        const family = actor.data.family_started_at
        const existing =
          config.maintenance.allowExistingSessions === true &&
          family &&
          maintenanceStartedAt &&
          family < maintenanceStartedAt
        if (config.maintenance.active && !existing)
          return reject(503, 'MAINTENANCE', config.maintenance.notice ?? '系统维护中')
      } catch {
        console.error('V3 release config failed', requestId)
        return reject(503, 'RELEASE_CONFIG_UNAVAILABLE', '发布配置暂不可用')
      }
      return next()
    }
  router.get('/api/v1/client/release-config', handle(true))
  if (options.enforceBusinessRequests) router.use('/api/v1/client', handle(false))
  return router
}
