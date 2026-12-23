import type { EntityManager } from 'typeorm'
import { z } from 'zod'
import { schemas, querySchema, type ListQuery } from '@cundangqi/contracts'
import { CoreError, paginate, permit, type Actor, type Page, type Row } from '../core/policy'
import type { CoreApproval, CoreApprovalInput } from '../core/write'

const admins = `SELECT u.id,u.created_at AS _order,u.name AS "姓名",
  left(u.email,1)||'***@***' AS "企业邮箱",u.status AS "状态",
  (SELECT string_agg(role,', ' ORDER BY role) FROM admin_user_roles WHERE admin_id=u.id) AS "角色",
  CASE WHEN EXISTS(SELECT FROM admin_user_roles WHERE admin_id=u.id AND role='role_super_admin')
    THEN '密码' WHEN EXISTS(SELECT FROM admin_mfa_credentials WHERE admin_id=u.id)
    THEN '密码及动态口令' ELSE '待登记动态口令' END AS "登录方式",
  (SELECT max(mfa_at) FROM admin_sessions WHERE admin_id=u.id AND mfa_at>to_timestamp(0)) AS "最近 MFA",
  u.created_at AS "创建时间" FROM admin_users u`
const audit = `SELECT a.id,a.created_at AS _order,a.created_at AS "时间",a.actor_admin_id AS "管理员",
  a.actor_role AS "角色",a.module AS "模块",a.action AS "操作",a.resource_id AS "对象",
  a.outcome AS "状态",a.before_diff AS "变更前",a.after_diff AS "变更后",a.reason AS "原因",
  a.request_id AS "请求编号",a.approval_id AS "审批编号",d.reviewer_id AS "复核人"
  FROM admin_audit_events a LEFT JOIN admin_approval_decisions d ON a.approval_id=d.approval_id`
const queries: Record<string, [string, string]> = {
  'ADMIN-SYS-001': ['admins:view', admins],
  'ADMIN-SYS-002': ['admins:edit', admins + ' WHERE u.id=$1'],
  'ADMIN-SYS-003': [
    'roles:view',
    `SELECT role AS id,role AS _order,role AS "角色",
    (SELECT count(*) FROM admin_user_roles WHERE role=r.role) AS "成员数",
    (SELECT count(*) FROM admin_role_permissions WHERE role=r.role) AS "有效权限数" FROM admin_roles r`,
  ],
  'ADMIN-SYS-004': [
    'roles:edit',
    `SELECT r.role||':'||split_part(p.permission,':',1) AS id,r.role AS _order,
    r.role AS "角色",split_part(p.permission,':',1) AS "模块",
    jsonb_object_agg(split_part(p.permission,':',2),g.role IS NOT NULL) AS "授权矩阵",
    array_remove(array_agg(v.permission),NULL) AS "可恢复权限"
    FROM admin_roles r CROSS JOIN admin_permissions p
    LEFT JOIN admin_role_permissions g ON g.role=r.role AND g.permission=p.permission
    LEFT JOIN admin_revoked_permissions v ON v.role=r.role AND v.permission=p.permission
    GROUP BY r.role,split_part(p.permission,':',1)`,
  ],
  'ADMIN-SYS-005': ['audit:view', audit],
  'ADMIN-SYS-006': [
    'sys_security:edit',
    audit + " WHERE a.module IN ('auth','AdminAuthController') OR a.outcome='denied'",
  ],
  'ADMIN-SYS-007': [
    'monitoring:view',
    `SELECT 'postgres' AS id,1 AS _order,'PostgreSQL' AS "服务",
    CASE WHEN pg_is_in_recovery() THEN '只读恢复中' ELSE '查询正常' END AS "状态",now() AS "采集时间"
    UNION ALL SELECT 'api',2,'Admin API','当前请求已到达',now()
    UNION ALL SELECT 'sla',3,'网关 SLA','未接入监控',NULL`,
  ],
  'ADMIN-SYS-008': [
    'backups:view',
    `SELECT s.id,s.captured_at AS _order,s.captured_at AS "快照时间",
    s.encrypted_bytes::text AS "加密字节数",s.digest AS "SHA-256",s.verified_at AS "验证时间",
    coalesce((SELECT status FROM admin_restore_requests WHERE snapshot_id=s.id ORDER BY created_at DESC LIMIT 1),
      CASE WHEN s.verified_at IS NULL THEN 'unverified' ELSE 'verified' END) AS "状态"
    FROM admin_backup_snapshots s`,
  ],
  'ADMIN-SYS-009': [
    'settings:edit',
    `SELECT approval_id AS id,created_at AS _order,base_currency AS "基准币种",
    period_day AS "账期日",created_at AS "生效时间" FROM admin_system_settings`,
  ],
}
const metrics: Record<string, string> = {
  'ADMIN-SYS-006': `SELECT '超级管理员使用密码，其余角色使用动态口令' AS "登录验证",'8 小时' AS "会话有效期",'超管会话内免重验；其他角色 15 分钟' AS "升阶窗口",
    (SELECT count(*)::int FROM admin_ip_allowlist) AS "白名单网段数"`,
  'ADMIN-SYS-007': `SELECT (SELECT count(*)::int FROM admin_sessions
    WHERE revoked_at IS NULL AND expires_at>now() AND (mfa_at IS NOT NULL OR password_verified_at IS NOT NULL)) AS "有效会话",
    (SELECT count(*)::int FROM notification_jobs WHERE status='queued') AS "通知队列",
    (SELECT count(*)::int FROM admin_approval_requests WHERE status='pending') AS "待复核"`,
  'ADMIN-SYS-009': `SELECT '默认脱敏' AS "隐私保护",'强制双人审批' AS "财务调整",
    coalesce((SELECT base_currency FROM admin_system_settings ORDER BY created_at DESC LIMIT 1),'未设置') AS "基准币种",
    coalesce((SELECT period_day::text FROM admin_system_settings ORDER BY created_at DESC LIMIT 1),'未设置') AS "账期日"`,
}

