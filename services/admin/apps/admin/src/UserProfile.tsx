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

const qqFieldLabels: Record<string, string> = {
  nickname: '昵称',
  gender: '性别',
  gender_type: '性别类型',
  province: '省份',
  city: '城市',
  year: '年份',
  constellation: '星座',
  figureurl: 'QQ空间头像 30×30',
  figureurl_1: 'QQ空间头像 50×50',
  figureurl_2: 'QQ空间头像 100×100',
  figureurl_qq_1: 'QQ头像 40×40',
  figureurl_qq_2: 'QQ头像 100×100',
  is_yellow_vip: '是否黄钻',
  yellow_vip_level: '黄钻等级',
  is_yellow_year_vip: '是否年费黄钻',
  is_lost: '数据缺失标记',
  ret: '返回码',
  msg: '返回信息',
}
const qqAvatarFields = new Set([
  'figureurl',
  'figureurl_1',
  'figureurl_2',
  'figureurl_qq_1',
  'figureurl_qq_2',
])

function QqProfileValue({ field, value }: { field: string; value: unknown }) {
  if (
    qqAvatarFields.has(field) &&
    typeof value === 'string' &&
    /^https?:\/\//i.test(value)
  ) {
    return (
      <a
        href={value}
        target="_blank"
        rel="noreferrer"
        className="text-primary underline break-all"
      >
        {value}
      </a>
    )
  }
  return <>{display(value)}</>
}

function QqProfileSection({ profile }: { profile: Row }) {
  const raw = profile['QQ资料']
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const entries = Object.entries(raw as Record<string, unknown>)
  if (!entries.length) return null
  return (
    <div className="rounded-md border border-border bg-surface-container-low p-4 mt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Icon name="badge" size={16} />
          QQ 资料（全部字段）
        </h3>
        <span className="text-body-sm text-on-surface-variant">
          同步时间　{display(profile['QQ资料更新时间'])}
        </span>
      </div>
      <dl className="grid md:grid-cols-2 gap-x-10 mt-3 text-body-sm">
        {entries.map(([key, value]) => (
          <div
            key={key}
            className="flex justify-between gap-4 py-2.5 border-b border-border"
          >
            <dt className="shrink-0 text-on-surface-variant">
              {qqFieldLabels[key] ?? key}
            </dt>
            <dd className="min-w-0 break-all text-right">
              <QqProfileValue field={key} value={value} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

const wechatFieldLabels: Record<string, string> = {
  nickname: '昵称',
  full_name: '姓名',
  stage_name: '艺名',
  avatar_source: '头像来源',
  avatar_media_type: '头像类型',
  avatar_url: '头像地址',
  gender: '性别',
  country: '国家',
  province: '省份',
  city: '城市',
  language: '语言',
  phone_masked: '手机号',
  phone_country_code: '手机区号',
  phone_watermark_appid: '手机号水印 AppID',
  phone_watermark_timestamp: '手机号水印时间',
  phone_verified: '手机号已验证',
  openid_bound: 'OpenID 已绑定',
  unionid_bound: 'UnionID 已绑定',
  auth_channel: '登录渠道',
}

function WechatProfileValue({ field, value }: { field: string; value: unknown }) {
  if (field === 'avatar_url' && typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) {
      return (
        <a
          href={value}
          target="_blank"
          rel="noreferrer"
          className="text-primary underline break-all"
        >
          {value}
        </a>
      )
    }
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) {
      return <img src={value} alt="微信头像" className="h-10 w-10 rounded-full object-cover" />
    }
  }
  return <>{display(value)}</>
}

function WechatProfileSection({ profile }: { profile: Row }) {
  const raw = profile['微信资料']
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const entries = Object.entries(raw as Record<string, unknown>)
  if (!entries.length) return null
  return (
    <div className="rounded-md border border-border bg-surface-container-low p-4 mt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Icon name="chat" size={16} />
          微信资料（全部字段）
        </h3>
        <span className="text-body-sm text-on-surface-variant">
          同步时间　{display(profile['微信资料更新时间'])}
        </span>
      </div>
      <dl className="grid md:grid-cols-2 gap-x-10 mt-3 text-body-sm">
        {entries.map(([key, value]) => (
          <div
            key={key}
            className="flex justify-between gap-4 py-2.5 border-b border-border"
          >
            <dt className="shrink-0 text-on-surface-variant">
              {wechatFieldLabels[key] ?? key}
            </dt>
            <dd className="min-w-0 break-all text-right">
              <WechatProfileValue field={key} value={value} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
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
      <QqProfileSection profile={profile} />
      <WechatProfileSection profile={profile} />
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
