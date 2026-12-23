'use client'
import { SystemDetail, Stats } from './System'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { SecurityTimeline } from './SecurityTimeline'
import { financialCell } from './financial-cell'
import { listHref, listSearch } from './list-state'
import { ProfileTab } from './UserProfile'
import { verificationPath } from './verification'
import { useRouter, useSearchParams } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { allowed, pages, roles } from '@cundangqi/admin-permissions'
import { appTabs, growthPeriods, type Admin, type Command } from '@cundangqi/contracts'
import { ApiError, auth, readAppShareCovers, readMacClientConfig, readPage, request, updateAppShareCovers, updateMacClientConfig, uploadMacClientAsset } from '@cundangqi/api-client/admin'
import {
  DesignPage,
  formatEnumValue,
  formatShortTime,
  formatStatusInfo,
  Icon,
  prototype,
  TableScroller,
} from './design'
import {
  ActionForm,
  createActions,
  rowActions,
  Details,
  Dialog,
  display,
  ticketAttachmentUrls,
  labels,
  type Row,
  type Choice,
} from './Actions'

const userTabLabels: Record<number, string> = {
  6: '商务跟进',
  7: '财务摘要',
  9: '操作审计',
  10: '客户管理',
  11: '职业资料库',
  12: '财务流水',
  13: '收款记录',
  14: '结算管理',
  15: '月度对账',
  16: '业务审计',
}
const userTabGroups: readonly { label: string; tabs: readonly number[] }[] = [
  { label: '基本资料', tabs: [1] },
  { label: '多端身份', tabs: [2] },
  { label: '登录设备', tabs: [3] },
  { label: '档期记录', tabs: [4] },
  { label: '待办记录', tabs: [5] },
  { label: '商务与客户', tabs: [6, 10, 11] },
  { label: '财务与对账', tabs: [7, 12, 13, 14, 15] },
  { label: '数据请求', tabs: [8] },
  { label: '审计记录', tabs: [9, 16] },
]
const userRootLinkColumns = new Set(['Root ID', '用户', '源账户', '目标账户'])
const userRelatedLinks: readonly { id: string; label: string }[] = [
  { id: 'ADMIN-USER-005', label: '安全事件' },
  { id: 'ADMIN-USER-008', label: '身份合并' },
  { id: 'ADMIN-USER-009', label: '禁用审核' },
  { id: 'ADMIN-OPS-006', label: '用户工单' },
  { id: 'ADMIN-AG-008', label: 'AI 连接' },
  { id: 'ADMIN-AG-009', label: 'AI 调用日志' },
]
const detailPaths: Record<string, string> = {
  'USER-001': '/users/',
  'BIZ-001': '/business/schedules/',
  'APP-001': '/apps/',
  'OPS-001': '/operations/announcements/',
  'SYS-001': '/system/admins/',
}
const nativeQueuePages: Record<string, string> = {
  注销申请: 'ADMIN-USER-007',
  export: 'ADMIN-USER-006',
  账号安全事件: 'ADMIN-USER-009',
  对账差异: 'ADMIN-FIN-005',
  工单: 'ADMIN-OPS-006',
}
const tabModules = [
  'USER-001',
  'USER-003',
  'USER-004',
  'BIZ-001',
  'BIZ-003',
  'BIZ-005',
  'FIN-001',
  'USER-006',
  'USER-011',
  'BIZ-004',
  'BIZ-006',
  'FIN-002',
  'FIN-003',
  'FIN-004',
  'FIN-005',
  'BIZ-007',
]
const fieldOrder: Record<string, string[]> = {
  'DASH-002': ['模块', '操作', '状态', '时间', '来源', 'Root ID'],
  'DATA-001': ['获客渠道', '首触平台', '新增注册', '首日建档率', '7 日留存率', '付费转化率'],
  'DATA-002': [
    '注册周',
    '注册用户',
    'D1 留存（%）',
    'D3 留存（%）',
    'D7 留存（%）',
    'D14 留存（%）',
    'D30 留存（%）',
  ],
  'USER-001': [
    '头像',
    'Root ID',
    '姓名',
    '艺名/昵称',
    '注册时间',
    '首次注册渠道',
    '最近登录平台',
    '最近登录时间',
    '已绑定平台数',
    '手机号绑定状态',
    '状态',
    '头像来源',
  ],
  'USER-009': [
    '审批单号',
    '用户',
    '操作',
    '申请人',
    '申请时间',
    '复核员',
    '复核时间',
    '执行时间',
    '状态',
    '来源',
  ],
  'USER-011': ['时间', '用户', '操作人', '模块', '操作内容', '对象', '状态', '请求编号', '关联审批单'],
  'BIZ-001': ['标题', '用户', '关联客户', '开始', '结束', '报价', '币种', '状态'],
  'BIZ-003': ['标题', '用户', '分类', '优先级', '截止时间', '状态', '关联档期'],
  'BIZ-004': ['客户', '用户', '电话', '邮箱', '状态', '创建时间'],
  'BIZ-005': ['客户', '用户', '状态', '下次跟进', '跟进记录'],
  'FIN-002': ['用户', '类型', '金额', '币种', '分类', '关联档期', '发生日期', '来源'],
  'FIN-003': ['用户', '档期', '款项阶段', '到账金额', '币种', '到账日期', '收款方式', '关联流水'],
  'FIN-004': ['档期', '用户', '档期报价', '应收金额', '已收金额', '待收金额', '币种', '状态', '约定结算日期'],
  'FIN-005': [
    '发款方',
    '用户',
    '档期数',
    '开始日期',
    '币种',
    '应收金额',
    '已收金额',
    '申报金额',
    '差异金额',
    '状态',
  ],
  'APP-003': ['版本', '应用', '更新说明', '登记时间'],
  'OPS-001': ['标题', '应用', '状态', '生效时间', '公告内容'],
}
const systemFields: Record<string, string[]> = {
  'SYS-001': ['姓名', '企业邮箱', '角色', '状态', '已配置 MFA', '最近 MFA'],
  'SYS-005': ['时间', '角色', '操作', '对象', '状态'],
  'SYS-008': ['快照时间', '加密字节数', '验证时间', '状态'],
  'SYS-009': ['基准币种', '账期日', '生效时间'],
}
const channels: [string, string][] = [
  ['wechat_miniprogram', '微信小程序'],
  ['web', 'Web 用户端'],
  ['ios', 'iOS App'],
  ['android', 'Android App'],
]
const growthPlatforms: [string, string][] = ['微信小程序', 'Web 用户端', 'iOS / Android', '未知'].map(
  (label) => [label, label],
)
const sessionStates: Record<string, string> = { active: '活跃中', expired: '已过期', revoked: '已吊销' }
const sessionColumns: Record<string, string> = {
  'Root ID': '用户 ID',
  登录平台: '登录平台',
  系统: '设备类型 / 标识（脱敏）',
  'IP 信息（受限）': 'IP 信息（受限）',
  登录时间: '登录时间 / 最近活动',
  状态: '会话状态',
}
const requestTabs = [
  ['export', '数据导出申请', ''],
  ['deletion', '账号注销申请', ''],
  ['erase', '数据删除处理', '当前仅有账号注销流程，尚未接入独立数据删除作业'],
  ['anonymization', '保留与匿名化记录', '尚未接入到期匿名化作业'],
] as const