export async function readSystem(
  tx: EntityManager,
  pageId: string,
  query: ListQuery,
  actor: Actor,
): Promise<Page> {
  if (!Object.hasOwn(queries, pageId)) throw new CoreError(404, '系统页面不存在')
  const [permission, sql] = queries[pageId]
  const detail = pageId === 'ADMIN-SYS-002'
  permit(actor, detail && query.id === 'new' ? 'admins:create' : permission)
  if (
    pageId === 'ADMIN-SYS-007' &&
    !actor.roles.some((role) => ['role_super_admin', 'role_devops', 'role_readonly_auditor'].includes(role))
  ) {
    throw new CoreError(403, '此角色无权访问系统监控')
  }
  const parsed = querySchema.extend({ id: z.string().optional() }).parse(query)
  if (detail && parsed.id === 'new') return { rows: [], total: 0 }
  const result = await paginate(tx, sql, detail ? [z.string().uuid().parse(parsed.id)] : [], parsed)
  if (detail && !result.rows.length) throw new CoreError(404, '管理员不存在')
  if (metrics[pageId]) result.metrics = (await tx.query(metrics[pageId]))[0]
  return result
}

export const systemActions = {
  'admin.create': 'admins:create',
  'admin.role': 'admins:edit',
  'admin.status': 'admins:disable',
  'role.permission': 'roles:edit',
  'system.settings': 'settings:edit',
  'backup.restore': 'backups:approve',
} as const
type Action = keyof typeof systemActions
function policy(tx: EntityManager, action: string) {
  if (!tx.queryRunner?.isTransactionActive) throw new CoreError(409, '系统变更必须在审计事务中执行')
  if (!Object.hasOwn(systemActions, action)) throw new CoreError(403, '未知系统权限')
  const name = action as Action
  const permission = systemActions[name]
  const module = permission.split(':')[0]
  return { name, permission, module, approvePermission: module + ':approve' }
}
async function requireRow(tx: EntityManager, sql: string, args: unknown[], message: string) {
  const [row] = await tx.query(sql, args)
  if (!row) throw new CoreError(409, message)
  return row
}

