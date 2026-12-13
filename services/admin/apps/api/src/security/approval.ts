import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { permissions, type PermissionKey } from '@cundangqi/admin-permissions'
import type { EntityManager } from 'typeorm'
import { z } from 'zod'
import { audit } from './audit'
import { adminFor, requireAccess, requireActionPage, type AdminRequest } from './access'

export interface Approval {
  id: string
  requester_id: string
  module: string
  action: string
  resource_id: string
  reason: string
  permission: string
  approve_permission: string
  payload: Record<string, unknown>
  ticket: string | null
  status: 'pending' | 'approved' | 'rejected'
  created_at: Date
  idempotency_key: string
}

interface Application {
  module: string
  action: string
  resourceId: string
  reason: string
  permission: string
  approvePermission: string
  payload?: object
  ticket?: string
  idempotencyKey: string
}

const reasonSchema = z.string().trim().min(1).max(500)

export async function requestApproval(
  tx: EntityManager,
  req: AdminRequest,
  input: Application,
): Promise<Approval> {
  requireAccess(req.admin, input.permission, true)
  requireActionPage(req.admin, input.action)
  if (
    !permissions.includes(input.approvePermission as PermissionKey) ||
    !input.approvePermission.endsWith(':approve')
  ) {
    throw new ForbiddenException('无效的审批权限')
  }
  const reason = reasonSchema.parse(input.reason)
  const key = z.string().trim().min(1).max(128).parse(input.idempotencyKey)
  const ticket = input.ticket?.trim() || null
  if (input.permission.endsWith(':decrypt_sensitive') && !ticket)
    throw new BadRequestException('请填写工单号')
  const args = [
    req.admin.id,
    key,
    input.module,
    input.action,
    input.resourceId,
    reason,
    input.permission,
    input.approvePermission,
    JSON.stringify(input.payload ?? {}),
    ticket,
  ]
  const [created] = await tx.query(
    `INSERT INTO admin_approval_requests
    (requester_id,idempotency_key,module,action,resource_id,reason,permission,approve_permission,payload,ticket)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT(requester_id,idempotency_key) DO NOTHING RETURNING *`,
    args,
  )
  if (!created) {
    const [prior] = await tx.query(
      `SELECT * FROM admin_approval_requests WHERE requester_id=$1
      AND idempotency_key=$2 AND module=$3 AND action=$4 AND resource_id=$5 AND reason=$6
      AND permission=$7 AND approve_permission=$8 AND payload=$9 AND ticket IS NOT DISTINCT FROM $10`,
      args,
    )
    if (!prior) throw new ConflictException('重复请求的内容不一致')
    return prior
  }
  await audit(tx, req, {
    module: input.module,
    action: input.action + '.requested',
    resourceId: input.resourceId,
    reason,
    approvalId: created.id,
    after: { status: 'pending' },
  })
  return created
}

export async function decideApproval(
  tx: EntityManager,
  req: AdminRequest,
  id: string,
  decision: 'approved' | 'rejected',
  reason: string,
): Promise<Approval> {
  const note = reasonSchema.parse(reason)
  z.enum(['approved', 'rejected']).parse(decision)
  const [item]: Approval[] = await tx.query('SELECT * FROM admin_approval_requests WHERE id=$1 FOR UPDATE', [
    z.string().uuid().parse(id),
  ])
  if (!item) throw new NotFoundException('申请不存在')
  requireAccess(req.admin, item.approve_permission, true)
  requireActionPage(req.admin, item.action)
  if (item.requester_id === req.admin.id) throw new ForbiddenException('不可审批本人申请')
  if (item.status !== 'pending') throw new ConflictException('申请已处理')
  if (decision === 'approved') {
    const requester = await adminFor(tx, item.requester_id, new Date(0))
    requireAccess(requester, item.permission)
    requireActionPage(requester, item.action)
  }
  await tx.query(
    `INSERT INTO admin_approval_decisions(approval_id,requester_id,reviewer_id,decision,reason)
    VALUES($1,$2,$3,$4,$5)`,
    [id, item.requester_id, req.admin.id, decision, note],
  )
  await tx.query('UPDATE admin_approval_requests SET status=$2 WHERE id=$1', [id, decision])
  await audit(tx, req, {
    module: item.module,
    action: item.action + '.' + decision,
    resourceId: item.resource_id,
    approvalId: id,
    reason: note,
    before: { status: item.status },
    after: { status: decision },
  })
  return { ...item, status: decision }
}
