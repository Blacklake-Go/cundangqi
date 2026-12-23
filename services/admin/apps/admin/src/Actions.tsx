'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError, forms, send } from '@cundangqi/api-client/admin'
import type { Command, Payload } from '@cundangqi/contracts'
import { roles } from '@cundangqi/admin-permissions'
import { formatEnumValue, formatPermission, formatStatusInfo, Icon } from './design'
import { verificationPath } from './verification'

export type Row = Record<string, unknown>
export type Choice = {
  name: Command
  record?: Row
  nativeSessionRevocation?: boolean
  nativeFinanceAdjustments?: boolean
}
export const labels: Record<Command, string> = {
  'finance.snapshot': '生成月度对账快照',
  'finance.export': '申请导出流水',
  'finance.download': '下载所选流水',
  'finance.revoke': '撤销流水下载',
  'finance.difference.resolve': '申请核验销项',
  disable: '申请禁用',
  restore: '申请恢复',
  delete: '申请注销复核',
  merge: '申请身份合并',
  unlink: '申请解绑',
  revoke: '撤销会话',
  'revoke-all': '全端下线',
  export: '导出所选用户',
  adjust: '申请差额调整',
  resolve: '处理安全事件',
  download: '下载脱敏数据',
  reveal: '查看授权资料',
  sensitive: '申请临时查看',
  'revoke-download': '撤销下载',
  'assign-request': '领取请求',
  version: '登记版本',
  release: '登记人工发布',
  rollback: '申请回滚登记',
  minimum: '修改最低版本',
  flag: '配置功能开关',
  'flag.rollout': '调整灰度比例',
  'flag.rollback': '回滚灰度规则',
  maintenance: '设置维护模式',
  announcement: '新建公告',
  edit: '编辑公告',
  publish: '发布公告',
  withdraw: '撤回公告',
  notify: '创建通知任务',
  template: '登记订阅模板',
  legal: '提交协议版本',
  ticket: '新建工单',
  claim: '认领工单',
  reply: '回复工单',
  platform: '新增平台',
  mcp: '注册服务',
  'mcp.disable': '停用服务',
  tool: '注册工具',
  sandbox: '沙箱参数校验',
  'tool.publish': '发布工具定义',
  'tool.offline': '下线工具',
  skill: '发布技能版本',
  cli: '登记 CLI',
  'cli.revoke': '吊销设备授权',
  oauth: '注册 OAuth 客户端',
  scopes: '变更授权范围',
  disconnect: '断开连接',
  'agent.config': '调整接入配置',
  'admin.create': '新增管理员',
  'admin.role': '修改角色',
  'admin.status': '修改账号状态',
  'role.permission': '变更权限',
  'system.settings': '修改系统设置',
  'backup.restore': '申请恢复',
  decide: '审批申请',
}
export const createActions: Record<string, Command[]> = {
  'APP-002': ['minimum'],
  'APP-003': ['version'],
  'APP-005': ['flag'],
  'APP-006': ['maintenance'],
  'OPS-003': ['notify'],
  'OPS-004': ['template'],
  'OPS-005': ['legal'],
  'OPS-006': ['ticket'],
  'AG-002': ['platform'],
  'AG-003': ['mcp'],
  'AG-004': ['tool'],
  'AG-005': ['skill'],
  'AG-006': ['cli', 'cli.revoke'],
  'AG-007': ['oauth'],
  'AG-011': ['agent.config'],
  'SYS-004': ['role.permission'],
  'SYS-009': ['system.settings'],
}
export const rowActions: Record<string, Command[]> = {
  'USER-001': ['disable', 'restore', 'revoke-all', 'sensitive', 'reveal'],
  'USER-003': ['unlink'],
  'USER-004': ['revoke'],
  'USER-005': ['resolve'],
  'USER-006': ['assign-request'],
  'USER-007': ['delete'],
  'USER-008': ['merge'],
  'USER-010': ['download', 'revoke-download'],
  'FIN-002': ['finance.download', 'finance.revoke'],
  'FIN-004': ['adjust'],
  'FIN-005': ['finance.difference.resolve'],
  'APP-003': ['release'],
  'APP-004': ['rollback'],
  'APP-005': ['flag.rollout', 'flag.rollback'],
  'OPS-001': ['edit', 'publish', 'withdraw'],
  'OPS-006': ['claim', 'reply'],
  'AG-003': ['mcp.disable'],
  'AG-004': ['sandbox', 'tool.publish', 'tool.offline'],
  'AG-007': ['scopes'],
  'AG-008': ['disconnect'],
  'SYS-001': ['admin.role', 'admin.status'],
  'SYS-008': ['backup.restore'],
}
const fields: Record<string, string> = {
  v3Reason: 'V3 调整类型',
  payerId: '发款方 UUID',
  month: '账期月份（YYYY-MM）',
  reason: '操作原因',
  id: '对象编号',
  ticket: '关联工单号',
  ids: '选中记录',
  amount: '调整金额',
  direction: '调整方向',
  decision: '审批结果',
  app: '目标应用',
  version: '版本号（x.y.z）',
  notes: '版本说明',
  key: '功能键',
  name: '名称',
  env: '目标环境',
  percentage: '灰度比例（%）',
  ruleVersion: '规则版本',
  whitelist: '白名单用户 UUID，逗号分隔',
  notice: '维护公告',
  active: '进入维护',
  expectedRecoveryAt: '预计恢复时间（本地时区）',
  allowExistingSessions: '允许已有会话继续访问',
  expectedWindow: '当前维护版本',
  title: '标题',
  body: '正文',
  startsAt: '生效时间',
  userId: '用户 UUID',
  templateId: '模板 ID',
  channel: '消息渠道',
  quota: '可用配额',
  close: '同时关闭工单',
  endpoint: 'HTTPS 端点',
  transport: '传输协议',
  platformId: '平台 ID',
  serverId: 'MCP 服务 ID',
  scope: 'Scope（模块:read 或 模块:write）',
  policy: '确认策略',
  fields: '必填参数名，逗号分隔',
  confirmed: '已确认沙箱调用',
  input: '测试参数（JSON 对象）',
  tools: '工具 ID，依次用逗号分隔',
  ttl: '令牌有效秒数',
  uri: 'HTTPS 回调地址',
  secretRef: '密钥引用（sec_ref://vault/…）',
  scopes: '授权范围，逗号分隔',
  qps: '每秒请求上限',
  enabled: '启用',
  readonly: '只读',
  email: '企业邮箱',
  role: '角色',
  permission: '权限键',
  periodDay: '月结日（1–28）',
  baseCurrency: '基准币种',
  requester_id: '申请人 ID',
  module: '所属模块',
  action: '操作类型',
  resource_id: '关联对象 ID',
  approve_permission: '复核权限',
  status: '状态',
  outcome: '结果',
  actor_role: '操作角色',
  created_at: '创建时间',
  updated_at: '更新时间',
  changes: '变更内容',
  payload: '申请载荷',
  before_diff: '变更前',
  after_diff: '变更后',
  request_id: '请求编号',
}
const optionText: Record<string, string> = {
  tax: '税费扣减',
  commission: '佣金扣减',
  overtime: '加班补差',
  approved: '批准',
  rejected: '驳回',
  deduction: '扣减待收',
  addition: '增加待收',
  disabled: '禁用',
  active: '启用',
  read: '只读',
  confirm: '二次确认',
  deny: '禁止',
  role_super_admin: '超级管理员',
  role_product_admin: '产品管理员',
  role_operations: '运营专员',
  role_support: '客服支持',
  role_finance_auditor: '财务审计员',
  role_devops: '研发运维',
  role_privacy_auditor: '隐私合规审计员',
  role_readonly_auditor: '只读审计员',
}
type Field = {
  type: string
  format?: string
  enum?: readonly string[]
  const?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
}
export function Dialog({
  title,
  children,
  close,
  drawer = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  drawer?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={'cdq-dialog ' + (drawer ? 'drawer' : '')}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <header className="flex justify-between items-center mb-5">
        <h2 className="text-headline-md">{title}</h2>
        <button aria-label="关闭" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      {children}
    </dialog>
  )
}
const ticketAttachmentFileRe = /^[a-f0-9]{24,64}\.(?:png|webp|jpg|jpeg)$/