export async function writeSystem(
  tx: EntityManager,
  action: string,
  body: unknown,
  actor: Actor,
  idempotencyKey: string,
  requestApproval: (input: CoreApprovalInput) => Promise<CoreApproval>,
): Promise<Row> {
  const { name, permission, module, approvePermission } = policy(tx, action)
  permit(actor, permission)
  const input = schemas[name].parse(body)
  const payload: Row = { ...input }
  delete payload.reason
  let resourceId: string = 'global'
  if ('role' in input)
    await requireRow(tx, 'SELECT role FROM admin_roles WHERE role=$1', [input.role], '角色不存在')
  if ('email' in input) {
    if ((await tx.query('SELECT FROM admin_users WHERE email=$1', [input.email])).length)
      throw new CoreError(409, '企业邮箱已占用')
    payload.maskedEmail = input.email.slice(0, 1) + '***@***'
    delete payload.email
    resourceId = idempotencyKey
  } else if ('enabled' in input) {
    if (input.role === 'role_super_admin') throw new CoreError(403, '超级管理员权限不可在矩阵中修改')
    resourceId = input.role + ':' + input.permission
    const table = input.enabled ? 'admin_revoked_permissions' : 'admin_role_permissions'
    await requireRow(
      tx,
      `SELECT role FROM ${table} WHERE role=$1 AND permission=$2`,
      [input.role, input.permission],
      '无有效变更或超出角色权限上限',
    )
  } else if ('id' in input) {
    resourceId = input.id
    if (name === 'backup.restore') {
      const backup = await requireRow(
        tx,
        'SELECT digest FROM admin_backup_snapshots WHERE id=$1 AND verified_at IS NOT NULL',
        [input.id],
        '快照不存在或未验证',
      )
      payload.digest = backup.digest
    } else {
      if (input.id === actor.id) throw new CoreError(403, '不能变更自己的身份')
      const account = await requireRow(
        tx,
        `SELECT u.revision,u.status,r.role FROM admin_users u JOIN admin_user_roles r ON u.id=r.admin_id
        WHERE u.id=$1 AND u.status<>'pending_enrollment'`,
        [input.id],
        '管理员不存在或尚未激活',
      )
      if (
        ('role' in input && input.role === account.role) ||
        ('status' in input && input.status === account.status)
      )
        throw new CoreError(409, '未发生变更')
      payload.previous = account
    }
  }
  const [version] = await tx.query(
    `SELECT count(*)::int AS n FROM admin_system_changes c
    JOIN admin_approval_requests a ON c.approval_id=a.id WHERE module=$1 AND resource_id=$2`,
    [module, resourceId],
  )
  payload.version = version.n
  const item = await requestApproval({
    module,
    action,
    resourceId,
    reason: input.reason,
    permission,
    approvePermission,
    payload,
    idempotencyKey,
  })
  if ('email' in input) {
    await tx.query('INSERT INTO admin_enrollment_requests VALUES($1,$2) ON CONFLICT DO NOTHING', [
      item.id,
      input.email,
    ])
    await requireRow(
      tx,
      'SELECT approval_id FROM admin_enrollment_requests WHERE approval_id=$1 AND email=$2',
      [item.id, input.email],
      '重复请求的邮箱不一致',
    )
  }
  return item
}

