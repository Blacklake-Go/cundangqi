import { setTimeout } from 'node:timers/promises'
import { z } from 'zod'
import { schemas } from '@cundangqi/contracts'
import type { DataSource, EntityManager } from 'typeorm'
import { validateV3Writer, type V3Writer } from './v3-writer'
import { CoreError, permit, type Actor } from './policy'

export const v3SessionActions = ['revoke', 'revoke-all'] as const
export type V3SessionAction = (typeof v3SessionActions)[number]
export type V3SessionWriter = V3Writer
export function isV3SessionAction(action: string): action is V3SessionAction {
  return action === 'revoke' || action === 'revoke-all'
}

export const validateV3SessionWriter = (db: DataSource, reader: DataSource) =>
  validateV3Writer(db, reader, 'session', [
    'cdq_admin_session.revoke_sessions(uuid,uuid,uuid,text,text,text,uuid)',
  ])

const receipt = z.object({
  id: z.uuid(),
  revoked: z.number().int().nonnegative(),
  revoked_at: z.iso.datetime({ offset: true }),
  native: z.literal(true),
  v3_request_id: z.uuid(),
})

export async function revokeV3Sessions(
  auditTx: EntityManager,
  writer: V3SessionWriter,
  action: V3SessionAction,
  body: unknown,
  actor: Actor,
  command: { key: string; digest: string; requestId: string },
) {
  if (!auditTx.queryRunner?.isTransactionActive) throw new CoreError(409, '必须在审计事务中执行')
  permit(actor, 'sessions:disable')
  const { id } = schemas[action].parse(body)
  for (const delay of [0, 50, 100, 200, 400, 800]) {
    if (delay) await setTimeout(delay)
    try {
      const result = await writer.db.transaction('READ COMMITTED', async (tx) => {
        const [row] = await tx.query(
          'SELECT cdq_admin_session.revoke_sessions($1,$2,$3,$4,$5,$6,$7) AS receipt',
          [writer.sourceId, actor.id, command.key, command.digest, action, id, command.requestId],
        )
        return receipt.parse(row?.receipt)
      })
      return result
    } catch (error) {
      const state = (error as { code?: string })?.code
      if (state === 'P0002') throw new CoreError(409, '会话或用户已变更，请刷新后重试')
      if (state === '23505') throw new CoreError(409, '同一请求已经用于其他操作')
      if (state === '22023' || state === '42501' || state === '42883')
        throw new CoreError(503, 'V3 会话命令不可用')
      if (state !== '55P03' && state !== '40P01' && state !== '40001') throw error
    }
  }
  throw new CoreError(409, '会话正在发生变更，请稍后重试')
}
