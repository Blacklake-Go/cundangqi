import type { EntityManager } from 'typeorm'
import { z } from 'zod'
import { schemas } from '@cundangqi/contracts'
import { adjustSettlement } from './finance'
import { prepareStatement, createStatement, financialExportSelection, useFinancialGrant } from './statements'
import { CoreError, permit, type Actor, type Row } from './policy'
import {
  checkUserExportSource,
  consumeUserExport,
  v3ExportSelection,
  type UserExportSource,
} from './user-export'

export const coreActions = {
  disable: 'security:disable',
  restore: 'security:disable',
  delete: 'privacy:approve',
  merge: 'users:edit',
  unlink: 'users:edit',
  revoke: 'sessions:disable',
  'revoke-all': 'sessions:disable',
  export: 'users:export',
  adjust: 'finance:edit',
  'finance.snapshot': 'finance:approve',
  'finance.export': 'finance:export',
  'finance.download': 'finance:export',
  'finance.revoke': 'finance:export',
  'finance.difference.resolve': 'finance:edit',
  resolve: 'security:disable',
  download: 'users:export',
  reveal: 'users:decrypt_sensitive',
  sensitive: 'users:decrypt_sensitive',
  'revoke-download': 'users:export',
  'assign-request': 'privacy:approve',
} as const
export const canResolveSecurityEvent = (roles: readonly string[]) =>
  roles.some((role) => role === 'role_privacy_auditor' || role === 'role_super_admin')

type Action = keyof typeof coreActions
export type CoreApprovalInput = {
  module: string
  action: string
  resourceId: string
  reason: string
  permission: string
  approvePermission: string
  idempotencyKey: string
  payload?: object
  ticket?: string
}
export type CoreApproval = {
  id: string
  requester_id: string
  module: string
  action: string
  resource_id: string
  status: string
  payload: object
}
const standard = schemas.disable
const adjustment = schemas.adjust.pick({ amount: true, direction: true })
const selection = schemas.export.shape.ids
const approvalActions = [
  'disable',
  'restore',
  'delete',
  'merge',
  'unlink',
  'export',
  'adjust',
  'sensitive',
  'finance.snapshot',
  'finance.export',
  'finance.difference.resolve',
]
function policy(action: Action) {
  const permission = coreActions[action]
  return {
    permission,
    module: permission.split(':')[0],
    approvePermission: permission.startsWith('finance:') ? 'finance:approve' : 'privacy:approve',
  }
}
function transaction(tx: EntityManager) {
  if (!tx.queryRunner?.isTransactionActive) throw new CoreError(409, '必须在审计事务中执行')
}
async function required(tx: EntityManager, sql: string, args: unknown[], error: string) {
  const [row] = await tx.query(sql, args)
  if (!row) throw new CoreError(409, error)
  return row
}
async function checkTicket(tx: EntityManager, userId: string, ticket: string) {
  await required(
    tx,
    `SELECT id FROM support_tickets WHERE id=$1 AND user_id=$2 AND status='open' FOR SHARE`,
    [ticket, userId],
    '无有效关联工单',
  )
}

async function revokeSessions(tx: EntityManager, userId: string) {
  const [result] = await tx.query(
    `WITH revoked AS (
    UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now() RETURNING id
  ) SELECT count(*)::int AS revoked FROM revoked`,
    [userId],
  )
  return result
}

async function revokeAccountAccess(tx: EntityManager, userId: string) {
  await revokeSessions(tx, userId)
  const [agent] = await tx.query("SELECT 1 FROM admin_schema_versions WHERE name='07-agent.up.sql'")
  if (!agent) return
  await tx.query(
    `UPDATE user_agent_connections SET status='revoked' WHERE user_id=$1 AND status<>'revoked'`,
    [userId],
  )
  await tx.query(
    `UPDATE agent_tokens t SET revoked_at=now() FROM user_agent_connections c
    WHERE t.connection_id=c.id AND c.user_id=$1 AND t.revoked_at IS NULL`,
    [userId],
  )
  await tx.query(
    `UPDATE device_authorizations SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`,
    [userId],
  )
}

