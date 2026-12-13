import Link from 'next/link'
import { actions, roles } from '@cundangqi/admin-permissions'
import { Details, type Row } from './Actions'
import { TableScroller } from './design'
const labels = {
  view: '查看',
  create: '创建',
  edit: '编辑',
  disable: '禁用',
  export: '导出',
  approve: '审批',
  decrypt_sensitive: '敏感调阅',
}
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
            <div className="text-body-sm mt-4 mb-2">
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
    <section className="cdq-list" data-ready={section}>
      <header className="flex p-5 gap-4 items-center justify-between">
        <div>
          <h2 className="text-title-lg">模块权限</h2>
          <p className="text-body-sm mt-1 text-on-surface-variant">
            权限收回和恢复均需另一位管理员审批。内置角色的权限上限不可扩大。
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
              <th>模块</th>
              {actions.map((k) => (
                <th key={k}>{labels[k]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows
              .filter((r) => r.角色 === role)
              .map((r, i) => (
                <tr key={String(r.id)}>
                  <td>{i + 1}</td>
                  <td>{String(r.模块)}</td>
                  {actions.map((a) => {
                    const permission = r.模块 + ':' + a
                    const enabled = Boolean((r.授权矩阵 as Row)[a])
                    const fixed =
                      role === 'role_super_admin' ||
                      (!enabled && !(r.可恢复权限 as string[]).includes(permission))
                    return (
                      <td key={a}>
                        <input
                          aria-label={permission}
                          type="checkbox"
                          checked={enabled}
                          disabled={fixed}
                          onChange={() => choose({ permission, role, enabled: !enabled })}
                        />
                      </td>
                    )
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </TableScroller>
    </section>
  )
}