export function ticketAttachmentUrls(value: unknown): Array<{ filename: string; url: string }> {
  if (!Array.isArray(value)) return []
  return value
    .filter(
      (item): item is { filename: string } =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as { filename?: unknown }).filename === 'string' &&
        ticketAttachmentFileRe.test((item as { filename: string }).filename),
    )
    .map((item) => ({
      filename: item.filename,
      url: `/api/v1/admin/support-tickets/attachments/${item.filename}`,
    }))
}

export function display(v: unknown) {
  if (v == null || v === '') return '—'
  if (typeof v === 'object') return JSON.stringify(v, null, 2)
  if (typeof v === 'boolean') return v ? '是' : '否'
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v)))
    return new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  return String(v)
}
export function Details({ row, scope }: { row: Row; scope?: string }) {
  const hasAvatarField = Object.hasOwn(row, '头像')
  const avatarSrc =
    typeof row.头像 === 'string' &&
    (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(row.头像) ||
      /^https:\/\/\S+$/.test(row.头像))
      ? row.头像
      : null
  const fallback =
    Array.from(String(row.姓名 ?? row['艺名/昵称'] ?? row.昵称 ?? row.艺名 ?? row['Root ID'] ?? '用').trim())[0] ?? '用'
  return (
    <dl className="text-body-sm">
      {hasAvatarField && (
        <div className="grid grid-cols-[7rem_1fr] py-3 border-b border-border gap-3 items-center">
          <dt className="text-on-surface-variant">头像</dt>
          <dd className="flex items-center gap-3">
            {avatarSrc ? (
              <img
                src={avatarSrc}
                alt={display(row.姓名 ?? row['艺名/昵称'] ?? row['Root ID'])}
                referrerPolicy="no-referrer"
                className="h-10 w-10 rounded-full object-cover border border-border bg-surface-container-low"
              />
            ) : (
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-primary-light text-primary font-semibold">
                {fallback}
              </span>
            )}
            <span className="text-on-surface-variant text-label-md">{display(row.头像来源)}</span>
          </dd>
        </div>
      )}
      {Object.entries(row).filter(([key]) => key !== '头像').map(([key, v]) => (
        <div key={key} className="grid grid-cols-[7rem_1fr] py-3 border-b border-border gap-3">
          <dt className="text-on-surface-variant">{fields[key] ?? key}</dt>
          <dd className="whitespace-pre-wrap break-all">
            {key === '截图附件' ? (
              (() => {
                const imgs = ticketAttachmentUrls(v)
                if (!imgs.length) return '—'
                return (
                  <div className="flex flex-wrap gap-2">
                    {imgs.map((img) => (
                      <a
                        key={img.filename}
                        href={img.url}
                        target="_blank"
                        rel="noreferrer"
                        className="block w-20 h-20 rounded border border-border overflow-hidden bg-surface-container-low hover:opacity-90"
                        title="查看原图"
                      >
                        <img src={img.url} alt="反馈截图" className="w-full h-full object-cover" />
                      </a>
                    ))}
                  </div>
                )
              })()
            ) : key === '状态' || key === 'status' || key === 'outcome' ? (
              (() => {
                const badge = formatStatusInfo(v, scope)
                return (
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-label-sm ${badge.className}`}>
                    {badge.label}
                  </span>
                )
              })()
            ) : (
              (formatEnumValue(key, v, scope, labels) ?? display(v))
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}
export function ActionForm({
  choice,
  close,
  done,
}: {
  choice: Choice
  close: () => void
  done: (message: string) => void
}) {
  const { name, record = {} } = choice
  const lockedMaintenance = name === 'maintenance' && typeof record.targetActive === 'boolean'
  const changes =
    name === 'decide' && record.changes && typeof record.changes === 'object'
      ? (record.changes as Row)
      : undefined
  const flagsReview =
    changes?._review && typeof changes._review === 'object' ? (changes._review as Row) : undefined
  const changeEnv = changes?.env ?? flagsReview?.env

  const [review, setReview] = useState<Row>()
  const [problem, setProblem] = useState('')
  const query = useQueryClient()
  const key = useRef('')
  const [keyed, setKeyed] = useState('')
  const def = forms[name]
  const entries = Object.entries(def.properties) as [string, Field][]
  const defaults: Row = {
    title: record.标题,
    body: record.公告内容,
    app: record.应用 ?? (name === 'minimum' ? record.id : undefined),
    env: record.环境,
    key: record.功能键,
    ruleVersion: record.规则版本,
    percentage: record.灰度比例,
    notice: record.公告,
    active: record.targetActive,
    allowExistingSessions: record.允许已有会话,
    expectedWindow: lockedMaintenance ? (record.窗口版本 ?? 'none') : undefined,
    scope: record.Scope,
    fields: '',
    ...record,
  }
  if (name === 'decide') defaults.reason = ''
  if (
    ['download', 'revoke-download', 'finance.download', 'finance.revoke'].includes(name) &&
    record.下载任务ID
  )
    defaults.id = record.下载任务ID
  for (const [field, value] of [
    ['startsAt', record.生效时间],
    ['expectedRecoveryAt', record.预计恢复时间],
  ] as const) {
    if (typeof value !== 'string') continue
    const d = new Date(value)
    if (!Number.isNaN(d.getTime()))
      defaults[field] = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  }
  const mutation = useMutation({
    gcTime: 0,
    mutationFn: (value: Row) => send(name, value as Payload<Command>, key.current),
    onSuccess: async ({ data }) => {
      await query.invalidateQueries()
      if (name === 'reveal') return
      if (
        (name === 'revoke' || name === 'revoke-all') &&
        data.native === true &&
        typeof data.revoked === 'number'
      ) {
        done(
          data.revoked > 0
            ? `已撤销 ${data.revoked} 个会话，访问和刷新令牌已失效`
            : '当前用户没有可撤销的会话',
        )
        return
      }
      if (name === 'revoke-all' && typeof data.revoked === 'number') {
        done(data.revoked > 0 ? `已撤销 ${data.revoked} 个会话的续期授权` : '当前用户没有可撤销的会话')
        return
      }
      if (name === 'download' || name === 'finance.download') {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(data.rows, null, 2)], { type: 'application/json' }),
        )
        const a = document.createElement('a')
        a.href = url
        a.download = '存档期-脱敏导出.json'
        a.click()
        setTimeout(() => URL.revokeObjectURL(url), 5000)
      }
      done(
        data.status === 'pending' && name !== 'platform'
          ? '申请已记录，等待另一位管理员审批'
          : name === 'platform'
            ? '平台已登记，待验证'
            : name === 'notify'
              ? '已进入队列，尚未送达'
              : name === 'sandbox'
                ? '参数校验通过，未调用外部服务'
                : labels[name] + '已记录',
      )
    },
  })
  const dismiss = () => {
    if (!mutation.isPending) close()
  }
  const error = mutation.error
  const passwordRequired = error instanceof ApiError && error.code === 'PASSWORD_REQUIRED'
  const step = passwordRequired || (error instanceof ApiError && error.code === 'MFA_REQUIRED')
  function prepare(form: FormData) {
    try {
      const item: Row = {}
      for (const [k, s] of entries) {
        if (lockedMaintenance && k === 'active') {
          item.active = record.targetActive
          continue
        }
        if (s.type === 'boolean') {
          item[k] = form.has(k)
          continue
        }
        const value = String(form.get(k) ?? '').trim()
        if (!value && !(def.required as string[]).includes(k)) continue
        item[k] =
          s.type === 'array'
            ? value.split(/[,，\s]+/).filter(Boolean)
            : s.type === 'object'
              ? JSON.parse(value)
              : s.type === 'integer'
                ? Number(value)
                : s.format === 'date-time'
                  ? new Date(value).toISOString()
                  : value
      }
      const body = JSON.stringify(item)
      if (body !== keyed) {
        key.current = crypto.randomUUID()
        setKeyed(body)
      }
      setProblem('')
      mutation.reset()
      setReview(item)
    } catch {
      setProblem('请检查 JSON 格式和时间。')
    }
  }
  const entriesOrdered = entries
    .filter(([k]) => k !== 'reason')
    .concat(entries.filter(([k]) => k === 'reason'))
  return (
    <Dialog title={labels[name]} close={dismiss}>
      {name === 'reveal' && mutation.data ? (
        <>
          <Details row={mutation.data.data} />
          <button className="button mt-4" onClick={dismiss}>
            关闭资料
          </button>
        </>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (review) {
              if (!mutation.isPending) mutation.mutate(review)
            } else prepare(new FormData(e.currentTarget))
          }}
        >
          {name === 'decide' && <Details row={record} />}
          <div hidden={!!review}>
            <div className="flex flex-col gap-4">
              {entriesOrdered.map(([k, s]) => {
                if (k === 'v3Reason' && !choice.nativeFinanceAdjustments) return null
                if (k === 'expectedWindow')
                  return lockedMaintenance ? (
                    <input key={k} type="hidden" name={k} value={String(defaults[k])} />
                  ) : null
                if (lockedMaintenance && ['app', 'env', 'active'].includes(k))
                  return (
                    <div key={k} className="field">
                      <span>{fields[k]}</span>
                      <input type="hidden" name={k} value={String(defaults[k])} />
                      <strong>
                        {k === 'active'
                          ? record.targetActive
                            ? '开启 / 调整维护'
                            : '结束维护'
                          : display(defaults[k])}
                      </strong>
                    </div>
                  )
                if (
                  lockedMaintenance &&
                  record.targetActive === false &&
                  ['expectedRecoveryAt', 'allowExistingSessions'].includes(k)
                )
                  return null
                const options = k === 'role' ? roles : s.enum
                const value = String(defaults[k] ?? s.const ?? '')
                const required =
                  (k === 'v3Reason' && choice.nativeFinanceAdjustments) ||
                  ((def.required as string[]).includes(k) &&
                    s.type !== 'boolean' &&
                    k !== 'whitelist' &&
                    k !== 'fields')
                const fixed = !!s.const || (['id', 'ids', 'ruleVersion'].includes(k) && !!value)
                const attrs = { name: k, required, defaultValue: value }
                return (
                  <label className="field" key={k}>
                    {fields[k] ?? k}
                    {required ? ' *' : ''}
                    {options ? (
                      <select {...attrs}>
                        <option value="">{required ? '请选择' : '全部'}</option>
                        {options.map((o) => (
                          <option key={o} value={o}>
                            {optionText[o] ?? o}
                          </option>
                        ))}
                      </select>
                    ) : s.type === 'boolean' ? (
                      <input name={k} type="checkbox" defaultChecked={defaults[k] === true} />
                    ) : ['body', 'notes', 'notice', 'reason', 'input'].includes(k) ? (
                      <textarea {...attrs} maxLength={s.maxLength} />
                    ) : (
                      <input
                        {...attrs}
                        readOnly={fixed}
                        min={s.minimum}
                        max={s.maximum}
                        maxLength={s.maxLength}
                        type={
                          s.type === 'integer'
                            ? 'number'
                            : s.format === 'date-time'
                              ? 'datetime-local'
                              : k === 'email'
                                ? 'email'
                                : 'text'
                        }
                      />
                    )}
                    {k === 'permission' && value && formatPermission(value) !== value && (
                      <span className="text-label-sm text-on-surface-variant font-normal">
                        中文说明：{formatPermission(value)}
                      </span>
                    )}
                  </label>
                )
              })}
            </div>
          </div>
          {review && (
            <>
              <div className="p-3 rounded bg-warning-container text-on-warning-container text-body-sm">
                请复核目标、原因和影响范围。
                {name === 'release' || name === 'rollback'
                  ? '仅记录人工发布状态，不会自动上架。'
                  : name === 'scopes'
                    ? '现有连接需要重新授权。'
                    : name === 'flag.rollout'
                      ? '现有白名单保持原状。比例经另一位管理员复核后生效。'
                      : name === 'revoke' || name === 'revoke-all'
                        ? choice.nativeSessionRevocation
                          ? '撤销后该范围内的访问和刷新令牌立即失效。'
                          : '撤销会话的续期授权。已签发的访问令牌按用户端网关规则失效。'
                        : '需要审批的变更将在独立复核后执行。'}
              </div>
              <Details
                row={{
                  环境:
                    review.env ??
                    record.环境 ??
                    changeEnv ??
                    (name === 'decide' ? '—' : (process.env.NEXT_PUBLIC_ADMIN_ENV || '—')),
                  对象:
                    record.功能键 && record.应用
                      ? record.应用 + ' · ' + record.功能键
                      : (review.id ?? review.app ?? review.name ?? record.resource_id ?? labels[name]),
                  影响范围:
                    review.ids ??
                    record.平台活跃连接 ??
                    record.变更需重新授权人数 ??
                    record.影响工具数 ??
                    review.app ??
                    labels[name],
                  ...review,
                }}
              />
            </>
          )}
          {(problem || error) && (
            <p className="text-danger text-body-sm" role="alert">
              {problem || error?.message}
            </p>
          )}
          <div className="flex justify-end gap-3">
            <button className="button" type="button" disabled={mutation.isPending} onClick={dismiss}>
              取消
            </button>
            {review && (
              <button
                type="button"
                className="button"
                disabled={mutation.isPending}
                onClick={() => setReview(undefined)}
              >
                返回修改
              </button>
            )}
            {step ? (
              <button
                type="button"
                className="button primary"
                onClick={() =>
                  location.assign(verificationPath(location.pathname, passwordRequired))
                }
              >
                重新验证
              </button>
            ) : (
              <button className="button primary" type="submit" disabled={mutation.isPending}>
                {mutation.isPending ? '正在处理…' : review ? '确认' + labels[name] : '下一步'}
              </button>
            )}
          </div>
        </form>
      )}
    </Dialog>
  )
}