async function immediate(
  tx: EntityManager,
  action: Action,
  key: string,
  actor: Actor,
  exportSource: UserExportSource | null,
): Promise<Row> {
  switch (action) {
    case 'finance.download':
    case 'finance.revoke':
      return useFinancialGrant(tx, key, actor.id, action === 'finance.revoke')
    case 'resolve':
      if (!canResolveSecurityEvent(actor.roles)) throw new CoreError(403, '客服仅可发起申请')
      return required(
        tx,
        `WITH result AS (UPDATE user_security_events SET resolved_at=now(),resolved_by=$2
        WHERE id=$1 AND resolved_at IS NULL RETURNING id,resolved_at) SELECT * FROM result`,
        [key, actor.id],
        '安全事件不存在或已处理',
      )
    case 'assign-request':
      return required(
        tx,
        `WITH result AS (UPDATE user_data_requests SET status='assigned',assigned_to=$2,updated_at=now()
        WHERE id=$1 AND status='pending' RETURNING id,status) SELECT * FROM result`,
        [key, actor.id],
        '工单不可领取',
      )
    case 'revoke':
      return required(
        tx,
        `WITH result AS (UPDATE refresh_tokens SET revoked_at=now()
        WHERE id=$1 AND revoked_at IS NULL AND expires_at>now() RETURNING id,revoked_at) SELECT * FROM result`,
        [key],
        '会话不存在或已失效',
      )
    case 'revoke-all': {
      const user = await required(
        tx,
        `SELECT id FROM users WHERE ${key.length === 8 ? 'root_code' : 'id'}=$1 FOR UPDATE`,
        [key],
        '用户不存在',
      )
      return { id: user.id, ...(await revokeSessions(tx, user.id)) }
    }
    case 'revoke-download':
      return required(
        tx,
        `WITH result AS (UPDATE admin_export_download_grants g SET revoked_at=now()
        FROM admin_export_jobs j JOIN admin_approval_requests a ON a.id=j.approval_id
        WHERE j.id=g.job_id AND j.id=$1 AND j.admin_id=$2 AND g.used_at IS NULL AND g.revoked_at IS NULL
        AND a.payload->>'exportSource' IS NOT DISTINCT FROM $3::text
        RETURNING j.id,g.revoked_at) SELECT * FROM result`,
        [key, actor.id, exportSource?.key ?? null],
        '下载授权无效',
      )
    case 'download':
      return consumeUserExport(tx, key, actor.id, exportSource)
    case 'reveal':
      await required(
        tx,
        `WITH result AS (UPDATE admin_sensitive_access_grants SET used_at=clock_timestamp()
        WHERE approval_id=(SELECT g.approval_id FROM admin_sensitive_access_grants g
        JOIN support_tickets t ON t.id=g.ticket_id AND t.user_id=g.user_id AND t.status='open'
        WHERE g.user_id=$1 AND g.admin_id=$2 AND g.used_at IS NULL AND g.expires_at>clock_timestamp()
        ORDER BY g.expires_at LIMIT 1 FOR UPDATE OF g,t) RETURNING approval_id) SELECT * FROM result`,
        [key, actor.id],
        '无有效调阅授权',
      )
      return required(
        tx,
        `SELECT height_cm,weight_kg,chest_cm,waist_cm,hips_cm FROM profile_measurements
        WHERE user_id=$1`,
        [key],
        '无可调阅记录',
      )
    default:
      throw new CoreError(400, '未支持的操作')
  }
}

