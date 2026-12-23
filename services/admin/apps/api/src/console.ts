import { createHmac } from 'node:crypto'
import {
  Controller,
  Get,
  Post,
  Param,
  Req,
  Body,
  BadRequestException,
  Query,
  Headers,
  HttpCode,
  ForbiddenException,
  Inject,
  NotFoundException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { DataSource, type EntityManager } from 'typeorm'
import { z } from 'zod'
import { pages, allowed, matchAdminRoute, actionPages } from '@cundangqi/admin-permissions'
import {
  querySchema,
  pageListFilters,
  dedicatedListFilters,
  schemas,
  type Command,
} from '@cundangqi/contracts'
import {
  readManagement,
  readCore,
  readV3,
  readV3DashboardQueue,
  prepareV3Adjustment,
  decideV3Adjustment,
  prepareV3Monthly,
  decideV3Monthly,
  prepareV3DifferenceResolution,
  decideV3DifferenceResolution,
  type V3FinanceWriter,
  isV3SessionAction,
  revokeV3Sessions,
  type V3SessionWriter,
  checkUserExportSource,
  checkRolloutAudience,
  isRolloutAction,
  type ReleaseAudience,
  v3UserExportSource,
  type UserExportSource,
  readSystem,
  coreActions,
  systemActions,
  managementActions,
  writeManagement,
  writeCore,
  writeSystem,
  executeManagement,
  canResolveSecurityEvent,
  executeCore,
  executeSystem,
} from '@cundangqi/domain'
import {
  Authenticated,
  type AdminRequest,
  invalidateRolePermissionsCache,
  requireAccess,
  scopedActor,
  audit,
  requestApproval,
  decideApproval,
} from './security'

const commands: Record<string, string> = { ...coreActions, ...systemActions, ...managementActions }
const v3DisabledActions = new Set(['notify', 'cli.revoke', 'legal'])
const audienceScopedActions = new Set(['ticket', 'claim', 'reply', 'disconnect'])
const userExportActions = new Set(['export', 'download', 'revoke-download'])
const usesLegacySubject = (name: string) =>
  (Object.hasOwn(coreActions, name) && !userExportActions.has(name)) || v3DisabledActions.has(name)
const v3DisabledPages = new Set<string>()
export const V3_READER = Symbol('V3 business reader')
export const V3_SESSION_WRITER = Symbol('V3 session writer')
export const V3_FINANCE_WRITER = Symbol('V3 finance writer')
function v3FinanceAction(writer: V3FinanceWriter | null, name: string) {
  return (
    !!writer &&
    (name === 'adjust' ||
      (name === 'finance.snapshot' && writer.monthly) ||
      (name === 'finance.difference.resolve' && writer.differenceResolution))
  )
}
const isFinanceApproval = (name: string) =>
  name === 'adjust' || name === 'finance.snapshot' || name === 'finance.difference.resolve'
function consoleActor(req: AdminRequest, v3: boolean, finance: V3FinanceWriter | null) {
  const actor = scopedActor(req.admin)
  const approvalActions = Object.keys(commands).filter(
    (name) =>
      (!v3 || !usesLegacySubject(name) || v3FinanceAction(finance, name)) &&
      (!Object.hasOwn(managementActions, name) || actor.canAccess(name)),
  )
  return { ...actor, approvalActions }
}
const api = 'api/v1/admin'
const isCore = (id: string) => /^ADMIN-(DASH|BIZ|FIN|USER)-/.test(id)
const paths = pages.filter((p) => p.permission).map((p) => p.path.replace(/\[(\w+)\]/g, ':$1'))
const pageCheck = (req: AdminRequest, id: string) => {
  const page = pages.find((p) => p.id === id)
  if (!page?.permission || !allowed(page, req.admin)) throw new ForbiddenException('无权访问此页面')
  requireAccess(req.admin, page.permission, page.stepUp)
}
@Authenticated()
@Controller(api)
export class ConsoleController {
  private readonly exportSource: UserExportSource | null
  private readonly releaseAudience?: ReleaseAudience

  constructor(
    @Inject(DataSource) private db: DataSource,
    @Inject(V3_READER) private v3: DataSource | null,
    @Inject(V3_SESSION_WRITER) private sessionWriter: V3SessionWriter | null,
    @Inject(V3_FINANCE_WRITER) private financeWriter: V3FinanceWriter | null,
  ) {
    this.exportSource = this.v3 ? v3UserExportSource(this.v3) : null
    if (this.exportSource) {
      const source = this.exportSource
      this.releaseAudience = {
        key: 'v3:' + source.key,
        activeUsers: async (ids) => {
          const [count] = await source.db.query(
            "SELECT count(*)::int AS active FROM public.users WHERE id=ANY($1::uuid[]) AND status='active'",
            [ids],
          )
          return count.active === ids.length
        },
        lookupUser: async (id) => {
          const [row] = await source.db.query(
            "SELECT id, root_code FROM public.users WHERE id=$1::uuid AND status<>'deleted'",
            [id],
          )
          return row ? { id: row.id, rootCode: row.root_code } : null
        },
      }
    }
  }
  @Get(paths)
  async list(@Req() req: AdminRequest, @Query() raw: unknown) {
    const path = req.path.slice(api.length + 1)
    const page = matchAdminRoute(path)
    if (!page?.permission) throw new NotFoundException('无此页面')
    pageCheck(req, page.id)
    const query = {
      ...querySchema.parse(raw),
      id: page.path.includes('[') ? path.split('/').pop() : undefined,
    }
    const activeFilters = Object.keys(query).filter((key) => dedicatedListFilters.includes(key))
    if (activeFilters.some((key) => !pageListFilters[page.id]?.includes(key)))
      throw new BadRequestException('当前页面不支持该筛选条件')
    const actor = {
      ...consoleActor(req, !!this.v3, this.financeWriter),
      releaseAudience: this.releaseAudience,
    }
    if (page.id === 'ADMIN-DASH-002' && this.v3 && this.exportSource)
      return readV3DashboardQueue(this.db, this.v3, query, actor, {
        exportSource: this.exportSource.key,
        financeSource: this.financeWriter?.sourceId ?? null,
        releaseAudience: this.releaseAudience?.key ?? 'legacy',
      })
    if (
      page.id === 'ADMIN-DASH-002' ||
      page.id === 'ADMIN-USER-010' ||
      (page.id === 'ADMIN-FIN-006' && this.financeWriter)
    )
      return readCore(
        this.db.manager,
        page.id,
        query,
        actor,
        this.exportSource?.key ?? null,
        this.financeWriter?.sourceId ?? null,
        this.releaseAudience?.key,
      )
    if (
      page.id === 'ADMIN-DATA-001' ||
      (this.v3 &&
        (/^ADMIN-DATA-00[2-6]$/.test(page.id) ||
          page.id === 'ADMIN-OPS-003' ||
          page.id === 'ADMIN-OPS-005'))
    )
      return (this.v3 ?? this.db).transaction('REPEATABLE READ', async (tx) => {
        await tx.query('SET TRANSACTION READ ONLY')
        return readManagement(tx, page.id, query, actor, this.v3 ? 'v3' : 'legacy')
      })
    if (this.v3 && (page.id.startsWith('ADMIN-DATA-') || v3DisabledPages.has(page.id)))
      throw new ServiceUnavailableException('当前页面尚未接入 V3 业务数据')
    if (this.v3 && isCore(page.id) && !['ADMIN-DASH-003', 'ADMIN-DASH-004'].includes(page.id))
      return this.v3.transaction('REPEATABLE READ', async (tx) => {
        await tx.query('SET TRANSACTION READ ONLY')
        const result = await readV3(tx, page.id, query, actor)
        if (page.id === 'ADMIN-DASH-001' && result.metrics && this.releaseAudience) {
          const [tickets] = await this.db.query(
            "SELECT count(*)::int AS open_tickets FROM support_tickets WHERE status='open' AND audience=$1",
            [this.releaseAudience.key],
          )
          delete result.metrics['待处理工单:说明']
          result.metrics['待处理工单'] = Number(tickets?.open_tickets ?? 0)
        }
        return {
          ...result,
          ...(this.sessionWriter ? { nativeSessionRevocation: true } : {}),
          ...(this.financeWriter && page.id === 'ADMIN-FIN-004' ? { nativeFinanceAdjustments: true } : {}),
          ...(this.financeWriter?.monthly && page.id === 'ADMIN-FIN-004'
            ? { nativeFinanceSnapshots: true }
            : {}),
        }
      })
    const read = isCore(page.id) ? readCore : page.id.includes('-SYS-') ? readSystem : readManagement
    const result =
      read === readManagement
        ? await readManagement(this.db.manager, page.id, query, actor, this.v3 ? 'v3' : 'legacy')
        : await read(this.db.manager, page.id, query, actor)
    if (page.id === 'ADMIN-DASH-003' && this.v3) {
      let v3State = '查询正常'
      try {
        const [probe] = await this.v3.query('SELECT pg_is_in_recovery() AS recovery')
        if (probe?.recovery) v3State = '只读恢复中'
      } catch {
        v3State = 'V3 连接异常'
      }
      result.rows = result.rows.map((row) =>
        row.id === 'postgres'
          ? {
              ...row,
              服务: 'PostgreSQL（Admin + V3 业务库）',
              状态: v3State === '查询正常' ? row.状态 : v3State,
            }
          : row,
      )
    }
    if (page.id === 'ADMIN-SYS-007' && this.v3) {
      let v3State = '查询正常'
      let v3Sessions: number | null = null
      let checkedAt: string | null = new Date().toISOString()
      try {
        const [probe] = await this.v3.query(
          `SELECT pg_is_in_recovery() AS recovery, now() AS checked_at,
            (SELECT count(*)::int FROM public.user_sessions WHERE revoked_at IS NULL AND expires_at>now()) AS v3_sessions`,
        )
        if (probe?.recovery) v3State = '只读恢复中'
        v3Sessions = Number(probe?.v3_sessions ?? 0)
        checkedAt = probe?.checked_at ?? checkedAt
      } catch {
        v3State = '连接异常'
      }
      result.rows = [
        ...result.rows,
        { id: 'v3-postgres', 服务: 'V3 用户业务库', 状态: v3State, 采集时间: checkedAt },
      ]
      result.total += 1
      if (result.metrics && v3Sessions !== null) {
        result.metrics = { ...result.metrics, 'V3 有效用户会话': v3Sessions }
      }
    }
    return result
  }
  @Get('approvals')
  async pending(@Req() req: AdminRequest) {
    requireAccess(req.admin, 'dashboard:view')
    const { approvalActions } = consoleActor(req, !!this.v3, this.financeWriter)
    return this.db.query(
      `SELECT id,action,module,resource_id,requester_id,approve_permission,created_at,status,
    regexp_replace(reason,'[[:alnum:]._%+-]+@[[:alnum:].-]+|[0-9]{7,}','***','g') reason,
    CASE WHEN action='export' THEN jsonb_strip_nulls(jsonb_build_object('选中用户数',jsonb_array_length(payload->'ids'),
      '业务源',CASE WHEN payload->>'exportSource' IS NULL THEN '现有 Admin 数据库' ELSE 'V3 用户业务库' END,
      '用户编号（脱敏）',payload->'exportPreview'))
    ELSE (payload-'email'-'name'-'secretRef'-'ticket'-'reason'-'previous'-'ids'-'whitelist'-'financeSource') END AS changes
    FROM admin_approval_requests WHERE status='pending' AND action=ANY($3::text[]) AND (requester_id=$1 OR approve_permission=ANY($2::text[]))
      AND (action<>'export' OR payload->>'exportSource' IS NOT DISTINCT FROM $4::text)
      AND (action NOT IN ('adjust','finance.snapshot','finance.difference.resolve') OR payload->>'financeSource' IS NOT DISTINCT FROM $5::text)
      AND (action NOT IN ('flag','flag.rollback','flag.rollout') OR coalesce(payload#>>'{_review,audience}','legacy')=$6)
    ORDER BY created_at DESC`,
      [
        req.admin.id,
        req.admin.permissions,
        approvalActions,
        this.exportSource?.key ?? null,
        this.financeWriter?.sourceId ?? null,
        this.releaseAudience?.key ?? 'legacy',
      ],
    )
  }
  @Get('capabilities')
  async capabilities(@Req() req: AdminRequest) {
    const actor = scopedActor(req.admin)
    return Object.entries(commands)
      .filter(
        ([name, permission]) =>
          (!this.v3 ||
            !usesLegacySubject(name) ||
            (this.sessionWriter && isV3SessionAction(name)) ||
            v3FinanceAction(this.financeWriter, name)) &&
          (name !== 'finance.difference.resolve' || (this.v3 && !!this.financeWriter?.differenceResolution)) &&
          (name !== 'resolve' || canResolveSecurityEvent(actor.roles)) &&
          (!Object.hasOwn(managementActions, name) || actor.canAccess(name)) &&
          actor.permissions.some((v) => v === permission),
      )
      .map(([name]) => name)
  }
  @Post('actions/:action')
  @HttpCode(200)
  async mutate(
    @Req() req: AdminRequest,
    @Param('action') name: string,
    @Body() input: unknown,
    @Headers('idempotency-key') header: string,
  ) {
    if (!Object.hasOwn(schemas, name)) throw new ForbiddenException('未知操作')
    const action = name as Command
    const permission = action === 'decide' ? 'dashboard:view' : commands[name]
    if (!permission) throw new ForbiddenException('权限未声明')
    requireAccess(req.admin, permission, true)
    if (actionPages[name]) pageCheck(req, 'ADMIN-' + actionPages[name])
    const sessionWriter = this.sessionWriter && isV3SessionAction(action) ? this.sessionWriter : null
    if (this.v3 && action === 'delete') throw new ConflictException('Admin 中的 V3 注销记录当前仅供查看')
    if (this.v3 && action === 'merge') throw new ConflictException('Admin 中的 V3 合并申请当前仅供查看')
    if (this.v3 && usesLegacySubject(name) && !sessionWriter && !v3FinanceAction(this.financeWriter, action))
      throw new ConflictException('V3 业务源处于只读联调')
    const body = schemas[action].parse(input)
    const key = z.uuid().parse(header)
    const scope = sessionWriter
      ? [sessionWriter.sourceId]
      : this.exportSource && (userExportActions.has(action) || action === 'decide')
        ? [this.exportSource.key]
        : []
    if (this.financeWriter && (isFinanceApproval(action) || action === 'decide'))
      scope.push(this.financeWriter.sourceId)
    if (this.releaseAudience && (isRolloutAction(action) || audienceScopedActions.has(action)))
      scope.push(this.releaseAudience.key)
    const digest = createHmac('sha256', process.env.ADMIN_MFA_KEY!)
      .update(JSON.stringify([name, body, ...scope]))
      .digest('hex')
    let rolePermissionsChanged = false
    const response = await this.db.transaction(async (tx) => {
      const [claimed] = await tx.query(
        'INSERT INTO admin_commands(actor_id,key,digest) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING key',
        [req.admin.id, key, digest],
      )
      if (!claimed) {
        const [prior] = await tx.query(
          'SELECT result FROM admin_commands WHERE actor_id=$1 AND key=$2 AND digest=$3',
          [req.admin.id, key, digest],
        )
        if (!prior?.result) throw new ConflictException('此请求已使用')
        await audit(tx, req, { module: permission.split(':')[0], action: name + '.replay' })
        return prior.result
      }
      const sensitive = action === 'reveal' || action === 'download' || action === 'finance.download'
      const result =
        sessionWriter && isV3SessionAction(action)
          ? await revokeV3Sessions(tx, sessionWriter, action, body, scopedActor(req.admin), {
              key,
              digest,
              requestId: req.requestId,
            })
          : await this.apply(tx, req, action, body, key, () => {
              rolePermissionsChanged = true
            })
      const pending = result?.status === 'pending' && 'requester_id' in result
      const safe = pending ? { id: result.id, status: result.status } : result
      if (!sensitive)
        await tx.query('UPDATE admin_commands SET result=$3 WHERE actor_id=$1 AND key=$2', [
          req.admin.id,
          key,
          safe,
        ])
      if (action !== 'decide' && !pending) {
        await audit(tx, req, {
          module: permission.split(':')[0],
          action: name,
          resourceId: action !== 'revoke-all' && 'id' in body ? body.id : result?.id,
          reason: body.reason,
          after: sensitive ? { used: true } : safe,
          v3RequestId:
            sessionWriter && typeof result?.v3_request_id === 'string' ? result.v3_request_id : undefined,
        })
      }
      return safe
    })
    if (rolePermissionsChanged) invalidateRolePermissionsCache(this.db)
    return response
  }
  private async apply(
    tx: EntityManager,
    req: AdminRequest,
    action: Command,
    body: unknown,
    key: string,
    onRolePermissionsChanged?: () => void,
  ) {
    if (action === 'decide') {
      const x = schemas.decide.parse(body)
      const item = await decideApproval(tx, req, x.id, x.decision, x.reason)
      checkRolloutAudience(item.action, item.payload, this.releaseAudience)
      if (isFinanceApproval(item.action) && (item.payload.financeSource != null || this.v3)) {
        if (
          !this.financeWriter ||
          !v3FinanceAction(this.financeWriter, item.action) ||
          item.payload.financeSource !== this.financeWriter.sourceId
        )
          throw new ConflictException('财务申请所属数据源未启用')
        const decide =
          item.action === 'finance.snapshot'
            ? decideV3Monthly
            : item.action === 'finance.difference.resolve'
              ? decideV3DifferenceResolution
              : decideV3Adjustment
        const changed = await decide(tx, this.financeWriter, scopedActor(req.admin), item, req.requestId)
        await audit(tx, req, {
          module: item.module,
          action: item.action + (item.status === 'approved' ? '.executed' : '.rejection_synced'),
          resourceId: item.resource_id,
          approvalId: item.id,
          reason: x.reason,
          after: changed,
          v3RequestId: changed.v3_request_id,
        })
        return { id: item.id, status: item.status }
      }
      if (this.v3 && usesLegacySubject(item.action)) throw new ConflictException('V3 业务源处于只读联调')
      if (item.action === 'export') checkUserExportSource(item.payload, this.exportSource)
      if (item.status === 'approved') {
        const actor = { ...scopedActor(req.admin), releaseAudience: this.releaseAudience }
        const changed = Object.hasOwn(coreActions, item.action)
          ? await executeCore(tx, item, actor, this.exportSource)
          : Object.hasOwn(systemActions, item.action)
            ? await executeSystem(tx, item, actor)
            : await executeManagement(tx, item, actor)
        if (item.action === 'role.permission') onRolePermissionsChanged?.()
        await audit(tx, req, {
          module: item.module,
          action: item.action + '.executed',
          resourceId: item.resource_id,
          approvalId: item.id,
          reason: x.reason,
          after: changed,
        })
      }
      return { id: item.id, status: item.status }
    }
    const actor = { ...scopedActor(req.admin), releaseAudience: this.releaseAudience }
    const request = (input: Parameters<typeof requestApproval>[2]) => requestApproval(tx, req, input)
    if (action === 'finance.difference.resolve' && this.financeWriter?.differenceResolution) {
      const prepared = await prepareV3DifferenceResolution(this.financeWriter, actor, body)
      return request({
        ...prepared,
        action,
        module: 'finance',
        permission: 'finance:edit',
        approvePermission: 'finance:approve',
        idempotencyKey: key,
      })
    }
    if (action === 'finance.snapshot' && this.financeWriter?.monthly) {
      const prepared = await prepareV3Monthly(this.financeWriter, actor, body)
      return request({
        ...prepared,
        action,
        module: 'finance',
        permission: 'finance:approve',
        approvePermission: 'finance:approve',
        idempotencyKey: key,
      })
    }
    if (action === 'adjust' && this.financeWriter) {
      const prepared = await prepareV3Adjustment(this.financeWriter, actor, body)
      return request({
        action,
        resourceId: prepared.id,
        reason: prepared.reason,
        payload: prepared.payload,
        module: 'finance',
        permission: 'finance:edit',
        approvePermission: 'finance:approve',
        idempotencyKey: key,
      })
    }
    if (Object.hasOwn(coreActions, action))
      return writeCore(tx, action, body, actor, key, request, this.exportSource)
    const write = Object.hasOwn(systemActions, action) ? writeSystem : writeManagement
    return write(tx, action, body, actor, key, request)
  }
}