function optionsFrom(items: string[] | undefined, active: string | null): [string, string][] {
  return [...new Set([...(active ? [active] : []), ...(items ?? [])])].map((value) => [value, value])
}
function isSafeAvatarUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value) ||
      /^https:\/\/\S+$/.test(value))
  )
}
function avatarFallbackText(row: Row): string {
  const label = String(
    row.姓名 ?? row['艺名/昵称'] ?? row.昵称 ?? row.艺名 ?? row['Root ID'] ?? '用',
  ).trim()
  return Array.from(label)[0] ?? '用'
}
function ListSelect({
  label,
  value,
  values,
  onChange,
  unavailable,
}: {
  label: string
  value: string | null
  values: [string, string][]
  onChange?: (value: string) => void
  unavailable?: string
}) {
  return (
    <select
      aria-label={label}
      className="cdq-input"
      value={value ?? ''}
      disabled={!!unavailable}
      title={unavailable}
      onChange={(e) => onChange?.(e.target.value)}
    >
      <option value="">{label}：全部</option>
      {values.map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
    </select>
  )
}
type Props = { id: string; path: string; admin: Admin }
export default function Console({ id, path, admin }: Props) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const page = pages.find((p) => p.id === id)!
  const short = id.substring(6)
  const growthPage = short === 'DATA-001'
  const permitted = pages.filter((p) => allowed(p, admin))
  const params = useSearchParams()
  const listState = listSearch(params)
  const search = new URLSearchParams(listState)
  const withListState = (destination: string) =>
    listHref(
      destination,
      listState.size ? new URLSearchParams({ from: listState.toString() }) : new URLSearchParams(),
    )
  const resetFilters = () =>
    go({
      status: '',
      q: '',
      sort: '',
      dir: '',
      channel: '',
      profession: '',
      category: '',
      date: '',
      requestKind: '',
      period: '',
      app: '',
      env: '',
    })
  const specialized = ['BIZ-002', 'APP-001', 'APP-002', 'DASH-003', 'FIN-001', 'OPS-002'].includes(short)
  if (specialized) {
    search.delete('page')
    search.set('pageSize', '200')
  }
  const systemDetail = ['SYS-002', 'SYS-003', 'SYS-004'].includes(short)
  const selectedRole = roles.find((r) => r === search.get('q')) ?? roles[0]
  if (systemDetail) {
    for (const key of [...search.keys()]) search.delete(key)
    search.set('pageSize', '100')
    if (short === 'SYS-004') search.set('q', selectedRole)
  }
  const url = path + '?' + search
  const [action, setAction] = useState<Choice>()
  const [notice, setNotice] = useState('')
  const [drawer, setDrawer] = useState<Row>()
  const [selected, setSelected] = useState<string[]>([])
  const [options, setOptions] = useState<'filters' | 'columns'>()
  const [hidden, setHidden] = useState<string[]>([])
  const [text, setText] = useState(search.get('q') ?? '')
  const [leaving, setLeaving] = useState(false)
  const tab = Number(search.get('tab') || 1)
  const user = short === 'USER-002'
  const scope = user ? tabModules[tab - 1] : short
  const canOpenUserDetail = !user && permitted.some((candidate) => candidate.id === 'ADMIN-USER-002')
  const activeUserTabGroup = user ? userTabGroups.find((group) => group.tabs.includes(tab)) : undefined
  const canViewUserTab = (target: number) =>
    target === 1 || permitted.some((candidate) => candidate.id === 'ADMIN-' + tabModules[target - 1])
  const visibleUserTabGroups = user ? userTabGroups.filter((group) => group.tabs.some(canViewUserTab)) : []
  const allowedUserSubTabs = activeUserTabGroup ? activeUserTabGroup.tabs.filter(canViewUserTab) : []
  const adjustmentsPage = user ? permitted.find((candidate) => candidate.id === 'ADMIN-FIN-006') : undefined
  const sessions = scope === 'USER-004'
  const add = path.endsWith('/new')
  const data = useQuery({ queryKey: ['page', url], queryFn: () => readPage(url) })
  const isMiniProgramApp = short === 'APP-002' && path === '/apps/mini_program'
  const shareCovers = useQuery({
    queryKey: ['app-share-covers'],
    queryFn: readAppShareCovers,
    enabled: isMiniProgramApp && params.get('appTab') === 'sharing',
  })
  const saveShareCovers = useMutation({
    mutationFn: updateAppShareCovers,
    onSuccess: (result) => queryClient.setQueryData(['app-share-covers'], result),
  })
  const isAppsOverview = short === 'APP-001'
  const macClientConfig = useQuery({
    queryKey: ['mac-client-config'],
    queryFn: readMacClientConfig,
    enabled: isAppsOverview,
  })
  const saveMacClientConfig = useMutation({
    mutationFn: updateMacClientConfig,
    onSuccess: (result) => queryClient.setQueryData(['mac-client-config'], result),
  })
  const rights = useQuery({
    queryKey: ['capabilities', admin.id, admin.roles.join(',')],
    queryFn: () => request<Command[]>('/capabilities'),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  })
  const isUnfilteredUserSummary = user && tab === 1 && !search.get('q') && !search.get('status')
  const summary = useQuery({
    queryKey: ['summary', path],
    queryFn: () => readPage(path),
    enabled: user && tab !== 1,
    staleTime: 60_000,
  })
  useEffect(() => {
    if (isUnfilteredUserSummary && data.data)
      queryClient.setQueryData(['summary', path], data.data)
  }, [isUnfilteredUserSummary, path, data.data, queryClient])
  const dashChannel = short === 'DASH-001' ? (search.get('channel') ?? '') : ''
  const recent = useQuery({
    queryKey: ['recent', dashChannel],
    queryFn: () =>
      readPage('/users?pageSize=5' + (dashChannel ? '&channel=' + encodeURIComponent(dashChannel) : '')),
    enabled: short === 'DASH-001' && permitted.some((p) => p.path === '/users'),
  })
  const queue = useQuery({
    queryKey: ['pending'],
    queryFn: () => request<Row[]>('/approvals'),
    enabled: short === 'DASH-002',
  })
  const rows = data.data?.data.rows ?? [],
    total = data.data?.data.total ?? 0
  const first = user && tab !== 1 ? summary.data?.data.rows[0] : rows[0]
  const can = (name: Command) => rights.data?.data.includes(name)
  const detail =
    detailPaths[scope] && permitted.some((p) => p.path.startsWith(detailPaths[scope] + '['))
      ? detailPaths[scope]
      : undefined
  const go = (fields: Record<string, string>) => {
    const live = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : params
    const q = listSearch(live)
    const from = live.get('from')
    if (from) q.set('from', from)
    if (!fields.page) q.delete('page')
    for (const [k, v] of Object.entries(fields)) {
      if (v) q.set(k, v)
      else q.delete(k)
    }
    setSelected([])
    setOptions(undefined)
    setNotice('')
    history.pushState(null, '', path + (q.size ? '?' + q : ''))
  }
  useEffect(() => {
    setText(params.get('q') ?? '')
    setSelected([])
  }, [params])
  const logout = async () => {
    setLeaving(true)
    try {
      await auth('/auth/logout', {})
      queryClient.clear()
      location.replace('/look-login')
    } catch {
      setNotice('退出失败，请重试。')
      setLeaving(false)
    }
  }
  const err = data.error ?? rights.error
  useEffect(() => {
    if (!(err instanceof ApiError)) return
    if (err.status === 401) {
      location.replace('/look-login?redirect=' + encodeURIComponent(path))
    } else if (
      err.status === 403 &&
      (err.code === 'MFA_REQUIRED' || err.code === 'PASSWORD_REQUIRED')
    ) {
      location.replace(verificationPath(path, err.code === 'PASSWORD_REQUIRED'))
    }
  }, [err, path])
  const choose = (name: Command, record?: Row) => {
    setDrawer(undefined)
    setNotice('')
    setAction({
      name,
      record,
      nativeSessionRevocation: data.data?.data.nativeSessionRevocation,
      nativeFinanceAdjustments: data.data?.data.nativeFinanceAdjustments,
    })
  }
  const showActions = (module: string, record: Row) =>
    rowActions[module]
      ?.filter((name) => can(name) && (name !== 'resolve' || record.状态 === 'open'))
      .filter((name) =>
        name === 'finance.difference.resolve'
          ? record.来源 === 'V3 原生差异'
          : ['revoke', 'unlink'].includes(name)
          ? !!record.id && record.状态 === 'active'
          : ['download', 'revoke-download'].includes(name)
            ? !!record.下载任务ID && record.状态 === 'ready' && record.申请人 === admin.id
            : ['finance.download', 'finance.revoke'].includes(name)
              ? !!record.下载任务ID
              : name === 'restore'
                ? record.状态 === 'disabled'
                : name === 'disable'
                  ? record.状态 === 'active'
                  : name === 'publish' || name === 'edit'
                    ? record.状态 === 'draft'
                    : name === 'withdraw'
                      ? ['scheduled', 'published'].includes(String(record.状态))
                      : true,
      )
      .map((name) => (
        <button
          type="button"
          key={name}
          className={name === 'revoke' ? 'text-on-danger-container hover:underline text-label-lg' : 'button'}
          onClick={() => choose(name, record)}
        >
          {labels[name]}
        </button>
      ))
  const dataKeys = Array.from(new Set(rows.flatMap((row) => Object.keys(row)))).filter(
    (k) =>
      k !== 'id' &&
      k !== '注销预检' &&
      (scope !== 'USER-011' || !['变更前', '变更后'].includes(k)) &&
      (short !== 'APP-005' || !['规则版本', '可回滚'].includes(k)) &&
      (short !== 'APP-006' || !['窗口版本', '已维护'].includes(k)),
  )
  const meta = prototype(id)
  const original = meta?.columns ?? systemFields[short] ?? []
  const desired = fieldOrder[scope] ?? original
  const fields = sessions
    ? Object.keys(sessionColumns)
    : dataKeys.length
      ? [...desired.filter((k) => dataKeys.includes(k)), ...dataKeys.filter((k) => !desired.includes(k))]
      : original
  const columns = fields.filter((k) => !hidden.includes(k))
  const current = Number(search.get('page') || 1),
    size = Number(search.get('pageSize') || 20)
  const status = search.get('status') ?? ''
  const growthPeriod = search.get('period') ?? '30d'
  const selectedRoots = new Set(
    sessions ? rows.filter((r) => selected.includes(String(r.id))).map((r) => r['Root ID']) : [],
  )
  const [selectedRoot] = selectedRoots
  const primary =
    short === 'OPS-002'
      ? add
        ? 'announcement'
        : 'edit'
      : short === 'SYS-002' && add
        ? 'admin.create'
        : undefined
  const mainActions = (
    <>
      {short === 'USER-004' && can('revoke-all') && (
        <button
          type="button"
          className="px-3.5 py-2 rounded bg-danger-container text-on-danger-container border border-danger text-label-lg disabled:opacity-50"
          disabled={selectedRoots.size !== 1 || typeof selectedRoot !== 'string'}
          onClick={() => choose('revoke-all', { id: selectedRoot })}
        >
          撤销选中用户全部会话
        </button>
      )}
      {growthPage && (
        <>
          <div
            className="inline-flex rounded border border-border bg-surface p-0.5"
            role="group"
            aria-label="时间范围"
          >
            {growthPeriods.map((period) => {
              const active = growthPeriod === period
              return (
                <button
                  type="button"
                  key={period}
                  aria-pressed={active}
                  onClick={() => go({ period })}
                  className={
                    'px-3 py-1.5 rounded-sm font-label text-label-md whitespace-nowrap ' +
                    (active ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface')
                  }
                >
                  近 {period.slice(0, -1)} 日
                </button>
              )
            })}
          </div>
          <button type="button" className="button" disabled title="增长报表暂未接入受控导出">
            <Icon name="download" />
            导出增长报表
          </button>
        </>
      )}
      {short === 'AG-010' && (
        <select
          className="cdq-input"
          aria-label="统计周期"
          value={search.get('period') ?? '7d'}
          onChange={(e) => go({ period: e.target.value })}
        >
          <option value="7d">最近 7 天</option>
          <option value="30d">最近 30 天</option>
          <option value="today">今日实时</option>
        </select>
      )}
      {['APP-005', 'APP-006'].includes(short) && (
        <select
          aria-label="环境筛选"
          className="cdq-input"
          value={search.get('env') ?? ''}
          onChange={(event) => go({ env: event.currentTarget.value })}
        >
          <option value="">全部环境</option>
          <option value="PROD">PROD</option>
          <option value="STAGING">STAGING</option>
          <option value="DEV">DEV</option>
        </select>
      )}
      {short === 'OPS-001' && can('announcement') && (
        <Link className="button primary" href={withListState('/operations/announcements/new')}>
          <Icon name="add" />
          新建公告
        </Link>
      )}
      {short === 'SYS-001' && can('admin.create') && (
        <Link className="button primary" href={withListState('/system/admins/new')}>
          <Icon name="person_add" />
          新增管理员
        </Link>
      )}
      {primary && can(primary) && primary !== 'edit' && (
        <button type="button" className="button primary" onClick={() => choose(primary, first)}>
          {labels[primary]}
        </button>
      )}
      {short === 'SYS-002' && first && showActions('SYS-001', first)}
      {short === 'OPS-002' && first && showActions('OPS-001', first)}
      {user && first && showActions('USER-001', first)}
      {createActions[short]?.filter(can).map((name) => (
        <button
          key={name}
          className="button primary"
          disabled={short === 'APP-002' && !first}
          onClick={() =>
            choose(
              name,
              short === 'APP-002'
                ? first
                : name === 'flag' || name === 'maintenance'
                  ? { 应用: search.get('app'), 环境: search.get('env') }
                  : undefined,
            )
          }
        >
          <Icon name="add" />
          {labels[name]}
        </button>
      ))}
    </>
  )
  const dataTitles: Record<string, string> = {
    'USER-003': '平台账户与身份绑定',
    'AG-010': '高频调用 Tool TOP 5',
    'DATA-001': '渠道获客与激活质量明细',
    'DATA-003': '有效平台绑定组合（用户去重）',
    'DATA-004': '各档期状态与跟进转化',
    'DATA-005': '按币种汇总的报价、结算与现金流',
    'DATA-006': '近 30 日功能使用与渗透率',
  }
  const pageTitle = dataTitles[short] ?? (meta?.tableTitle || page.title)
  const quickFilter = [
    'USER-001',
    'USER-004',
    'BIZ-001',
    'BIZ-003',
    'BIZ-004',
    'BIZ-005',
    'BIZ-006',
    'FIN-004',
    'OPS-001',
    'APP-003',
    'AG-002',
    'AG-004',
  ].includes(short)
  const refresh = () => {
    void data.refetch()
    if (short === 'DASH-001') void recent.refetch()
    if (short === 'DASH-002') void queue.refetch()
  }
  const ids = rows.map((r) => String(r.id ?? r.平台))
  const chooseRow = (row: Row) => {
    if (detail && !user) router.push(withListState(detail + row.id))
    else setDrawer(row)
  }
  const userRootCode =
    user && typeof first?.['Root ID'] === 'string' && /^[A-Z0-9]{8}$/.test(first['Root ID'])
      ? first['Root ID']
      : null
  const allowedUserRelatedLinks = userRootCode
    ? userRelatedLinks
        .map((item) => {
          const target = permitted.find((candidate) => candidate.id === item.id)
          return target ? { ...item, path: target.path + '?q=' + encodeURIComponent(userRootCode) } : null
        })
        .filter((item): item is { id: string; label: string; path: string } => !!item)
    : []
  const { 注销预检: deletionPreflight, ...drawerDetails } = drawer ?? {}
  const compactDashQueue = short === 'DASH-001'
  const taskQueuePage = compactDashQueue ? permitted.find((candidate) => candidate.id === 'ADMIN-DASH-002') : undefined
  const nativeTaskPage =
    (short === 'DASH-001' || short === 'DASH-002') && drawer?.来源 === 'V3 原生'
      ? permitted.find((candidate) => candidate.id === nativeQueuePages[String(drawer.操作)])
      : undefined
  const drawerRootId =
    !user && drawer
      ? [drawer['Root ID'], drawer.用户].find(
          (value): value is string => typeof value === 'string' && /^[A-Z0-9]{8}$/.test(value),
        )
      : undefined
  const differenceSettlements =
    short === 'FIN-005' && drawer?.来源 === 'V3 原生差异'
      ? permitted.find((candidate) => candidate.id === 'ADMIN-FIN-004')
      : undefined
  return (
    <DesignPage
      page={page}
      allowedPages={permitted}
      adminName={admin.name}
      role={admin.roles.join(' / ')}
      onLogout={logout}
      metrics={data.data?.data.metrics}
      growth={data.data?.data.growth}
      disabledFilters={data.data?.data.disabledFilters}
      nativeSessionRevocation={data.data?.data.nativeSessionRevocation}
      macClientConfig={
        isAppsOverview
          ? {
              value: macClientConfig.data?.data,
              pending: macClientConfig.isPending,
              saving: saveMacClientConfig.isPending,
              canEdit: admin.permissions.includes('apps:edit'),
              error: macClientConfig.error?.message,
              onSave: (input) => saveMacClientConfig.mutateAsync(input).then(() => undefined),
              onUploadAsset: (input) => uploadMacClientAsset(input).then((result) => result.data),
            }
          : undefined
      }
      appDetails={
        short === 'APP-002'
          ? {
              tab: appTabs.find((tab) => tab === params.get('appTab')) ?? 'basic',
              preview: data.data?.data.appPreview,
              pending: data.isPending,
              shareCovers: isMiniProgramApp
                ? {
                    value: shareCovers.data?.data,
                    pending: shareCovers.isPending,
                    saving: saveShareCovers.isPending,
                    canEdit: admin.permissions.includes('apps:edit'),
                    error: shareCovers.error?.message,
                    onSave: (input) => saveShareCovers.mutateAsync(input).then(() => undefined),
                  }
                : undefined,
              selectTab: (tab) => go({ appTab: tab === 'basic' ? '' : tab }),
            }
          : undefined
      }
      period={search.get('period') ?? undefined}
      maintenanceAction={
        short === 'APP-006' && can('maintenance')
          ? (row, active) => choose('maintenance', { ...row, targetActive: active })
          : undefined
      }
      flagControls={
        short === 'APP-005'
          ? {
              rollout: can('flag.rollout')
                ? (row, percentage) => choose('flag.rollout', { ...row, percentage })
                : undefined,
              rollback: can('flag.rollback') ? (row) => choose('flag.rollback', row) : undefined,
            }
          : undefined
      }
      rows={rows}
      total={total}
      recentUsers={recent.data?.data.rows}
      summary={first}
      actions={mainActions}
      channel={short === 'DASH-001' ? dashChannel : undefined}
      onChannelChange={short === 'DASH-001' ? (channel) => go({ channel }) : undefined}
      onRefresh={refresh}
      onEditAnnouncement={
        short === 'OPS-002' && (add ? can('announcement') : can('edit') && first?.状态 === 'draft')
          ? (record) => choose(add ? 'announcement' : 'edit', record)
          : undefined
      }
      onExport={can('export') && selected.length ? () => choose('export', { ids: selected }) : undefined}
      onReset={resetFilters}
      activeFilter={status}
      onFilter={(status) => go({ status })}
    >
      {short.startsWith('SYS-') && <Stats metrics={data.data?.data.metrics} />}
      {user && (
        <nav className="flex gap-5 rounded-lg bg-surface px-5 overflow-x-auto" aria-label="用户详情标签">
          {visibleUserTabGroups.map((group) => {
            const active = group.tabs.includes(tab)
            const target = group.tabs.find(canViewUserTab) ?? group.tabs[0]
            return (
              <button
                key={group.label}
                aria-current={active ? 'page' : undefined}
                className={
                  'py-3 border-b-2 text-label-lg whitespace-nowrap shrink-0 ' +
                  (active ? 'text-primary border-primary font-semibold' : 'border-transparent')
                }
                onClick={() => go({ tab: String(target), q: '', status: '', sort: '' })}
              >
                {group.label}
              </button>
            )
          })}
        </nav>
      )}
      {user && allowedUserRelatedLinks.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-lg bg-surface border border-border px-4 py-2.5 text-body-sm"
          aria-label="用户关联记录"
        >
          <span className="text-on-surface-variant shrink-0">关联排查：</span>
          {allowedUserRelatedLinks.map((item) => (
            <Link
              key={item.id}
              prefetch={false}
              href={item.path}
              className="rounded border border-border bg-surface-container-low px-2.5 py-1 text-label-md text-on-surface hover:border-primary hover:text-primary whitespace-nowrap"
            >
              {item.label}
            </Link>
          ))}
        </div>
      )}
      {(notice || leaving) && (
        <div role="status" className="text-body-sm rounded bg-surface border border-border p-3">
          {leaving ? '正在退出…' : notice}
        </div>
      )}
      {short === 'DASH-002' && (
        <section className="cdq-list p-5">
          <h2 className="text-title-lg">待复核申请</h2>
          {queue.error ? (
            <p role="alert">审批队列加载失败</p>
          ) : (
            queue.data?.data.map((item) => (
              <div
                className="flex flex-wrap items-center gap-3 py-3 border-b border-border text-body-sm"
                key={String(item.id)}
              >
                <strong>{labels[item.action as Command] ?? String(item.action)}</strong>
                <span>{String(item.resource_id)}</span>
                <span className="truncate flex-1">{String(item.reason)}</span>
                {item.requester_id !== admin.id &&
                admin.permissions.some((k) => k === item.approve_permission) ? (
                  <button className="button primary" onClick={() => choose('decide', item)}>
                    复核
                  </button>
                ) : (
                  <button className="button" onClick={() => setDrawer(item)}>
                    查看申请
                  </button>
                )}
              </div>
            ))
          )}
          {queue.data?.data.length === 0 && <p className="mt-3 text-body-sm">暂无待复核申请</p>}
        </section>
      )}
      {data.isPending || rights.isPending ? (
        <section role="status" className="cdq-list p-6 h-40 motion-safe:animate-pulse">
          正在加载…
        </section>
      ) : err ? (
        <section role="alert" className="cdq-list p-6 flex gap-4 items-center">
          <span>{err instanceof ApiError && err.status === 404 ? '记录不存在' : err.message}</span>
          <button
            className="button"
            onClick={() => {
              refresh()
              void rights.refetch()
            }}
          >
            重试
          </button>
          <Link href="/dashboard" className="text-primary">
            返回工作台
          </Link>
        </section>
      ) : systemDetail ? (
        <SystemDetail
          section={short}
          rows={rows}
          role={selectedRole}
          setRole={(role) => go({ q: role })}
          choose={(r) => choose('role.permission', r)}
          link={permitted.some((p) => p.id === 'ADMIN-SYS-004')}
        />
      ) : short === 'USER-005' ? (
        <SecurityTimeline
          rows={rows}
          history={data.data?.data.disableHistory ?? []}
          current={current}
          size={size}
          total={total}
          onPage={(page) => go({ page: String(page) })}
          inspect={setDrawer}
        />
      ) : specialized ? (
        <div data-ready={id} className="sr-only">
          数据已加载
        </div>
      ) : user && first && (tab === 1 || tab === 2) ? (
        <section className="cdq-list" data-ready={id}>
          <ProfileTab
            profile={first}
            rows={rows}
            tab={tab}
            inspect={setDrawer}
            actions={(row) => showActions(scope, row)}
          />
        </section>
      ) : (
        <section className={'cdq-list' + (compactDashQueue ? ' cdq-compact-queue' : '')} data-ready={id}>
          {user &&
            activeUserTabGroup &&
            (allowedUserSubTabs.length > 1 ||
              (activeUserTabGroup.label === '财务与对账' && adjustmentsPage)) && (
            <div
              role="group"
              aria-label={activeUserTabGroup.label + '子视图'}
              className="flex gap-2 overflow-x-auto border-b border-border px-4 pt-3"
            >
              {allowedUserSubTabs.map((subTab) => {
                const selected = tab === subTab
                return (
                  <button
                    key={subTab}
                    type="button"
                    aria-pressed={selected}
                    className={
                      'whitespace-nowrap shrink-0 border-b-2 px-3.5 py-2 text-label-lg font-label ' +
                      (selected ? 'border-primary text-primary font-semibold' : 'border-transparent text-on-surface-variant hover:text-on-surface')
                    }
                    onClick={() => go({ tab: String(subTab), q: '', status: '', sort: '' })}
                  >
                    {userTabLabels[subTab]}
                  </button>
                )
              })}
              {activeUserTabGroup.label === '财务与对账' && adjustmentsPage && (
                <Link
                  prefetch={false}
                  href={adjustmentsPage.path}
                  className="whitespace-nowrap shrink-0 border-b-2 border-transparent px-3.5 py-2 text-label-lg font-label text-on-surface-variant hover:text-primary"
                >
                  财务调整审计
                </Link>
              )}
            </div>
          )}
          {short === 'FIN-004' && search.get('differenceId') && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-body-sm">
              <span>当前对账差异的结算组</span>
              <button className="button" type="button" onClick={() => go({ differenceId: '' })}>
                查看全部结算
              </button>
            </div>
          )}
          {search.get('app') && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-body-sm">
              <span>应用：{search.get('app')}</span>
              <button className="button" type="button" onClick={() => go({ app: '' })}>
                清除应用筛选
              </button>
            </div>
          )}
          {short === 'USER-006' && (
            <div
              role="group"
              aria-label="请求类型"
              className="flex gap-2 overflow-x-auto border-b border-border px-4 pt-3"
            >
              {requestTabs.map(([kind, label, unavailable]) => {
                const pressed = search.get('requestKind') === kind
                return (
                  <button
                    key={kind}
                    type="button"
                    disabled={!!unavailable}
                    title={unavailable || undefined}
                    className={
                      'whitespace-nowrap border-b-2 px-3.5 py-2 text-label-lg font-label disabled:opacity-50 ' +
                      (pressed ? 'border-primary text-primary' : 'border-transparent text-on-surface-variant')
                    }
                    aria-pressed={pressed}
                    onClick={() => go({ requestKind: pressed ? '' : kind })}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          )}
          {quickFilter && (
            <div className="flex flex-wrap items-center gap-4 py-4 px-5 border-b border-border text-body-sm">
              <label>
                {short === 'USER-001' ? '账户状态' : short === 'BIZ-001' ? '档期状态' : '状态'}　
                <select className="cdq-input" value={status} onChange={(e) => go({ status: e.target.value })}>
                  <option value="">全部</option>
                  {Array.from(
                    new Set([
                      status,
                      ...(short === 'USER-001'
                        ? ['active', 'disabled', 'deleting', 'deleted']
                        : short === 'BIZ-001'
                          ? ['pending', 'confirmed', 'completed', 'cancelled']
                          : sessions
                            ? Object.keys(sessionStates)
                            : rows.map((r) => String(r.状态 ?? ''))),
                    ]),
                  )
                    .filter(Boolean)
                    .map((v) => (
                      <option key={v} value={v}>
                        {formatStatusInfo(v, scope).label}
                      </option>
                    ))}
                </select>
              </label>
              {['USER-001', 'USER-004'].includes(short) && (
                <ListSelect
                  label={short === 'USER-001' ? '首次注册端' : '登录平台'}
                  value={search.get('channel')}
                  onChange={(channel) => go({ channel })}
                  values={channels}
                />
              )}
              {sessions && <span>登录 IP 暂不可用。已采集的安装标识仅显示末六位。</span>}
              {short === 'USER-001' && (
                <>
                  <ListSelect
                    label="职业类型"
                    value={search.get('profession')}
                    onChange={(profession) => go({ profession })}
                    values={optionsFrom(data.data?.data.facets?.professions, search.get('profession'))}
                  />
                  <ListSelect
                    label="实名核验"
                    value={null}
                    values={[]}
                    unavailable="用户资料未提供实名核验状态"
                  />
                </>
              )}
              {short === 'BIZ-001' && (
                <>
                  <ListSelect
                    label="档期类型"
                    value={search.get('category')}
                    onChange={(category) => go({ category })}
                    values={optionsFrom(data.data?.data.facets?.categories, search.get('category'))}
                  />
                  <ListSelect
                    label="创建平台"
                    value={null}
                    values={[]}
                    unavailable="档期记录未提供可信的创建平台"
                  />
                  <input
                    type="date"
                    aria-label="日期筛选"
                    className="cdq-input"
                    value={search.get('date') ?? ''}
                    onChange={(e) => go({ date: e.target.value })}
                  />
                </>
              )}
              {short === 'USER-001' && (
                <button className="text-primary" onClick={() => setOptions('columns')}>
                  列配置
                </button>
              )}
              <button className="text-primary ml-auto" onClick={resetFilters}>
                清除筛选
              </button>
            </div>
          )}
          {growthPage && data.data?.data.growth && (
            <p className="border-b border-border px-4 py-2 text-label-sm text-on-surface-variant">
              近 {growthPeriod.slice(0, -1)} 日 · 7
              日留存按已完成观察的会话签发统计。获客渠道和付费转化暂无可信数据源。
            </p>
          )}
          {compactDashQueue ? (
            <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-border">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="font-headline text-title-lg truncate">{pageTitle}</h2>
                <span className="inline-flex items-center rounded-full bg-surface-container px-2 py-0.5 text-label-sm text-on-surface-variant tabular-nums shrink-0">
                  {total}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button className="button" aria-label="刷新" onClick={refresh} disabled={data.isFetching}>
                  <Icon name="refresh" />
                </button>
                {taskQueuePage && (
                  <Link
                    prefetch={false}
                    href={taskQueuePage.path}
                    className="text-label-md font-label text-primary hover:underline whitespace-nowrap"
                  >
                    查看全部
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-wrap p-4">
              <h2 className="font-headline text-title-lg mr-auto">
                {user ? (userTabLabels[tab] ?? activeUserTabGroup?.label ?? pageTitle) : pageTitle}
              </h2>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  go({ q: text })
                }}
              >
                <input
                  type="search"
                  className="cdq-input max-w-[220px]"
                  aria-label="搜索"
                  placeholder="搜索关键词"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <button className="button primary" type="submit">
                  <Icon name="search" />
                  搜索
                </button>
              </form>
              <button
                className="button"
                onClick={() => setOptions(options === 'filters' ? undefined : 'filters')}
              >
                <Icon name="filter_list" />
                筛选
              </button>
              <button
                className="button"
                onClick={() => go({ dir: search.get('dir') === 'asc' ? 'desc' : 'asc' })}
              >
                <Icon name="sort" />
                排序{search.get('dir') === 'asc' ? ' ↑' : ''}
              </button>
              <button className="button" aria-label="刷新" onClick={refresh} disabled={data.isFetching}>
                <Icon name="refresh" />
              </button>
              <button
                className="button"
                aria-label="列配置"
                onClick={() => setOptions(options === 'columns' ? undefined : 'columns')}
              >
                <Icon name="view_column" />
              </button>
            </div>
          )}
          {options === 'columns' && (
            <div className="flex flex-wrap gap-3 px-5 pb-4 text-body-sm">
              {fields.map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={columns.includes(k)}
                    onChange={() =>
                      setHidden(hidden.includes(k) ? hidden.filter((v) => v !== k) : [...hidden, k])
                    }
                  />{' '}
                  {sessions ? sessionColumns[k] : k}
                </label>
              ))}
            </div>
          )}
          {(options === 'filters' || status) && growthPage && (
            <div className="flex items-center gap-2 p-4">
              <ListSelect
                label="首触平台"
                value={status}
                values={growthPlatforms}
                onChange={(platform) => go({ status: platform })}
              />
            </div>
          )}
          {(options === 'filters' || status) && !growthPage && (
            <form
              className="flex items-center gap-2 p-4"
              onSubmit={(e) => {
                e.preventDefault()
                go({ status: String(new FormData(e.currentTarget).get('status')) })
              }}
            >
              <input
                className="cdq-input"
                name="status"
                list={`status-options-${short}`}
                placeholder="状态（如 pending / open）"
                defaultValue={status}
                key={status}
              />
              <datalist id={`status-options-${short}`}>
                {Array.from(
                  new Set(
                    rows
                      .map((r) => (typeof r.状态 === 'string' ? r.状态.trim() : ''))
                      .filter(Boolean),
                  ),
                ).map((v) => (
                  <option key={v} value={v}>
                    {formatStatusInfo(v, scope).label}
                  </option>
                ))}
              </datalist>
              <button className="button" type="submit">
                应用筛选
              </button>
              <button className="button" type="button" onClick={() => go({ status: '', q: '', sort: '' })}>
                重置
              </button>
            </form>
          )}
          {selected.length > 0 && (
            <div className="flex items-center gap-2 p-3 bg-primary-light text-label-lg">
              已选 {selected.length} 项
              {short === 'USER-004' && can('revoke-all') && selectedRoots.size > 1 && (
                <span>撤销全部会话时，请只选择同一用户。</span>
              )}
              <button
                className="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(selected.join('\n'))
                    setNotice('已复制编号')
                  } catch {
                    setNotice('无法写入剪贴板')
                  }
                }}
              >
                复制编号
              </button>
              {scope === 'FIN-002' && can('finance.export') && (
                <button className="button" onClick={() => choose('finance.export', { ids: selected })}>
                  申请导出流水
                </button>
              )}
              {scope === 'FIN-004' && can('finance.snapshot') && (
                <button
                  className="button"
                  onClick={() => {
                    const first = rows.find((row) => row.id === selected[0])
                    choose(
                      'finance.snapshot',
                      data.data?.data.nativeFinanceSnapshots
                        ? {
                            ids: selected,
                            payerId: first?.发款方ID,
                            month: first?.档期月份,
                          }
                        : { ids: selected },
                    )
                  }}
                >
                  生成月度对账快照
                </button>
              )}
              {scope === 'USER-001' && can('export') && (
                <button className="button" onClick={() => choose('export', { ids: selected })}>
                  导出所选用户
                </button>
              )}
            </div>
          )}
          <TableScroller>
            <table className="w-full">
              <thead>
                <tr>
                  {!compactDashQueue && (
                    <>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="全选"
                          disabled={!rows.length}
                          checked={!!rows.length && selected.length === rows.length}
                          onChange={(e) => setSelected(e.target.checked ? ids : [])}
                        />
                      </th>
                      <th>序号</th>
                    </>
                  )}
                  {(compactDashQueue
                    ? (['状态', '操作', '时间'].filter((k) => fields.includes(k)) as string[])
                    : columns
                  ).map((k) => (
                    <th key={k}>
                      {compactDashQueue ? (
                        <span>{k === '操作' ? '事项' : k === '时间' ? '提交时间' : k}</span>
                      ) : k === '头像' ? (
                        <span>头像</span>
                      ) : sessions && k === 'IP 信息（受限）' ? (
                        sessionColumns[k]
                      ) : (
                        <button
                          onClick={() =>
                            go({
                              sort: k,
                              dir: search.get('sort') === k && search.get('dir') === 'asc' ? 'desc' : 'asc',
                            })
                          }
                        >
                          {sessions ? sessionColumns[k] : k}
                          {search.get('sort') === k ? (search.get('dir') === 'asc' ? ' ↑' : ' ↓') : ''}
                        </button>
                      )}
                    </th>
                  ))}
                  {!growthPage && <th>{compactDashQueue ? '处理' : '操作'}</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr
                    key={ids[i]}
                    className={'hover:bg-surface-container-low' + (growthPage ? '' : ' cursor-pointer')}
                    onClick={growthPage ? undefined : () => chooseRow(r)}
                  >
                    {!compactDashQueue && (
                      <>
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={'选择第' + (i + 1) + '行'}
                            checked={selected.includes(ids[i])}
                            onChange={(e) =>
                              setSelected(
                                e.target.checked ? [...selected, ids[i]] : selected.filter((a) => a !== ids[i]),
                              )
                            }
                          />
                        </td>
                        <td>{(current - 1) * size + i + 1}</td>
                      </>
                    )}
                    {(compactDashQueue
                      ? (['状态', '操作', '时间'].filter((k) => fields.includes(k)) as string[])
                      : columns
                    ).map((k) => (
                      <td
                        key={k}
                        title={
                          k === '头像'
                            ? display(r.头像来源)
                            : k === '截图附件'
                              ? (() => {
                                  const imgs = ticketAttachmentUrls(r[k])
                                  return imgs.length ? `${imgs.length} 张截图` : '—'
                                })()
                              : (financialCell(short, k, r) ??
                                  formatEnumValue(k, r[k], scope, labels) ??
                                  display(sessions && k === '系统' ? (r.设备标识 ?? r[k]) : r[k]))
                        }
                      >
                        {k === '截图附件' ? (
                          (() => {
                            const imgs = ticketAttachmentUrls(r[k])
                            if (!imgs.length) return '—'
                            return (
                              <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                {imgs.slice(0, 3).map((img) => (
                                  <a
                                    key={img.filename}
                                    href={img.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="block h-8 w-8 rounded border border-border overflow-hidden bg-surface-container-low shrink-0 hover:opacity-90"
                                    title="点击查看截图"
                                  >
                                    <img src={img.url} alt="反馈截图" className="h-full w-full object-cover" />
                                  </a>
                                ))}
                                {imgs.length > 3 && (
                                  <span className="text-label-sm text-on-surface-variant">+{imgs.length - 3}</span>
                                )}
                              </div>
                            )
                          })()
                        ) : k === '头像' ? (
                          isSafeAvatarUrl(r[k]) ? (
                            <img
                              src={r[k]}
                              alt={display(r.姓名 ?? r['艺名/昵称'] ?? r['Root ID'])}
                              referrerPolicy="no-referrer"
                              className="h-8 w-8 rounded-full object-cover border border-border bg-surface-container-low"
                            />
                          ) : (
                            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary-light text-primary text-label-md font-semibold">
                              {avatarFallbackText(r)}
                            </span>
                          )
                        ) : short === 'DATA-002' && k.includes('留存（%）') && typeof r[k] === 'number' ? (
                          <span
                            className="block rounded-sm px-2 py-1 text-center"
                            style={{
                              backgroundColor: 'rgba(81,70,216,' + (0.05 + Number(r[k]) * 0.006) + ')',
                              color: Number(r[k]) > 65 ? 'white' : undefined,
                            }}
                          >
                            {String(r[k])}%
                          </span>
                        ) : growthPage && k.endsWith('率') && typeof r[k] === 'number' ? (
                          `${r[k]}%`
                        ) : k === '状态' ? (
                          (() => {
                            const badge = formatStatusInfo(
                              financialCell(short, k, r) ?? r[k],
                              scope,
                            )
                            return (
                              <span
                                className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-label-sm ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            )
                          })()
                        ) : compactDashQueue && k === '操作' ? (
                          <div className="flex flex-col">
                            <span className="text-on-surface">
                              {formatEnumValue(k, r[k], scope, labels) ?? display(r[k])}
                            </span>
                            {typeof r['Root ID'] === 'string' && /^[A-Z0-9]{8}$/.test(r['Root ID']) && (
                              <span className="font-mono text-label-sm text-on-surface-variant">
                                {r['Root ID']}
                              </span>
                            )}
                          </div>
                        ) : compactDashQueue && k === '时间' ? (
                          <span className="tabular-nums whitespace-nowrap text-on-surface-variant">
                            {formatShortTime(r[k])}
                          </span>
                        ) : (sessions && k === '登录平台') ||
                          (short === 'USER-001' && (k === '首次注册渠道' || k === '最近登录平台')) ? (
                          (channels.find(([value]) => value === r[k])?.[1] ?? display(r[k]))
                        ) : sessions && (k === '系统' || k === '登录时间') ? (
                          display(r[k]) +
                          ' / ' +
                          display(k === '系统' ? (r.设备标识 ?? r.应用版本) : r.最近活动)
                        ) : canOpenUserDetail &&
                          userRootLinkColumns.has(k) &&
                          typeof r[k] === 'string' &&
                          /^[A-Z0-9]{8}$/.test(r[k]) ? (
                          <Link
                            prefetch={false}
                            href={'/users/' + r[k]}
                            onClick={(e) => e.stopPropagation()}
                            className="font-mono text-primary hover:underline"
                            title={'查看用户 ' + r[k] + ' 全景详情'}
                          >
                            {r[k]}
                          </Link>
                        ) : (
                          (financialCell(short, k, r) ??
                            formatEnumValue(k, r[k], scope, labels) ??
                            display(r[k]))
                        )}
                      </td>
                    ))}
                    {!growthPage && (
                      <td onClick={(e) => e.stopPropagation()}>
                        <button className="text-primary whitespace-nowrap mr-3 last:mr-0" onClick={() => setDrawer(r)}>
                          查看
                        </button>
                        {sessions && showActions(scope, r)}
                        {detail && (
                          <Link className="text-primary" href={withListState(detail + ids[i])}>
                            详情
                          </Link>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroller>
          {!rows.length && (
            <p className="p-10 text-center text-on-surface-variant text-body-sm">
              {add
                ? '请通过上方按钮填写并提交资料'
                : short === 'SYS-008'
                  ? '未接入备份清单'
                  : short === 'SYS-009'
                    ? '尚未配置平台设置'
                    : '暂无数据'}
            </p>
          )}
          {compactDashQueue ? (
            <footer className="flex flex-col gap-2 px-4 py-3 text-body-sm border-t border-border">
              <div
                className="text-on-surface-variant text-label-md"
                title={'更新于 ' + display(data.data?.meta.generatedAt)}
              >
                共 {total} 条 · 更新于 {formatShortTime(data.data?.meta.generatedAt)}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  className="cdq-input py-1"
                  aria-label="每页数量"
                  value={size}
                  onChange={(e) => go({ pageSize: e.target.value })}
                >
                  {[10, 20, 50, 100].map((v) => (
                    <option key={v} value={v}>
                      {v} 条 / 页
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    className="button"
                    disabled={current <= 1}
                    onClick={() => go({ page: String(current - 1) })}
                  >
                    上一页
                  </button>
                  <span className="tabular-nums text-label-md">{current}</span>
                  <button
                    className="button"
                    disabled={current * size >= total}
                    onClick={() => go({ page: String(current + 1) })}
                  >
                    下一页
                  </button>
                </div>
              </div>
            </footer>
          ) : (
            <footer className="flex flex-wrap justify-end gap-3 items-center p-4 text-body-sm">
              <span className="mr-auto">
                共 {total} 条 · 更新于 {display(data.data?.meta.generatedAt)}
              </span>
              <select
                className="cdq-input"
                aria-label="每页数量"
                value={size}
                onChange={(e) => go({ pageSize: e.target.value })}
              >
                {[10, 20, 50, 100].map((v) => (
                  <option key={v} value={v}>
                    {v} 条 / 页
                  </option>
                ))}
              </select>
              <button
                className="button"
                disabled={current <= 1}
                onClick={() => go({ page: String(current - 1) })}
              >
                上一页
              </button>
              {current}
              <button
                className="button"
                disabled={current * size >= total}
                onClick={() => go({ page: String(current + 1) })}
              >
                下一页
              </button>
            </footer>
          )}
        </section>
      )}
      {drawer && (
        <Dialog drawer title={page.title + ' · 详情'} close={() => setDrawer(undefined)}>
          <Details row={drawerDetails} scope={scope} />
          {typeof deletionPreflight === 'object' && deletionPreflight !== null && (
            <section className="mt-5" aria-label="注销预检">
              <h3 className="font-title text-title-md">注销预检</h3>
              <Details row={deletionPreflight as Row} />
            </section>
          )}
          <div className="flex flex-wrap gap-2 mt-4">
            {showActions(scope, drawer)}
            {nativeTaskPage && (
              <Link
                className="button primary"
                href={nativeTaskPage.path + '?' + new URLSearchParams({ q: String(drawer.id) })}
              >
                查看来源记录
              </Link>
            )}
            {!nativeTaskPage && compactDashQueue && taskQueuePage && drawer.来源 === 'Admin 审批' && (
              <Link className="button primary" href={taskQueuePage.path}>
                前往待处理队列
              </Link>
            )}
            {differenceSettlements && (
              <Link
                className="button primary"
                href={
                  differenceSettlements.path + '?' + new URLSearchParams({ differenceId: String(drawer.id) })
                }
              >
                查看对应结算组
              </Link>
            )}
            {detail && (
              <Link
                className="button primary"
                href={user ? detail + drawer.id : withListState(detail + drawer.id)}
              >
                进入详情
              </Link>
            )}
            {drawerRootId && permitted.some((p) => p.id === 'ADMIN-USER-002') ? (
              <Link className="button" href={'/users/' + drawerRootId}>
                用户详情
              </Link>
            ) : null}
          </div>
        </Dialog>
      )}
      {action && (
        <ActionForm
          choice={action}
          close={() => setAction(undefined)}
          done={(message) => {
            setNotice(message)
            setSelected([])
            setAction(undefined)
          }}
        />
      )}
    </DesignPage>
  )
}