async function mergePreview(tx: EntityManager, record: string) {
  const pair = await required(
    tx,
    `SELECT source_user_id,target_user_id FROM user_merge_records WHERE id=$1
    AND source_verified_at<=confirmed_at AND target_verified_at<=confirmed_at AND confirmed_at<=now()
    AND merged_at IS NULL FOR UPDATE`,
    [record],
    '需要核验两个账户并取得本人确认',
  )
  const users = await tx.query(
    `SELECT id FROM users WHERE id IN ($1,$2) AND canonical_user_id IS NULL AND status='active'
    ORDER BY id FOR UPDATE`,
    [pair.source_user_id, pair.target_user_id],
  )
  if (users.length !== 2) throw new CoreError(409, '源账户或目标账户不可用')
  // No automatic transfer of ownership for a source with any business history.
  const [impact] = await tx.query(
    `SELECT
    (SELECT count(*)::int FROM schedules WHERE user_id=$1) AS schedules,
    (SELECT count(*)::int FROM tasks WHERE user_id=$1) AS tasks,
    (SELECT count(*)::int FROM clients WHERE user_id=$1) AS clients,
    (SELECT count(*)::int FROM business_followups WHERE user_id=$1) AS followups,
    (SELECT count(*)::int FROM transactions WHERE user_id=$1) AS transactions,
    (SELECT count(*)::int FROM reconciliation_statements WHERE user_id=$1) AS statements,
    (SELECT count(*)::int FROM portfolio_assets WHERE user_id=$1) AS assets,
    (SELECT count(*)::int FROM users WHERE canonical_user_id=$1) AS aliases`,
    [pair.source_user_id],
  )
  if (Object.values(impact).some((x) => x !== 0))
    throw new CoreError(409, '存在历史业务或多级映射，需先人工核查，未转移任何数据')
  return { ...pair, impact }
}

async function checkAccountAction(tx: EntityManager, action: Action, key: string) {
  if (action === 'disable' || action === 'restore') {
    return required(
      tx,
      `SELECT id,status,updated_at::text AS version FROM users WHERE id=$1 AND status=$2
      AND canonical_user_id IS NULL FOR UPDATE`,
      [key, action === 'disable' ? 'active' : 'disabled'],
      '账户状态不允许此操作',
    )
  }
  if (action === 'delete') {
    const request = await required(
      tx,
      `SELECT r.user_id FROM user_data_requests r JOIN users u ON r.user_id=u.id
      WHERE r.id=$1 AND r.kind='deletion' AND r.status IN ('pending','assigned')
        AND r.verified_at<=r.confirmed_at AND r.confirmed_at<=now() AND u.status='active' FOR UPDATE OF r,u`,
      [key],
      '没有已核验并确认的注销申请',
    )
    const [conflict] = await tx.query(
      `SELECT EXISTS(SELECT FROM schedules WHERE user_id=$1 AND deleted_at IS NULL
        AND status IN ('confirmed','pending')) OR EXISTS(SELECT FROM settlements WHERE user_id=$1
        AND status<>'cancelled' AND (status<>'paid' OR outstanding_amount<>0))
        OR EXISTS(SELECT FROM reconciliation_statements s
          WHERE s.user_id=$1 AND s.status NOT IN ('cancelled','settled')
          AND NOT EXISTS(SELECT FROM admin_monthly_snapshots m WHERE m.statement_id=s.id)) AS blocked`,
      [request.user_id],
    )
    if (conflict.blocked) throw new CoreError(409, '存在未完结档期、结算或对账单')
    return request
  }
  if (action === 'merge') return mergePreview(tx, key)
  if (action === 'unlink') {
    const channel = await required(
      tx,
      `SELECT c.user_id,c.channel_code FROM user_channel_accounts c JOIN users u ON u.id=c.user_id
      WHERE c.id=$1 AND u.status='active' AND c.status='active' FOR UPDATE OF u,c`,
      [key],
      '无有效渠道账户',
    )
    await required(
      tx,
      `SELECT id FROM user_channel_accounts WHERE id<>$1 AND user_id=$2 AND status='active' LIMIT 1`,
      [key, channel.user_id],
      '禁止解绑最后一个有效渠道',
    )
    return channel
  }
  throw new CoreError(400, '未知账户操作')
}