export async function executeSystem(tx: EntityManager, approval: CoreApproval, actor: Actor): Promise<Row> {
  const { id: approvalId, resource_id: key, action, requester_id } = approval
  const { permission, module, approvePermission } = policy(tx, action)
  permit(actor, approvePermission)
  if (approval.status !== 'approved' || requester_id === actor.id || actor.id === key)
    throw new CoreError(403, '审批无效')
  const { payload: p } = await requireRow(
    tx,
    `SELECT a.payload FROM admin_approval_requests a JOIN admin_approval_decisions d
    ON a.id=d.approval_id WHERE a.id=$1 AND a.requester_id=$2 AND a.resource_id=$3 AND a.action=$4 AND a.module=$5
    AND a.permission=$6 AND a.approve_permission=$7 AND a.status='approved' AND d.decision='approved'
    AND d.reviewer_id=$8 FOR UPDATE OF a`,
    [approvalId, requester_id, key, action, module, permission, approvePermission, actor.id],
    '无有效审批',
  )
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [module + ':' + key])
  await requireRow(
    tx,
    `SELECT count(*) FROM admin_system_changes c JOIN admin_approval_requests a ON c.approval_id=a.id
    WHERE module=$1 AND resource_id=$2 HAVING count(*)=$3`,
    [module, key, p.version],
    '对象已变更，请重新发起申请',
  )
  await tx.query('INSERT INTO admin_system_changes(approval_id) VALUES($1)', [approvalId])
  switch (action) {
    case 'admin.create': {
      const account = await requireRow(
        tx,
        `INSERT INTO admin_users(email,name,status)
        SELECT email,$2,'pending_enrollment' FROM admin_enrollment_requests WHERE approval_id=$1 RETURNING id,status`,
        [approvalId, p.name],
        '缺少激活资料',
      )
      await tx.query('INSERT INTO admin_user_roles VALUES($1,$2)', [account.id, p.role])
      return account
    }
    case 'admin.role':
    case 'admin.status': {
      const account = await requireRow(
        tx,
        `WITH updated AS (
        UPDATE admin_users SET status=coalesce($3,status),revision=revision+1
        WHERE id=$1 AND revision=$2 AND status=$4 RETURNING id,status
      ) SELECT * FROM updated`,
        [key, p.previous.revision, p.status, p.previous.status],
        '管理员状态已变更',
      )
      if (action === 'admin.role') {
        if (p.role !== 'role_super_admin') {
          await requireRow(tx, 'SELECT admin_id FROM admin_mfa_credentials WHERE admin_id=$1', [key], '此管理员须先登记动态口令才能切换角色')
        }
        await tx.query('DELETE FROM admin_user_roles WHERE admin_id=$1', [key])
        await tx.query('INSERT INTO admin_user_roles VALUES ($1,$2)', [key, p.role])
      }
      await tx.query('UPDATE admin_sessions SET revoked_at=now() WHERE admin_id=$1 AND revoked_at IS NULL', [
        key,
      ])
      return { ...account, role: p.role ?? p.previous.role }
    }
    case 'role.permission': {
      const [source, target] = p.enabled
        ? ['admin_revoked_permissions', 'admin_role_permissions']
        : ['admin_role_permissions', 'admin_revoked_permissions']
      await requireRow(
        tx,
        `WITH moved AS (
        DELETE FROM ${source} WHERE role=$1 AND permission=$2 AND role<>'role_super_admin' RETURNING role,permission
      ) INSERT INTO ${target} SELECT role,permission${p.enabled ? '' : ',$3'} FROM moved RETURNING role`,
        p.enabled ? [p.role, p.permission] : [p.role, p.permission, approvalId],
        '权限已变更',
      )
      await tx.query(
        `UPDATE admin_sessions SET revoked_at=now() WHERE revoked_at IS NULL
        AND admin_id IN (SELECT admin_id FROM admin_user_roles WHERE role=$1)`,
        [p.role],
      )
      return { role: p.role, permission: p.permission, enabled: p.enabled }
    }
    case 'system.settings':
      return requireRow(
        tx,
        `INSERT INTO admin_system_settings(approval_id,period_day,base_currency)
        VALUES($1,$2,$3) RETURNING period_day,base_currency`,
        [approvalId, p.periodDay, p.baseCurrency],
        '未保存系统配置',
      )
    case 'backup.restore':
      return requireRow(
        tx,
        `INSERT INTO admin_restore_requests(approval_id,snapshot_id)
        SELECT $1,id FROM admin_backup_snapshots WHERE id=$2 AND digest=$3 AND verified_at IS NOT NULL
        RETURNING snapshot_id,status`,
        [approvalId, key, p.digest],
        '快照已变更',
      )
    default:
      throw new CoreError(403, '未知系统操作')
  }
}
