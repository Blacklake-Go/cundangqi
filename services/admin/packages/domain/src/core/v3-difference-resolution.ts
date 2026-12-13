import { schemas } from '@cundangqi/contracts'
import type { EntityManager } from 'typeorm'
import { z } from 'zod'
import { CoreError, permit, type Actor } from './policy'
import { financeFailure, type V3FinanceWriter } from './v3-finance'

const version = z.string().regex(/^[a-f0-9]{64}$/)
const preview = z.object({
  currency: z.enum(['CNY', 'USD', 'HKD']),
  actual: z.string(),
  received: z.string(),
  version,
})
const stored = preview.extend({ financeSource: z.uuid() })
const receipt = z.object({
  decision: z.enum(['approved', 'rejected']),
  v3_request_id: z.uuid(),
  difference_id: z.uuid().optional(),
})

export async function prepareV3DifferenceResolution(writer: V3FinanceWriter, actor: Actor, body: unknown) {
  permit(actor, 'finance:edit')
  const { id, reason } = schemas['finance.difference.resolve'].parse(body)
  const [result] = await writer.db
    .query('SELECT cdq_admin_finance.difference_preview($1,$2,$3) result', [writer.sourceId, actor.id, id])
    .catch(financeFailure)
  const state = preview.parse(result?.result)
  return {
    resourceId: id,
    reason,
    payload: {
      financeSource: writer.sourceId,
      currency: state.currency,
      actual: state.actual,
      received: state.received,
      version: state.version,
    },
  }
}

export async function decideV3DifferenceResolution(
  tx: EntityManager,
  writer: V3FinanceWriter,
  actor: Actor,
  item: {
    id: string
    requester_id: string
    status: 'pending' | 'approved' | 'rejected'
    resource_id: string
    payload: unknown
  },
  requestId: string,
) {
  if (!tx.queryRunner?.isTransactionActive || item.status === 'pending' || actor.id === item.requester_id)
    throw new CoreError(403, 'V3 对账差异销项复核无效')
  permit(actor, 'finance:approve')
  const payload = stored.parse(item.payload)
  if (payload.financeSource !== writer.sourceId)
    throw new CoreError(409, 'V3 对账差异销项申请数据源已变化')
  return writer.db
    .transaction('READ COMMITTED', async (source) => {
      const [record] = await source.query(
        'SELECT cdq_admin_finance.difference_decide($1,$2,$3,$4,$5,$6,$7,$8) result',
        [
          writer.sourceId,
          item.id,
          item.requester_id,
          actor.id,
          item.resource_id,
          payload.version,
          item.status,
          requestId,
        ],
      )
      const result = receipt.parse(record?.result)
      if (
        result.decision !== item.status ||
        (item.status === 'approved' && result.difference_id !== item.resource_id)
      )
        throw new CoreError(409, 'V3 对账差异销项回执与审批不一致')
      return result
    })
    .catch(financeFailure)
}