export async function writeCore(
  tx: EntityManager,
  action: string,
  body: unknown,
  actor: Actor,
  idempotencyKey: string,
  requestApproval: (input: CoreApprovalInput) => Promise<CoreApproval>,
  exportSource: UserExportSource | null = null,
): Promise<Row> {
  transaction(tx)
  if (!Object.hasOwn(coreActions, action)) throw new CoreError(403, '未知权限')
  const name = action as Action
  const rules = policy(name)
  permit(actor, rules.permission)
  const base = { action, ...rules, idempotencyKey }
  if (action === 'finance.difference.resolve')
    throw new CoreError(409, '对账差异销项仅适用于已启用 V3 财务桥接的原生差异')
  if (action === 'finance.snapshot') {
    const input = schemas[action].parse(body)
    const payload = await prepareStatement(tx, input)
    return requestApproval({ ...base, resourceId: input.payerId, reason: input.reason, payload })
  }
  if (action === 'finance.export') {
    const input = schemas[action].parse(body)
    const payload = await financialExportSelection(tx, input.ids)
    return requestApproval({ ...base, resourceId: actor.id, reason: input.reason, payload })
  }
  if (action === 'export') {
    const input = schemas.export.parse(body)
    let payload: { ids: string[]; exportSource?: string; exportBinding?: string; exportPreview?: string[] } =
      {
        ids: input.ids,
      }
    if (exportSource) {
      const result = await v3ExportSelection(exportSource, input.ids)
      if (result.rows.length !== input.ids.length) throw new CoreError(404, '选定用户不存在')
      payload = {
        ids: input.ids,
        exportSource: exportSource.key,
        exportBinding: result.binding,
        exportPreview: result.rows
          .slice(0, 5)
          .map(({ root_code }) => root_code.slice(0, 3) + '***' + root_code.slice(-2)),
      }
    } else {
      const [count] = await tx.query(`SELECT count(*)::int AS n FROM users WHERE id=ANY($1::uuid[])`, [
        input.ids,
      ])
      if (count.n !== input.ids.length) throw new CoreError(404, '选定用户不存在')
    }
    return requestApproval({
      ...base,
      reason: input.reason,
      resourceId: actor.id,
      payload,
    })
  }
  if (action === 'adjust') {
    const input = schemas.adjust.parse(body)
    if (input.v3Reason) throw new CoreError(422, '当前结算源不支持 V3 调整类型')
    const state = await adjustSettlement(tx, input.id, input.amount, input.direction)
    return requestApproval({
      ...base,
      reason: input.reason,
      resourceId: input.id,
      payload: { amount: input.amount, direction: input.direction, ...state },
    })
  }
  if (action === 'sensitive') {
    const input = schemas.sensitive.parse(body)
    await checkTicket(tx, input.id, input.ticket)
    return requestApproval({
      ...base,
      reason: input.reason,
      resourceId: input.id,
      ticket: input.ticket,
      payload: { ticket: input.ticket },
    })
  }
  const input = (action === 'revoke-all' ? schemas[action] : standard).parse(body)
  if (!approvalActions.includes(action)) return immediate(tx, name, input.id, actor, exportSource)
  const payload = await checkAccountAction(tx, name, input.id)
  return requestApproval({ ...base, reason: input.reason, resourceId: input.id, payload })
}

