import type { ReactNode } from 'react'
import { display, type Row } from './Actions'
import { Icon } from './design'

const platforms: Record<string, string> = {
  wechat_miniprogram: '微信小程序',
  web: 'Web',
  ios: 'iOS',
  android: 'Android',
}
const states: Record<string, string> = {
  active: '已绑定',
  unbound: '未绑定',
  disabled: '已禁用',
  unlinked: '已解绑',
  revoked: '已撤销',
  pending_verification: '待验证',
  conflict: '身份冲突',
}
export function ProfileTab({
  profile,
  rows,
  tab,
  inspect,
  actions,
}: {
  profile: Row
  rows: Row[]
  tab: number
  inspect: (r: Row) => void
  actions: (r: Row) => ReactNode
}) {
  if (tab === 2)
    return (
      <div className="p-6">
        <h2 className="text-title-lg">平台账户</h2>
        <div className="mt-4 grid gap-4 grid-cols-2 xl:grid-cols-4">
          {rows.map((row) => (
            <article
              key={String(row.平台)}
              className="border border-border p-4 rounded-md flex flex-col gap-3 text-body-sm"
            >
              <div className="flex items-center justify-between">
                <strong>{platforms[String(row.平台)]}</strong>
                <span className="text-label-md text-on-surface-variant">
                  {states[String(row.绑定状态)] ?? display(row.绑定状态)}
                </span>
              </div>
              <span className="font-mono text-mono-sm">{display(row['平台账户 ID'])}</span>
              <p>首次关联　{display(row.首次关联)}</p>
              <p>最近登录　{display(row.最近登录)}</p>
              <p>关联设备　{display(row.设备数量)}</p>
              {row.id ? (
                <div className="flex flex-wrap gap-2">
                  <button className="text-primary" onClick={() => inspect(row)}>
                    身份详情
                  </button>
                  {actions(row)}
                </div>
              ) : null}
            </article>
          ))}
        </div>
        <h2 className="text-title-lg mt-6 mb-3">登录凭证</h2>
        {rows.find((r) => Array.isArray(r.根账户登录身份)) ? (
          (rows.find((r) => Array.isArray(r.根账户登录身份))!.根账户登录身份 as Row[]).map((item, i) => (
            <div key={i} className="flex gap-8 py-3 border-b border-border text-body-sm">
              {Object.entries(item).map(([k, v]) => (
                <span key={k}>
                  {k}　{display(v)}
                </span>
              ))}
            </div>
          ))
        ) : (
          <p className="text-body-sm text-on-surface-variant">暂无凭证记录</p>
        )}
      </div>
    )
  return (
    <div className="p-6">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-title-lg">基础资料与账户身份摘要</h2>
        <button className="text-primary text-label-lg" onClick={() => inspect(profile)}>
          查看账户详情
        </button>
      </div>
      <dl className="grid md:grid-cols-2 gap-x-10 mt-4 text-body-sm">
        {[
          '姓名',
          '艺名/昵称',
          '头像来源',
          'Root ID',
          '首次注册渠道',
          '手机号',
          '邮箱',
          '手机号绑定状态',
          '已验证身份数',
          '已绑定平台数',
          '最近登录平台',
          '注册时间',
          '最近登录时间',
        ].map((k) => (
          <div key={k} className="flex justify-between items-center py-3 border-b border-border">
            <dt className="text-on-surface-variant">{k}</dt>
            <dd>{platforms[String(profile[k])] ?? display(profile[k])}</dd>
          </div>
        ))}
      </dl>
      <div className="rounded-md bg-surface-container-low p-4 mt-5 grid gap-2 text-body-sm">
        <h3 className="flex items-center gap-2 font-semibold">
          <Icon name="lock" size={16} />
          敏感资料与身体数据
        </h3>
        <p>身高、体重、三围　••••</p>
        <span className="text-on-surface-variant">
          调阅须提供关联工单并通过独立审批。授权有效期 15 分钟，仅可查看一次。
        </span>
      </div>
    </div>
  )
}
