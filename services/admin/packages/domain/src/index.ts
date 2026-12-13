import { readMetrics } from './metrics'
import { isDeepStrictEqual } from 'node:util'
import type { EntityManager } from 'typeorm'
import { appPreviewPages, schemas, type Command, type ListQuery } from '@cundangqi/contracts'
import { CoreError, type CoreApproval, type CoreApprovalInput } from './core'
import { paginate, permit, type Actor } from './core/policy'
import {
  products,
  productChange,
  productViews,
  productSnapshot,
  maintenanceEnvironmentView,
  type ReleaseAudience,
} from './products'
import { operations, operationChange, operationViews } from './operations'
import { readGrowth } from './growth'
import { readV3Analytics } from './core/v3-analytics'
import { agentRules, agentChange, agentViews, agentSnapshot } from './agent'
export * from './client-release'
export * from './core'
export { readV3 } from './core/v3-read'
export { readV3DashboardQueue } from './core/v3-dashboard-queue'
export { prepareV3Monthly, decideV3Monthly } from './core/v3-monthly'
export {
  prepareV3DifferenceResolution,
  decideV3DifferenceResolution,
} from './core/v3-difference-resolution'
export {
  prepareV3Adjustment,
  decideV3Adjustment,
  validateV3FinanceWriter,
  type V3FinanceWriter,
} from './core/v3-finance'
export {
  isV3SessionAction,
  revokeV3Sessions,
  validateV3SessionWriter,
  type V3SessionWriter,
} from './core/v3-sessions'
export * from './system'
export { enabledFor } from './products'
export { checkRolloutAudience, isRolloutAction, type ReleaseAudience } from './products'
const rules = { ...products, ...operations, ...agentRules }
export const managementActions = Object.fromEntries(Object.entries(rules).map(([k, v]) => [k, v[0]]))
type ManagementActor = Actor & { canAccess: (resource: string) => boolean; releaseAudience?: ReleaseAudience }
function requireScope(actor: ManagementActor, resource: string) {
  if (!actor.canAccess?.(resource)) throw new CoreError(403, '无权处理此页面资源')
}
const views = { ...productViews, ...operationViews, ...agentViews }
const readKeys: Record<string, string[]> = {
  APP: ['apps:view', 'apps:view', 'versions:create', 'releases:view', 'flags:edit', 'maintenance:edit'],
  OPS: ['ops:view', 'ops:edit', 'ops:create', 'ops:edit', 'agreements:edit', 'tickets:view'],
  DATA: [
    'analytics:view',
    'analytics:view',
    'analytics:view',
    'analytics:view',
    'analytics_finance:view',
    'analytics:view',
  ],
  AG: [
    'agent_hub:view',
    'agent_hub:edit',
    'agent_hub:edit',
    'agent_hub:edit',
    'agent_hub:edit',
    'agent_hub:edit',
    'agent_hub:edit',
    'agent_hub:view',
    'agent_audit:view',
    'agent_hub:view',
    'agent_hub:edit',
  ],
}
export async function readManagement(
  tx: EntityManager,
  id: string,
  q: ListQuery,
  actor: ManagementActor,
  source: 'legacy' | 'v3' = 'legacy',
) {
  const [, module, n] = id.split('-')
  const key = readKeys[module]?.[Number(n) - 1]
  if (!key) throw new CoreError(404, '无此页面')
  permit(actor, key)
  requireScope(actor, id)
  if (id === 'ADMIN-DATA-001') return readGrowth(tx, q, source)
  if (source === 'v3' && id.startsWith('ADMIN-DATA-')) return readV3Analytics(tx, id, q)
  if (id === 'ADMIN-AG-010' && q.period === '90d')
    throw new CoreError(400, '调用统计支持今日、近 7 日或近 30 日')
  let view = views[module + '-' + n]
  const args: unknown[] = id === 'ADMIN-DATA-005' ? [null] : id === 'ADMIN-AG-010' ? [q.period ?? '7d'] : []
  if (id === 'ADMIN-APP-005') args.push(actor.releaseAudience?.key ?? 'legacy')
  const detail = ['ADMIN-APP-002', 'ADMIN-OPS-002'].includes(id)
  if (detail) {
    if (module === 'OPS' && q.id === 'new') return { rows: [], total: 0 }
    view = views[module + '-001'] + ' WHERE ' + (module === 'OPS' ? 'id::text' : 'a.id') + '=$1'
    args.push(q.id)
  }
  if (id === 'ADMIN-APP-006' && q.env) {
    view = maintenanceEnvironmentView
    args.push(q.env)
  }
  if (!view) throw new CoreError(404, '无此数据视图')
  if (q.app && Object.values(appPreviewPages).some((route) => route === id)) {
    args.push(q.app)
    view = `SELECT * FROM (${view}) selected_app WHERE "应用"=$${args.length}`
  }
  if (id === 'ADMIN-APP-005' && q.env) {
    args.push(q.env)
    view = `SELECT * FROM (${view}) selected_env WHERE "环境"=$${args.length}`
  }
  const result = await paginate(tx, view, args, q)
  if (detail && !result.total) throw new CoreError(404, '记录不存在')
  if (id === 'ADMIN-APP-002' && q.appTab && Object.hasOwn(appPreviewPages, q.appTab)) {
    const page = appPreviewPages[q.appTab as keyof typeof appPreviewPages]
    const { rows, total } = await readManagement(
      tx,
      page,
      {
        app: schemas.version.shape.app.parse(q.id),
        dir: 'desc',
        page: 1,
        pageSize: 5,
      },
      actor,
    )
    result.appPreview = { rows, total }
  }
  result.metrics = await readMetrics(tx, id, q.period)
  return result
}
type Managed = keyof typeof rules
async function snapshot(tx: EntityManager, action: Managed, input: unknown, audience?: ReleaseAudience) {
  if (Object.hasOwn(products, action))
    return productSnapshot(tx, action as keyof typeof products, input, audience)
  if (Object.hasOwn(agentRules, action)) return agentSnapshot(tx, action as keyof typeof agentRules, input)
}
async function change(
  tx: EntityManager,
  action: Managed,
  body: unknown,
  actor: ManagementActor,
  approval?: string,
) {
  if (Object.hasOwn(products, action))
    return productChange(tx, action as keyof typeof products, body, approval, actor.releaseAudience)
  if (Object.hasOwn(operations, action))
    return operationChange(tx, action as keyof typeof operations, body, actor.id, approval)
  return agentChange(tx, action as keyof typeof agentRules, body, approval)
}
export async function writeManagement(
  tx: EntityManager,
  key: string,
  input: unknown,
  actor: ManagementActor,
  idempotencyKey: string,
  request: (args: CoreApprovalInput) => Promise<CoreApproval>,
) {
  if (!Object.hasOwn(rules, key) || !tx.queryRunner?.isTransactionActive) throw new CoreError(403, '禁止操作')
  const action = key as Managed
  const [permission, approvePermission] = rules[action]
  permit(actor, permission)
  requireScope(actor, action)
  const value = schemas[action].parse(input)
  if (!approvePermission) return change(tx, action, value, actor)
  const resourceId =
    'id' in value
      ? value.id
      : 'app' in value
        ? (value.app ?? action)
        : 'env' in value
          ? value.env
          : 'name' in value
            ? value.name
            : action
  const payload = { ...value }
  const review = await snapshot(tx, action, value, actor.releaseAudience)
  if (review) Object.assign(payload, { _review: review })
  if (action === 'publish' || action === 'withdraw') {
    const [row] = await tx.query(
      'SELECT updated_at::text AS revision,title FROM announcements WHERE id=$1 AND status=$2 FOR SHARE',
      [resourceId, action === 'publish' ? 'draft' : 'published'],
    )
    if (!row) throw new CoreError(409, '公告状态已变更')
    Object.assign(payload, { _revision: row.revision, _title: row.title })
  }
  return request({
    action,
    module: permission.split(':')[0],
    resourceId,
    reason: value.reason,
    permission,
    approvePermission,
    payload,
    idempotencyKey,
  })
}
export async function executeManagement(tx: EntityManager, item: CoreApproval, actor: ManagementActor) {
  if (
    !Object.hasOwn(rules, item.action) ||
    !tx.queryRunner?.isTransactionActive ||
    item.status !== 'approved' ||
    item.requester_id === actor.id
  )
    throw new CoreError(403, '审批无效')
  const action = item.action as Managed
  const [permission, approval] = rules[action]
  if (!approval || !permission.startsWith(item.module + ':')) throw new CoreError(403, '审批类型错误')
  permit(actor, approval)
  requireScope(actor, action)
  const [record] = await tx.query(
    `SELECT a.payload FROM admin_approval_requests a
   JOIN admin_approval_decisions d ON a.id=d.approval_id AND d.reviewer_id=$2 AND d.decision='approved'
   WHERE a.id=$1 AND a.status='approved' AND a.requester_id=$3 AND a.action=$4 AND a.module=$5
    AND a.resource_id=$6 AND a.permission=$7 AND a.approve_permission=$8
    AND NOT EXISTS (SELECT FROM admin_audit_events e WHERE e.approval_id=a.id AND e.action=a.action||'.executed')
    FOR UPDATE OF a`,
    [item.id, actor.id, item.requester_id, action, item.module, item.resource_id, permission, approval],
  )
  if (!record) throw new CoreError(403, '缺少有效的审批记录')
  const { _review, ...body } = record.payload
  if (action === 'publish' || action === 'withdraw') {
    const [same] = await tx.query(
      'SELECT id FROM announcements WHERE id=$1 AND updated_at::text=$2 FOR UPDATE',
      [item.resource_id, body._revision],
    )
    if (!same) throw new CoreError(409, '公告内容已变更，请重新审核')
    delete body._revision
    delete body._title
  }
  const input = schemas[action as Command].parse(body)
  if (!isDeepStrictEqual(_review, await snapshot(tx, action, input, actor.releaseAudience)))
    throw new CoreError(409, '审批内容或影响范围已变更，请重新申请')
  return change(tx, action, input, actor, item.id)
}
