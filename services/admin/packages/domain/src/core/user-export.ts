import { createHash } from 'node:crypto'
import type { DataSource, EntityManager } from 'typeorm'
import { CoreError } from './policy'
import { v3RegistrationChannel } from './v3-registration'

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function v3BusinessSourceKey(url: string) {
  const endpoint = new URL(url)
  return digest([
    endpoint.hostname.toLowerCase(),
    endpoint.port || '5432',
    decodeURIComponent(endpoint.pathname),
  ])
}

export function v3UserExportSource(db: DataSource) {
  if (db.options.type !== 'postgres' || !db.options.url) throw Error('Missing V3 PostgreSQL URL')
  return { db, key: v3BusinessSourceKey(db.options.url) }
}

export type UserExportSource = ReturnType<typeof v3UserExportSource>

export function checkUserExportSource(payload: { exportSource?: unknown }, source: UserExportSource | null) {
  if ((payload.exportSource ?? null) !== (source?.key ?? null))
    throw new CoreError(409, '导出申请所属数据源与当前连接不一致')
}

type V3User = {
  id: string
  root_code: string
  created_at: string
  status: string
  first_registered_channel: string | null
}

export async function v3ExportSelection(source: UserExportSource, ids: string[]) {
  const users = await source.db.transaction('REPEATABLE READ', async (tx) => {
    await tx.query('SET TRANSACTION READ ONLY')
    return tx.query<V3User[]>(
      `SELECT u.id,u.root_code,u.status,${v3RegistrationChannel} AS first_registered_channel,
        to_char(u.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') created_at
      FROM public.users u WHERE u.id=ANY($1::uuid[]) ORDER BY u.root_code,u.id`,
      [ids],
    )
  })
  return {
    binding: digest(users.map(({ id, root_code, created_at }) => [id, root_code, created_at])),
    rows: users.map(({ root_code, created_at, status, first_registered_channel }) => ({
      root_code,
      first_registered_channel,
      status,
      created_at,
    })),
  }
}

export async function consumeUserExport(
  tx: EntityManager,
  jobId: string,
  actorId: string,
  source: UserExportSource | null,
) {
  const [job] = await tx.query(
    `WITH result AS (UPDATE admin_export_download_grants g SET used_at=clock_timestamp()
    FROM admin_export_jobs j JOIN admin_approval_requests a ON a.id=j.approval_id
    WHERE g.job_id=j.id AND j.id=$1 AND j.admin_id=$2
    AND a.payload->>'exportSource' IS NOT DISTINCT FROM $3::text
    AND g.used_at IS NULL AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
    RETURNING j.user_ids,a.payload->>'exportBinding' AS binding) SELECT * FROM result`,
    [jobId, actorId, source?.key ?? null],
  )
  if (!job) throw new CoreError(409, '下载授权不存在、已使用或已过期')
  if (source) {
    const result = await v3ExportSelection(source, job.user_ids)
    if (result.binding !== job.binding) throw new CoreError(409, '用户范围已变更，请重新申请')
    return { rows: result.rows }
  }
  const rows = await tx.query(
    `SELECT root_code,first_registered_channel,status,created_at FROM users
    WHERE id=ANY($1::uuid[]) ORDER BY root_code`,
    [job.user_ids],
  )
  return { rows }
}
