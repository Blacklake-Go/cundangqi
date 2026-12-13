import { adjustedBalance } from '@cundangqi/money'
import { schemas } from '@cundangqi/contracts'
import type { DataSource, EntityManager } from 'typeorm'
import { z } from 'zod'
import { CoreError, permit, type Actor } from './policy'
import { validateV3Writer, type V3Writer } from './v3-writer'

export type V3FinanceWriter = V3Writer & { monthly: boolean; differenceResolution: boolean }
export async function validateV3FinanceWriter(db: DataSource, reader: DataSource): Promise<V3FinanceWriter> {
  const writer = await validateV3Writer(db, reader, 'finance', [
    'cdq_admin_finance.preview(uuid,uuid,uuid)',
    'cdq_admin_finance.decide(uuid,uuid,uuid,uuid,uuid,text,text,numeric,text,text,uuid)',
  ])
  const [scope] = await db.query(
    `SELECT NOT EXISTS (SELECT FROM unnest($1::text[]) f
    WHERE has_function_privilege(to_regprocedure(f),'EXECUTE') IS DISTINCT FROM TRUE) monthly,
    NOT EXISTS (SELECT FROM unnest($2::text[]) f
    WHERE has_function_privilege(to_regprocedure(f),'EXECUTE') IS DISTINCT FROM TRUE) difference_resolution`,
    [
      [
        'cdq_admin_finance.monthly_preview(uuid,uuid,uuid[],uuid,date)',
        'cdq_admin_finance.monthly_decide(uuid,uuid,uuid,uuid,uuid[],uuid,date,text,text,uuid)',
      ],
      [
        'cdq_admin_finance.difference_preview(uuid,uuid,uuid)',
        'cdq_admin_finance.difference_decide(uuid,uuid,uuid,uuid,uuid,text,text,uuid)',
      ],
    ],
  )
  return { ...writer, monthly: scope.monthly, differenceResolution: scope.difference_resolution }
}

const preview = z.object({
  currency: z.enum(['CNY', 'USD', 'HKD']),
  outstanding: z.string(),
  version: z.string().regex(/^[a-f0-9]{64}$/),
})
const receipt = z.object({
  decision: z.enum(['approved', 'rejected']),
  v3_request_id: z.uuid(),
  adjustment_id: z.uuid().optional(),
  outstanding: z.string().optional(),
})
const reason = z.enum(['tax', 'commission', 'overtime'])
const approvedPayload = schemas.adjust.pick({ amount: true, direction: true }).extend({
  currency: preview.shape.currency,
  version: preview.shape.version,
  financeSource: z.uuid(),
  v3Reason: reason,
  调整前待收: z.string(),
  调整后待收: z.string(),
})
export function financeFailure(error: unknown): never {
  const code = (error as { code?: string })?.code
  if (code === 'PZ001') throw new CoreError(409, '请选择同一用户、发款方、币种和账期的完整档期组')
  if (code === 'PZ002') throw new CoreError(409, '存在未定价、待审调整、对账差额或异常余额')
  if (code === 'PZ003') throw new CoreError(409, '申报金额须与原生已收金额一致且无待审调整或未收余额')
  if (code === '22003') throw new CoreError(422, '调整后余额不能为负数')
  if (code === '22023') throw new CoreError(503, 'V3 财务源不可用')
  if (code === '42501') throw new CoreError(403, 'V3 财务管理员映射或权限不可用')
  if (code === 'P0002' || code === '40001') throw new CoreError(409, '结算已变更，请重新核对')
  if (code === '23505') throw new CoreError(409, '该申请已有其他审批结果')
  if (code === '55P03' || code === '40P01') throw new CoreError(409, '账务正在更新，请稍后重试')
  throw error
}
export async function prepareV3Adjustment(writer: V3FinanceWriter, actor: Actor, body: unknown) {
  permit(actor, 'finance:edit')
  const input = schemas.adjust.parse(body)
  if (!input.v3Reason || (input.v3Reason === 'overtime') !== (input.direction === 'addition'))
    throw new CoreError(422, '请选择与调整方向一致的 V3 调整类型')
  const [result] = await writer.db
    .query('SELECT cdq_admin_finance.preview($1,$2,$3) result', [writer.sourceId, actor.id, input.id])
    .catch(financeFailure)
  const state = preview.parse(result.result)
  let next
  try {
    next = adjustedBalance(state.outstanding, '0.00', input.amount, input.direction)
  } catch (error) {
    if (error instanceof RangeError) throw new CoreError(422, error.message)
    throw error
  }
  return {
    id: input.id,
    reason: input.reason,
    payload: {
      amount: input.amount,
      direction: input.direction,
      v3Reason: input.v3Reason,
      financeSource: writer.sourceId,
      currency: state.currency,
      version: state.version,
      调整前待收: state.outstanding,
      调整后待收: next.outstanding,
    },
  }
}

export async function decideV3Adjustment(
  tx: EntityManager,
  writer: V3FinanceWriter,
  actor: Actor,
  item: {
    id: string
    resource_id: string
    requester_id: string
    status: 'pending' | 'approved' | 'rejected'
    payload: unknown
  },
  requestId: string,
) {
  if (!tx.queryRunner?.isTransactionActive || item.status === 'pending' || actor.id === item.requester_id)
    throw new CoreError(403, 'V3 财务复核无效')
  permit(actor, 'finance:approve')
  const payload = approvedPayload.parse(item.payload)
  if (payload.financeSource !== writer.sourceId)
    throw new CoreError(409, '调整申请所属 V3 数据源与当前连接不一致')
  return writer.db
    .transaction('READ COMMITTED', async (source) => {
      const [record] = await source.query(
        'SELECT cdq_admin_finance.decide($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result',
        [
          writer.sourceId,
          item.id,
          item.requester_id,
          actor.id,
          item.resource_id,
          item.status,
          payload.v3Reason,
          payload.amount,
          payload.currency,
          payload.version,
          requestId,
        ],
      )
      const result = receipt.parse(record?.result)
      if (result.decision !== item.status || (item.status === 'approved' && !result.adjustment_id))
        throw new CoreError(409, 'V3 调整回执与审批不一致')
      return result
    })
    .catch(financeFailure)
}
