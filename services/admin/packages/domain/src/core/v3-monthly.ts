import { schemas } from '@cundangqi/contracts'
import type { EntityManager } from 'typeorm'
import { z } from 'zod'
import { CoreError, permit, type Actor } from './policy'
import { financeFailure, type V3FinanceWriter } from './v3-finance'

const version = z.string().regex(/^[a-f0-9]{64}$/)
const group = z.object({
  version,
  payer_id: z.uuid(),
  payer_name: z.string(),
  currency: z.enum(['CNY', 'USD', 'HKD']),
  month: z.string(),
  receivable: z.string(),
  received: z.string(),
  approved_adjustment: z.string(),
  outstanding: z.string(),
})
const stored = schemas['finance.snapshot'].omit({ reason: true }).extend({
  financeSource: z.uuid(),
  version,
  payerName: z.string(),
  currency: group.shape.currency,
  receivable: z.string(),
  received: z.string(),
  approvedAdjustment: z.string(),
  outstanding: z.string(),
})
const receipt = z.object({
  decision: z.enum(['approved', 'rejected']),
  v3_request_id: z.uuid(),
  statement_id: z.uuid().optional(),
})

export async function prepareV3Monthly(writer: V3FinanceWriter, actor: Actor, body: unknown) {
  permit(actor, 'finance:approve')
  const { ids, payerId, month, reason } = schemas['finance.snapshot'].parse(body)
  if (month.startsWith('0000')) throw new CoreError(422, '账期年份无效')
  const order = [...ids].sort()
  const [result] = await writer.db
    .query('SELECT cdq_admin_finance.monthly_preview($1,$2,$3,$4,$5) result', [
      writer.sourceId,
      actor.id,
      order,
      payerId,
      month + '-01',
    ])
    .catch(financeFailure)
  const state = group.parse(result.result.snapshot)
  return {
    resourceId: state.payer_id,
    reason,
    payload: {
      ids: order,
      payerId,
      month,
      financeSource: writer.sourceId,
      version: state.version,
      payerName: state.payer_name,
      currency: state.currency,
      receivable: state.receivable,
      received: state.received,
      approvedAdjustment: state.approved_adjustment,
      outstanding: state.outstanding,
    },
  }
}

export async function decideV3Monthly(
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
    throw new CoreError(403, 'V3 月结复核无效')
  permit(actor, 'finance:approve')
  const payload = stored.parse(item.payload)
  if (payload.financeSource !== writer.sourceId || payload.payerId !== item.resource_id)
    throw new CoreError(409, 'V3 月结申请范围已变化')
  return writer.db
    .transaction('READ COMMITTED', async (source) => {
      const [record] = await source.query(
        'SELECT cdq_admin_finance.monthly_decide($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result',
        [
          writer.sourceId,
          item.id,
          item.requester_id,
          actor.id,
          payload.ids,
          payload.payerId,
          payload.month + '-01',
          payload.version,
          item.status,
          requestId,
        ],
      )
      const result = receipt.parse(record?.result)
      if (result.decision !== item.status || (item.status === 'approved' && !result.statement_id))
        throw new CoreError(409, 'V3 月结回执与审批不一致')
      return result
    })
    .catch(financeFailure)
}