export async function executeCore(
  tx: EntityManager,
  approval: CoreApproval,
  actor: Actor,
  exportSource: UserExportSource | null = null,
): Promise<Row> {
  transaction(tx)
  const { action, resource_id: key, requester_id: requester, id: approvalId } = approval
  if (!approvalActions.includes(action) || approval.status !== 'approved' || requester === actor.id)
    throw new CoreError(403, '审批无效')
  const name = action as Action
  const rules = policy(name)
  permit(actor, rules.approvePermission)
  const approved = await required(
    tx,
    `SELECT a.payload FROM admin_approval_requests a JOIN admin_approval_decisions d
    ON d.approval_id=a.id AND d.decision='approved' WHERE a.id=$1 AND a.requester_id=$2 AND a.module=$3
    AND a.resource_id=$4 AND a.action=$5 AND a.permission=$6 AND a.approve_permission=$7 AND a.status='approved'
    AND d.reviewer_id=$8 FOR UPDATE OF a`,
    [approvalId, requester, rules.module, key, action, rules.permission, rules.approvePermission, actor.id],
    '缺少有效双人审批',
  )
  if (action === 'finance.snapshot') {
    const input = schemas[action].omit({ reason: true }).parse({
      ids: approved.payload.ids,
      payerId: key,
      month: approved.payload.month,
    })
    return createStatement(tx, input, approvalId, approved.payload.digest)
  }
  if (action === 'finance.export') {
    const ids = schemas[action].shape.ids.parse(approved.payload.ids)
    await financialExportSelection(tx, ids)
    const [grant] = await tx.query(
      `INSERT INTO admin_finance_export_grants(approval_id,admin_id,transaction_ids)
      VALUES($1,$2,$3) RETURNING approval_id,expires_at`,
      [approvalId, requester, ids],
    )
    return grant
  }
  if (action === 'adjust') {
    const input = adjustment
      .extend({ currency: z.string().length(3), version: z.string() })
      .parse(approved.payload)
    return adjustSettlement(tx, key, input.amount, input.direction, {
      approvalId,
      currency: input.currency,
      version: input.version,
    })
  }
  if (action === 'export') {
    checkUserExportSource(approved.payload, exportSource)
    const ids = selection.parse(approved.payload.ids)
    if (
      exportSource &&
      (await v3ExportSelection(exportSource, ids)).binding !== approved.payload.exportBinding
    )
      throw new CoreError(409, '用户范围已变更，请重新申请')
    const [job] = await tx.query(
      `INSERT INTO admin_export_jobs(admin_id,approval_id,user_ids) VALUES($1,$2,$3) RETURNING id`,
      [requester, approvalId, ids],
    )
    await tx.query(`INSERT INTO admin_export_download_grants(job_id) VALUES($1)`, [job.id])
    return { jobId: job.id }
  }
  if (action === 'sensitive') {
    const ticket = schemas.sensitive.shape.ticket.parse(approved.payload.ticket)
    await checkTicket(tx, key, ticket)
    const [grant] = await tx.query(
      `INSERT INTO admin_sensitive_access_grants(approval_id,user_id,admin_id,ticket_id)
      VALUES($1,$2,$3,$4) RETURNING expires_at`,
      [approvalId, key, requester, ticket],
    )
    return grant
  }
  const current = await checkAccountAction(tx, name, key)
  await required(
    tx,
    `SELECT id FROM admin_approval_requests WHERE id=$1 AND payload=$2::jsonb`,
    [approvalId, JSON.stringify(current)],
    '影响范围已变化，请重新申请',
  )
  if (action === 'merge') {
    await tx.query(
      `UPDATE user_merge_records SET merged_at=now(),merge_snapshot=$2,approval_id=$3 WHERE id=$1`,
      [key, current, approvalId],
    )
    await tx.query(
      `UPDATE users SET canonical_user_id=$2,status='disabled',updated_at=clock_timestamp() WHERE id=$1`,
      [current.source_user_id, current.target_user_id],
    )
    await revokeAccountAccess(tx, current.source_user_id)
    return { status: 'merged', source: current.source_user_id, target: current.target_user_id }
  }
  if (action === 'unlink') {
    await tx.query(`UPDATE user_channel_accounts SET status='unlinked' WHERE id=$1`, [key])
    await tx.query(
      `UPDATE refresh_tokens SET revoked_at=now() WHERE channel_account_id=$1 AND revoked_at IS NULL`,
      [key],
    )
    return { status: 'unlinked' }
  }
  if (action === 'delete') {
    await tx.query(`UPDATE user_data_requests SET status='cooldown',updated_at=now() WHERE id=$1`, [key])
    await tx.query(
      `UPDATE users SET status='deleting',delete_after=now()+interval '15 days',updated_at=clock_timestamp() WHERE id=$1`,
      [current.user_id],
    )
    await revokeAccountAccess(tx, current.user_id)
    return { status: 'cooldown' }
  }
  const status = action === 'disable' ? 'disabled' : 'active'
  await tx.query('UPDATE users SET status=$2,updated_at=clock_timestamp() WHERE id=$1', [key, status])
  if (status === 'disabled') await revokeAccountAccess(tx, key)
  return { status }
}
