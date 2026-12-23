import Link from 'next/link'
import { actions, roles } from '@cundangqi/admin-permissions'
import { Details, type Row } from './Actions'
import {
  formatModule,
  formatModuleDescription,
  permissionActionLabels,
  TableScroller,
} from './design'
const roleNames = [
  '超级管理员',
  '产品管理员',
  '运营专员',
  '客服支持',
  '财务审计员',
  '研发运维',
  '隐私合规审计员',
  '只读审计员',
]
const roleDescriptions: Record<string, string> = {
  role_super_admin: '拥有全平台全部模块权限，内置不可缩减',
  role_product_admin: '负责多端应用、版本发布、灰度开关、公告与 AI Hub',
  role_operations: '负责公告运营、消息模板、工单处理与用户分析',
  role_support: '负责用户查询、会话排查、工单响应与账户风险协助',
  role_finance_auditor: '负责财务总览、流水、收款、结算与对账差异复核',
  role_devops: '负责监控、备份、灰度维护、发布与 AI 连接运维',
  role_privacy_auditor: '负责隐私合规请求、注销审批、敏感调阅与审计导出',
  role_readonly_auditor: '仅具备授权页面的只读查阅权限，不可变更数据',
}
const title = (role: string) => roleNames[roles.findIndex((v) => v === role)] ?? role
export function Stats({ metrics }: { metrics?: Record<string, string | number> }) {
  if (!metrics) return null
  return (
    <section className="grid grid-cols-2 xl:grid-cols-4 gap-4">
      {Object.entries(metrics).map(([k, v]) => (
        <div className="cdq-list p-5" key={k}>
          <div className="text-body-sm text-on-surface-variant">{k}</div>
          <div className="mt-2 text-headline-md">{v}</div>
        </div>
      ))}
    </section>
  )
}
export function SystemDetail({
  section,
  rows,
  role,
  setRole,
  choose,
  link,
}: {
  section: string
  rows: Row[]
  role: string
  setRole: (role: string) => void
  choose: (row: Row) => void
  link: boolean
}) {
  if (section === 'SYS-002')
    return (
      <section className="cdq-list p-6" data-ready={section}>
        <h2 className="text-title-lg">管理员身份与访问范围</h2>
        {rows[0] ? (
          <Details row={rows[0]} />
        ) : (
          <p className="mt-3">
            使用「新增管理员」填写姓名、企业邮箱和角色。复核通过后，需独立完成密码和 MFA 登记。
          </p>
        )}
      </section>
    )
  if (section === 'SYS-003')
    return (
      <section className="grid md:grid-cols-2 xl:grid-cols-4 gap-4" data-ready={section}>
        {rows.map((r) => (
          <article className="cdq-list p-5" key={String(r.id)}>
            <h2 className="text-title-lg">{title(String(r.角色))}</h2>
            <div className="text-mono-sm text-on-surface-variant mt-1">{String(r.角色)}</div>
            <p className="text-body-sm text-on-surface-variant mt-2 min-h-[2.5rem]">
              {roleDescriptions[String(r.角色)] ?? '自定义管理员角色'}
            </p>
            <div className="text-body-sm mt-3 mb-2">
              {String(r.成员数)} 位成员 · {String(r.有效权限数)} 项权限
            </div>
            {link && (
              <Link className="text-primary text-label-lg" href={'/system/permissions?q=' + r.角色}>
                查看权限矩阵
              </Link>
            )}
          </article>
        ))}
      </section>
    )
  return (
    <section className="cdq-list cdq-matrix-table" data-ready={section}>
      <header className="flex flex-wrap p-5 gap-4 items-center justify-between">
        <div>
          <h2 className="text-title-lg">模块权限</h2>
          <p className="text-body-sm mt-1 text-on-surface-variant">
            权限收回和恢复均需另一位管理员审批。内置角色的权限上限不可扩大。「敏感调阅」指经审批后临时查看脱敏字段。
          </p>
        </div>
        <select
          className="cdq-input"
          aria-label="角色"
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          {roles.map((r) => (
            <option value={r} key={r}>
              {title(r)}
            </option>
          ))}
        </select>
      </header>
      <TableScroller>
        <table className="w-full">
          <thead>
            <tr>
              <th>序号</th>
              <th>功能模块 / 具体权限范围</th>
              {actions.map((k) => (
                <th key={k}>{permissionActionLabels[k] ?? k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows
              .filter((r) => r.角色 === role)
              .map((r, i) => {
                const mod = String(r.模块)
                const modName = formatModule(mod)
                const modDesc = formatModuleDescription(mod)
                return (
                  <tr key={String(r.id)}>
                    <td className="tabular-nums text-on-surface-variant">{i + 1}</td>
                    <td>
                      <div className="flex flex-col gap-0.5 py-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-on-surface">{modName}</span>
                          <span className="font-mono text-label-sm text-on-surface-variant bg-surface-container px-1.5 py-0.5 rounded">
                            {mod}
                          </span>
                        </div>
                        {modDesc && (
                          <span className="text-label-sm text-on-surface-variant">{modDesc}</span>
                        )}
                      </div>
                    </td>
                    {actions.map((a) => {
                      const permission = mod + ':' + a
                      const actLabel = permissionActionLabels[a] ?? a
                      const enabled = Boolean((r.授权矩阵 as Row)[a])
                      const fixed =
                        role === 'role_super_admin' ||
                        (!enabled && !(r.可恢复权限 as string[]).includes(permission))
                      const hint = fixed
                        ? role === 'role_super_admin'
                          ? `${modName} · ${actLabel}（${permission}）：超级管理员默认拥有，不可收回`
                          : `${modName} · ${actLabel}（${permission}）：超出内置角色上限，不可扩大`
                        : `${modName} · ${actLabel}（${permission}）：${enabled ? '已授权，点击申请收回' : '未授权，点击申请恢复'}`
                      return (
                        <td key={a} title={hint}>
                          <input
                            aria-label={`${modName} · ${actLabel}（${permission}）`}
                            type="checkbox"
                            checked={enabled}
                            disabled={fixed}
                            onChange={() => choose({ permission, role, enabled: !enabled })}
                          />
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
          </tbody>
        </table>
      </TableScroller>
    </section>
  )
}
