'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { appPreviewPages, appTabs, type AppTab } from '@cundangqi/contracts'
import { AppShareCoversPanel } from './AppShareCovers'
import { MacClientConfigPanel } from './MacClientConfig'
import { PlatformBars, GrowthChart, GrowthOccupations } from './Metrics'
import { href, validParameter } from '@cundangqi/admin-permissions'
import { formatPlatform, formatUserStatus, type DesignProps, Icon, TableScroller } from './primitives'

type Row = Record<string, unknown>
const card = 'bg-surface border border-border rounded-lg p-5 flex flex-col gap-4 min-w-0'
const heading = 'font-title text-title-lg text-on-surface'
const muted = 'text-body-sm text-on-surface-variant'
const label = 'text-label-md font-label text-on-surface-variant'
const button =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-border bg-surface hover:bg-surface-container-low text-primary text-label-lg font-label whitespace-nowrap'
const platform: Record<string, [string, string]> = {
  mini_program: ['chat', '微信小程序'],
  wechat_miniprogram: ['chat', '微信小程序'],
  web: ['language', 'Web 用户端'],
  ios: ['phone_iphone', 'iOS App'],
  android: ['android', 'Android App'],
  admin: ['admin_panel_settings', '存档期 Admin'],
}

function text(v: unknown) {
  if (typeof v === 'boolean') return v ? '已开启' : '已关闭'
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '—'
}
function time(v: unknown) {
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) return '—'
  return new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

export function Notice({
  page,
  adminName,
  allowedPages,
}: Pick<DesignProps, 'page' | 'adminName' | 'allowedPages'>) {
  const platforms = allowedPages.find((p) => p.id === 'ADMIN-AG-002')
  switch (page.id) {
    case 'ADMIN-USER-008':
      return (
        <section className="p-4 rounded-lg bg-danger-container border border-danger text-on-danger-container flex items-center gap-3 text-body-sm">
          <Icon name="gavel" size={20} />
          <p>
            <strong>合规红线</strong>　禁止自动合并两个账户的财务流水与结算记录。原有财务账本保持独立。
          </p>
        </section>
      )
    case 'ADMIN-USER-009':
      return (
        <section className="p-4 rounded-lg bg-warning-container border border-warning text-on-warning-container flex items-center gap-3 text-body-sm">
          <Icon name="verified_user" size={20} />
          <p>
            <strong>双人复核规则</strong>　当前登录管理员为 {adminName}
            。由本人提交的禁用或恢复申请须由另一位具备权限的管理员复核。
          </p>
        </section>
      )
    case 'ADMIN-AG-001':
      return (
        <section className="bg-warning-container border border-warning rounded p-4 flex items-center gap-3 text-body-sm text-on-warning-container">
          <Icon name="verified" size={20} />
          <p className="flex-1">
            <strong>平台兼容认证提示</strong>
            　仅通过官方验证的平台可标记为已验证。开发中或待验证的平台尚未确认接入。
          </p>
          {platforms && (
            <Link prefetch={false} className={button} href={platforms.path}>
              查看适配矩阵
            </Link>
          )}
        </section>
      )
    default:
      return null
  }
}

function Health({ rows, allowedPages }: Pick<DesignProps, 'rows' | 'allowedPages'>) {
  const monitor = allowedPages.find((p) => p.id === 'ADMIN-SYS-007')
  return (
    <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {Object.entries({
        api: 'API 服务状态',
        postgres: '数据库状态',
        storage: '文件存储状态',
        login: '登录服务状态',
        queue: '后台任务状态',
        backup: '备份状态',
      }).map(([id, name]) => {
        const item = rows?.find((r) => r.id === id)
        return (
          <article key={id} className={card}>
            <div className="flex items-center justify-between gap-2">
              <h2 className={heading}>{name}</h2>
              <span className="bg-surface-container text-on-surface-variant px-2 py-0.5 rounded-full font-label text-label-sm">
                {item ? text(item.状态) : '暂无数据'}
              </span>
            </div>
            <div className={muted}>{item ? text(item.服务) : '尚无监测结果'}</div>
            <div className="flex justify-between pt-2 border-t border-border font-mono text-mono-sm text-on-surface-variant">
              <span>{time(item?.检测时间)}</span>
              {monitor && (
                <Link prefetch={false} className="text-primary" href={monitor.path}>
                  系统监控
                </Link>
              )}
            </div>
          </article>
        )
      })}
    </section>
  )
}

function FeatureRuleCard({ row, controls }: { row: Row; controls?: DesignProps['flagControls'] }) {
  const current = Number(row.灰度比例)
  const people = Number(row.白名单人数)
  const [draft, setDraft] = useState(current)
  const key = text(row.功能键)
  const state = current === 100 ? '已全量' : current > 0 ? '灰度中' : people > 0 ? '仅白名单' : '已关闭'
  return (
    <article className={card}>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="min-w-0">
          <h2 className={heading + ' break-all'}>{key}</h2>
          <div className={muted}>
            平台：{platform[text(row.应用)]?.[1] ?? text(row.应用)} · {text(row.环境)}
          </div>
        </div>
        <span className="bg-surface-container px-2 py-1 rounded-full text-label-sm">{state}</span>
      </div>
      <div className="flex items-center gap-3 text-body-sm">
        <span className={muted}>灰度比例：</span>
        <input
          className="min-w-0 flex-1 accent-primary"
          aria-label={'灰度比例 ' + key}
          type="range"
          min={0}
          max={100}
          value={draft}
          disabled={!controls?.rollout}
          onChange={(event) => setDraft(Number(event.currentTarget.value))}
        />
        <span className="font-mono tabular-nums">{draft}%</span>
      </div>
      <div className="flex justify-between flex-wrap gap-2 text-label-sm text-on-surface-variant border-t border-border pt-2">
        <span>
          已生效：{current}% · 白名单：{people} 人
        </span>
        <span>生效：{time(row.生效时间)}</span>
      </div>
      {(controls?.rollout || (controls?.rollback && row.可回滚 === true)) && (
        <div className="flex flex-wrap gap-2">
          {controls.rollout && (
            <button
              type="button"
              className="button"
              disabled={draft === current}
              onClick={() => controls.rollout?.(row, draft)}
            >
              申请调整
            </button>
          )}
          {controls.rollback && row.可回滚 === true && (
            <button type="button" className="button" onClick={() => controls.rollback?.(row)}>
              回滚灰度规则
            </button>
          )}
        </div>
      )}
    </article>
  )
}

function Products({
  page,
  rows = [],
  allowedPages,
  flagControls,
  maintenanceAction,
}: Pick<DesignProps, 'page' | 'rows' | 'allowedPages' | 'flagControls' | 'maintenanceAction'>) {
  const detail = allowedPages.find((p) => p.id === 'ADMIN-APP-002')
  const app = page.id === 'ADMIN-APP-001'
  if (page.id === 'ADMIN-APP-005')
    return (
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-label="灰度规则">
        {rows.map((row) => (
          <FeatureRuleCard key={text(row.规则版本)} row={row} controls={flagControls} />
        ))}
      </section>
    )
  const ordered = app
    ? [...rows].sort(
        (a, b) => Object.keys(platform).indexOf(text(a.id)) - Object.keys(platform).indexOf(text(b.id)),
      )
    : rows
  return (
    <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {ordered.map((row) => {
        const id = text(row.id)
        const channel = text(app ? row.id : row.应用)
        const symbol = platform[channel]
        const name = app ? text(row.应用名称) : (symbol?.[1] ?? channel) + '维护模式'
        const iconClass: Record<string, string> = {
          mini_program: 'bg-success-container text-on-success-container',
          web: 'bg-info-container text-primary',
          ios: 'bg-primary-light text-primary',
          android: 'bg-warning-container text-on-warning-container',
          admin: 'bg-surface-container text-on-surface',
        }
        const link = detail && validParameter(detail, id) && (
          <Link prefetch={false} className="text-label-md text-primary" href={href(detail, id)}>
            进入应用详情
          </Link>
        )
        if (app && channel === 'admin')
          return (
            <article
              key={id}
              className="bg-surface border border-border rounded-lg p-5 md:col-span-2 flex items-center gap-3 justify-between"
            >
              <span className="h-9 w-9 rounded flex items-center justify-center shrink-0 bg-surface-container text-on-surface">
                <Icon name="admin_panel_settings" size={22} />
              </span>
              <div className="flex-1">
                <h2 className="font-title text-title-md">{name}（独立管理端应用登记）</h2>
                <div className="font-mono text-mono-sm text-on-surface-variant">
                  app_id: {id} · 当前版本 {text(row.当前版本)} · 独立域名与权限边界
                </div>
              </div>
              {link}
            </article>
          )
        return (
          <article key={id} className={card}>
            <div className="flex items-center justify-between gap-3">
              <div className="flex gap-3 items-center min-w-0">
                {app && (
                  <span
                    className={
                      'h-9 w-9 rounded flex items-center justify-center shrink-0 ' + iconClass[channel]
                    }
                  >
                    <Icon name={symbol?.[0] ?? 'apps'} size={22} />
                  </span>
                )}
                <div className="min-w-0">
                  <h2 className={heading + ' truncate'} title={name}>
                    {name}
                  </h2>
                  <div className="text-mono-sm font-mono text-on-surface-variant">
                    {app ? 'app_id: ' + channel : '平台 · ' + channel + ' / ' + text(row.环境)}
                  </div>
                </div>
              </div>
              <span className="text-on-surface-variant bg-surface-container py-1 px-2 rounded-full text-label-sm whitespace-nowrap">
                {app ? (row.维护状态 ? '维护中' : '未开启维护') : text(row.状态)}
              </span>
            </div>
            {app ? (
              <div className="grid grid-cols-3 gap-3 text-body-sm pt-2 border-t border-border">
                {['当前版本', '最新版本', '最低版本'].map((k, i) => (
                  <div key={k}>
                    <div className={muted}>{['当前登记', '最新登记', '最低支持'][i]}</div>
                    <div className="font-mono text-mono-sm">{text(row[k])}</div>
                  </div>
                ))}
              </div>
            ) : (
              <>
                <div>
                  <div className={label}>维护公告文案</div>
                  <p className="mt-1 rounded bg-surface-container-low border border-border p-3 text-body-sm whitespace-pre-wrap break-words">
                    {text(row.公告)}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 text-body-sm">
                  <div>
                    <div className={muted}>预计恢复时间</div>
                    {time(row.预计恢复时间)}
                  </div>
                  <div>
                    <div className={muted}>允许已有会话继续访问</div>
                    {text(row.允许已有会话)}
                  </div>
                </div>
                {maintenanceAction && (
                  <div className="flex flex-wrap justify-end gap-2">
                    <button className="button" type="button" onClick={() => maintenanceAction(row, true)}>
                      {row.已维护 === true ? '申请调整维护策略' : '开启维护模式（需二次确认）'}
                    </button>
                    {row.已维护 === true && (
                      <button className="button" type="button" onClick={() => maintenanceAction(row, false)}>
                        申请结束维护
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
            {app && (
              <div className="flex items-center justify-between pt-2 border-t border-border">
                <span className={muted}>维护模式 · {text(row.维护状态)}</span>
                {link}
              </div>
            )}
          </article>
        )
      })}
    </section>
  )
}

function AgentSettings({ rows = [] }: { rows?: readonly Row[] }) {
  if (!rows.length)
    return (
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <article className={card}>
          <h2 className={heading}>全局接入与安全开关</h2>
          {[
            ['统一根身份强制校验（Root User ID）', '外部智能体授权需关联唯一内部 user_id'],
            ['紧急只读降级模式', '配置生效后限制写入类 Tool'],
            ['沙箱与生产环境隔离', '拒绝沙箱直连生产业务数据'],
          ].map(([name, note]) => (
            <div
              key={name}
              className="flex gap-2 items-center justify-between bg-surface-container-low rounded border border-border p-3"
            >
              <div>
                <p className="text-title-md font-title">{name}</p>
                <p className={muted}>{note}</p>
              </div>
              <span className="text-label-sm text-on-surface-variant whitespace-nowrap">暂无配置</span>
            </div>
          ))}
        </article>
        <article className={card}>
          <h2 className={heading}>限流熔断与密钥引用</h2>
          <label className="field">
            每秒请求上限（QPS）
            <input readOnly disabled placeholder="未登记" />
          </label>
          <label className="field">
            JWT 签名密钥托管引用
            <input readOnly disabled placeholder="未提供密钥引用" />
          </label>
          <p className={muted}>暂无生效记录。调整接入配置须经独立复核。</p>
        </article>
      </section>
    )
  return (
    <>
      {rows.map((row) => (
        <section key={text(row.id)} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <article className={card}>
            <h2 className={heading}>全局接入与安全开关 · {text(row.环境)}</h2>
            {[
              ['启用', '全局接入', '由统一身份与业务权限控制'],
              ['只读', '紧急只读降级模式', '开启后阻断写入类 Tool'],
            ].map(([key, name, note]) => (
              <div
                key={key}
                className="flex items-center justify-between p-3 rounded bg-surface-container-low border border-border"
              >
                <div>
                  <p className="font-title text-title-md">{name}</p>
                  <span className={muted}>{note}</span>
                </div>
                <span className="text-label-md">{text(row[key])}</span>
              </div>
            ))}
          </article>
          <article className={card}>
            <h2 className={heading}>限流熔断与密钥引用</h2>
            <div>
              <div className={label}>每秒上限 (req/s)</div>
              <div className="text-headline-md tabular-nums">{text(row.每秒上限)}</div>
            </div>
            <div className={muted}>此视图不显示密钥或长期令牌。</div>
          </article>
        </section>
      ))}
    </>
  )
}

function UserIdentities({ rows = [] }: { rows?: readonly Row[] }) {
  return (
    <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {['wechat_miniprogram', 'web', 'ios', 'android'].map((channel) => {
        const items = rows.filter((r) => r.平台 === channel)
        return (
          <article key={channel} className={card}>
            <div className="flex items-center justify-between">
              <h2 className={heading}>{platform[channel][1]}</h2>
              <span className="text-label-sm bg-surface-container text-on-surface-variant rounded-full px-2 py-0.5">
                本页 {items.length} 条
              </span>
            </div>
            <p className={muted}>
              本页已关联 Root ID · {new Set(items.map((item) => item['Root ID']).filter(Boolean)).size}
            </p>
          </article>
        )
      })}
    </section>
  )
}

function RecentUsers({
  recentUsers = [],
  allowedPages,
  channel,
}: Pick<DesignProps, 'recentUsers' | 'allowedPages' | 'channel'>) {
  const details = allowedPages.find((p) => p.id === 'ADMIN-USER-002')
  return (
    <article className="bg-surface border border-border rounded-lg overflow-hidden min-w-0">
      <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}>
          {channel ? `最新注册用户 · ${formatPlatform(channel)}` : '最新注册用户'}
        </h2>
        {channel && <span className={muted}>按首次注册端筛选</span>}
      </div>
      <TableScroller>
        <table className="w-full text-left whitespace-nowrap text-body-sm">
          <thead className="bg-surface-container-low text-on-surface-variant text-label-md">
            <tr>
              {['序号', '用户 ID', '姓名 / 艺名/昵称', '注册端', '状态', '操作'].map((x) => (
                <th key={x} className="px-4 py-3">
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {recentUsers.slice(0, 5).map((row, i) => {
              const userStatus = formatUserStatus(row.状态)
              return (
                <tr key={text(row.id)} className="hover:bg-surface-container-low">
                  <td className="px-4 py-3">{i + 1}</td>
                  <td className="font-mono px-4 py-3">
                    {details && validParameter(details, text(row.id)) ? (
                      <Link prefetch={false} className="text-primary hover:underline" href={href(details, text(row.id))}>
                        {text(row['Root ID'])}
                      </Link>
                    ) : (
                      text(row['Root ID'])
                    )}
                  </td>
                  <td className="px-4 py-3">{text(row.姓名 ?? row['艺名/昵称'] ?? row.艺名 ?? row.昵称)}</td>
                  <td className="px-4 py-3">{formatPlatform(row.首次注册渠道, '未知端')}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-label-sm ${userStatus.className}`}
                    >
                      {userStatus.label}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {details && validParameter(details, text(row.id)) && (
                      <Link prefetch={false} className="text-primary" href={href(details, text(row.id))}>
                        查看详情
                      </Link>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </TableScroller>
      {!recentUsers.length && (
        <div className={muted + ' p-6 text-center'}>{channel ? '该端暂无注册用户' : '暂无注册用户'}</div>
      )}
    </article>
  )
}

export function PagePanels(props: DesignProps) {
  switch (props.page.id) {
    case 'ADMIN-DASH-003':
      return <Health {...props} />
    case 'ADMIN-USER-003':
      return props.rows ? <UserIdentities rows={props.rows} /> : null
    case 'ADMIN-APP-001':
      return (
        <div className="flex flex-col gap-6">
          {props.rows?.length ? <Products {...props} /> : null}
          {props.macClientConfig && <MacClientConfigPanel {...props.macClientConfig} />}
        </div>
      )
    case 'ADMIN-APP-005':
    case 'ADMIN-APP-006':
      return props.rows?.length ? <Products {...props} /> : null
    case 'ADMIN-AG-011':
      return <AgentSettings rows={props.rows} />
    default:
      return null
  }
}

function groupRows(rows: readonly Row[], key: string, value: string) {
  const counts: Record<string, number> = Object.create(null)
  for (const row of rows) {
    const name = text(row[key])
    const count = Number(row[value])
    if (Number.isFinite(count)) counts[name] = (counts[name] ?? 0) + count
  }
  return counts
}

export function Results({
  page,
  children,
  allowedPages,
  recentUsers,
  rows = [],
  metrics = {},
  growth,
  channel,
}: DesignProps) {
  if (page.id === 'ADMIN-DASH-001' && recentUsers)
    return (
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="min-w-0 lg:col-span-7">
          <RecentUsers recentUsers={recentUsers} allowedPages={allowedPages} channel={channel} />
        </div>
        <div className="min-w-0 lg:col-span-5">{children}</div>
      </section>
    )
  if (page.id === 'ADMIN-DATA-001' && growth) {
    return (
      <>
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <GrowthChart trend={growth.trend} />
          <GrowthOccupations occupations={growth.occupations} population={Number(metrics.周期新增注册)} />
        </section>
        {children}
      </>
    )
  }
  if (page.id === 'ADMIN-AG-010') {
    const counts = Object.fromEntries(
      Object.entries(metrics)
        .filter(([name, value]) => name.startsWith('调用平台:') && typeof value === 'number')
        .map(([name, value]) => [name.slice('调用平台:'.length), Number(value)]),
    )
    return (
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <PlatformBars metrics={counts} labels={Object.keys(counts)} heading="AI 平台调用占比" />
        <div className="min-w-0">{children}</div>
      </section>
    )
  }
  if (page.id === 'ADMIN-DATA-003' || page.id === 'ADMIN-DATA-004') {
    const [title, key, value] =
      page.id === 'ADMIN-DATA-003'
        ? ['跨端组合分布（本页）', '平台组合', '去重人数']
        : ['档期状态分布（本页）', '状态', '档期数']
    const counts = groupRows(rows, key, value)
    return (
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <PlatformBars metrics={counts} labels={Object.keys(counts)} heading={title} />
        <div className="min-w-0">{children}</div>
      </section>
    )
  }
  if (page.id === 'ADMIN-AG-001') {
    const audit = allowedPages.find((p) => p.id === 'ADMIN-AG-009')
    return (
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 min-w-0">{children}</div>
        <div className="flex flex-col gap-6">
          <article className={card}>
            <h2 className={heading}>安全与风控态势</h2>
            {['统一根身份强制校验', 'OAuth PKCE 强制模式', '密钥托管引用检测', '写入类 Tool 限流阈值'].map(
              (name) => (
                <div
                  key={name}
                  className="flex justify-between items-center gap-2 p-3 rounded border border-border bg-surface-container-low text-body-sm"
                >
                  <span className={muted}>{name}</span>
                  <span>{text(metrics[name])}</span>
                </div>
              ),
            )}
          </article>
          <article className={card}>
            <div className="flex items-center justify-between">
              <h2 className={heading}>近期高风险告警</h2>
              {audit && (
                <Link prefetch={false} className="text-label-md text-primary" href={audit.path}>
                  查看日志
                </Link>
              )}
            </div>
            <p className={muted}>{metrics['近期高风险告警'] ?? '暂无监测数据'}</p>
          </article>
        </div>
      </section>
    )
  }
  return children
}

function Profile({ summary, role, actions }: DesignProps) {
  const name = text(summary?.姓名 ?? summary?.['艺名/昵称'] ?? summary?.昵称 ?? summary?.艺名 ?? summary?.['Root ID'] ?? '用户详情')
  const stageOrNick = summary?.['艺名/昵称'] ?? summary?.艺名
  const avatarSrc =
    typeof summary?.头像 === 'string' &&
    (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(summary.头像) ||
      /^https:\/\/\S+$/.test(summary.头像))
      ? summary.头像
      : null
  return (
    <>
      <section className="bg-surface border border-border rounded-lg px-4 py-3 flex flex-wrap items-center gap-2 font-label text-label-sm text-on-surface-variant">
        <Icon name="admin_panel_settings" size={16} />
        角色视角
        <span className="bg-surface-container-low text-body-sm rounded border border-border px-3 py-0.5">
          {role
            .replace(/^role_/, '')
            .replaceAll('_', ' ')
            .replace(/\b\w/g, (s) => s.toUpperCase())}
        </span>
        高风险操作需双人审批
      </section>
      <section className="bg-surface border border-border rounded-lg p-6">
        <div className="flex gap-4 items-center">
          {avatarSrc ? (
            <img
              src={avatarSrc}
              alt={name}
              referrerPolicy="no-referrer"
              className="h-16 w-16 shrink-0 rounded-full object-cover border border-border bg-surface-container-low"
            />
          ) : (
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-primary-light text-primary font-headline text-headline-lg">
              {Array.from(name)[0]}
            </span>
          )}
          <div className="flex flex-col min-w-0 gap-1.5">
            <div className="flex items-center flex-wrap gap-2.5">
              <h1 className="text-headline-lg font-headline break-words">{name}</h1>
              {stageOrNick != null && <span className={muted}>艺名/昵称 · {text(stageOrNick)}</span>}
              {summary?.头像来源 != null && <span className={muted}>头像来源 · {text(summary.头像来源)}</span>}
              <span
                className={`rounded-full px-2.5 py-0.5 text-label-sm ${formatUserStatus(summary?.状态).className}`}
              >
                {summary?.状态 === 'active' ? '账户正常' : formatUserStatus(summary?.状态).label}
              </span>
            </div>
            <div className={'flex gap-x-4 gap-y-1 flex-wrap ' + muted}>
              <span className="font-mono text-mono-sm text-on-surface">
                Root ID: {text(summary?.['Root ID'])}
              </span>
              <span>
                首次注册 · {platform[text(summary?.首次注册渠道)]?.[1] ?? text(summary?.首次注册渠道)} ·{' '}
                {time(summary?.注册时间)}
              </span>
              <span>已关联平台 · {text(summary?.已绑定平台数)}</span>
              <span>
                手机号 · {text(summary?.手机号绑定状态)} {text(summary?.手机号)}
              </span>
              <span>最近登录 · {time(summary?.最近登录时间)}</span>
            </div>
            {typeof summary?.id === 'string' && (
              <details className="font-mono text-mono-sm text-on-surface-variant">
                <summary className="cursor-pointer w-fit px-2 py-0.5 bg-surface-container-low border border-border rounded-full text-label-sm">
                  内部 UUID（默认折叠）
                </summary>
                <span className="break-all">{summary.id}</span>
              </details>
            )}
          </div>
        </div>
        {actions && <div className="mt-6 flex flex-wrap gap-2">{actions}</div>}
      </section>
    </>
  )
}

function Schedule({ rows = [], allowedPages, actions }: DesignProps) {
  const schedule = rows[0]
  const tasks = allowedPages.find((p) => p.id === 'ADMIN-BIZ-003')
  const events: Row[] = Array.isArray(schedule?.时间轴) ? schedule.时间轴 : []
  const payment = !!schedule && Object.hasOwn(schedule, '报价')
  return (
    <>
      <section className="bg-surface border border-border rounded-lg p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className={payment ? 'lg:col-span-2' : 'lg:col-span-3'}>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-headline text-headline-lg break-words">
              {text(schedule?.标题 ?? '档期详情')}
            </h1>
            {schedule && (
              <span className="px-2.5 py-0.5 text-label-sm rounded-full bg-surface-container text-on-surface-variant">
                {text(schedule.状态)}
              </span>
            )}
            {actions}
          </div>
          <dl className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-5">
            {[
              ['所属用户', text(schedule?.用户)],
              ['合作客户', text(schedule?.关联客户)],
              ['档期类型', text(schedule?.类型)],
              ['开始时间（上海）', time(schedule?.开始)],
              ['结束时间（上海）', time(schedule?.结束)],
              ['档期时区', text(schedule?.时区)],
            ].map(([name, value]) => (
              <div key={name}>
                <dt className={muted}>{name}</dt>
                <dd className="text-body-sm font-medium break-words mt-0.5">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        {payment && (
          <div className="bg-surface-container-low border border-border p-4 rounded-lg flex flex-col gap-2.5 text-body-sm">
            <h2 className="font-title text-title-md">收款摘要（{text(schedule.币种)}）</h2>
            <p className="flex justify-between gap-3">
              <span className={muted}>合作报价</span>
              <span className="font-mono text-mono-sm">{text(schedule.报价)}</span>
            </p>
            <p className="flex justify-between gap-3">
              <span className={muted}>结算状态</span>
              <span>{text(schedule.结算状态)}</span>
            </p>
            <span className={label + ' pt-2 border-t border-border'}>报价不计入实际到账</span>
          </div>
        )}
      </section>
      {schedule && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {tasks && (
            <article className={card}>
              <h2 className={heading}>关联待办</h2>
              <Link
                prefetch={false}
                href={{ pathname: tasks.path, query: { q: text(schedule.id) } }}
                className="text-primary text-label-lg"
              >
                查看该档期的关联待办
              </Link>
            </article>
          )}
          <article className={card}>
            <h2 className={heading}>状态历史</h2>
            <ul className="divide-y divide-border">
              {events.map((event, i) => (
                <li className="py-2 flex justify-between text-body-sm" key={i}>
                  {text(event.状态)}
                  <span className={muted}>{time(event.时间)}</span>
                </li>
              ))}
              {!events.length && <li className={muted}>暂无状态变化记录</li>}
            </ul>
          </article>
        </section>
      )}
    </>
  )
}

const appTabLabels: Record<AppTab, string> = {
  basic: '基本信息',
  versions: '版本信息',
  releases: '发布历史',
  config: '配置',
  maintenance: '维护状态',
  flags: '功能开关',
  sharing: '分享封面',
}
const appPreviewColumns = {
  versions: ['版本', '更新说明', '登记时间'],
  releases: ['版本', '操作', '上一版本', '人工登记时间', '复核单号'],
  maintenance: ['环境', '状态', '公告', '预计恢复时间', '允许已有会话'],
  flags: ['功能键', '环境', '灰度比例', '白名单人数', '状态'],
}
function appPreviewValue(column: string, value: unknown) {
  if (column.endsWith('时间')) return time(value)
  if (column === '灰度比例' && typeof value === 'number') return value + '%'
  if (column === '操作')
    return value === 'release' ? '登记发布' : value === 'rollback' ? '登记回滚' : text(value)
  return text(value)
}
function AppDetails({ rows = [], allowedPages, actions, appDetails }: DesignProps) {
  const app = rows[0]
  const tab = appDetails?.tab ?? 'basic'
  const activeTab = useRef<HTMLButtonElement>(null)
  const tabBar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const scrollToActive = () => {
      const bar = tabBar.current
      const button = activeTab.current
      if (!bar || !button) return
      const barRect = bar.getBoundingClientRect()
      const buttonRect = button.getBoundingClientRect()
      if (buttonRect.left < barRect.left) bar.scrollLeft -= barRect.left - buttonRect.left
      else if (buttonRect.right > barRect.right) bar.scrollLeft += buttonRect.right - barRect.right
    }
    const frame = requestAnimationFrame(scrollToActive)
    const observer = new ResizeObserver(scrollToActive)
    if (tabBar.current) observer.observe(tabBar.current)
    window.addEventListener('resize', scrollToActive)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', scrollToActive)
    }
  }, [tab])
  const section = Object.hasOwn(appPreviewPages, tab) ? (tab as keyof typeof appPreviewPages) : undefined
  const target = section && allowedPages.find((p) => p.id === appPreviewPages[section])
  const columns = section ? appPreviewColumns[section] : undefined
  const preview = appDetails?.preview
  const info = [
    [
      ['应用名称', app?.应用名称],
      ['AppID', app?.平台标识],
      ['API 基准端点', app?.端点],
    ],
    [
      ['当前登记版本', app?.当前版本],
      ['最低强制升级版本', app?.最低版本],
      ['负责人', app?.负责人],
    ],
  ]
  if (tab === 'config') {
    info[0] = [
      ['应用登记标识', app?.id],
      ['API 基准端点', app?.端点],
    ]
    info[1] = [['最低强制升级版本', app?.最低版本]]
  }
  return (
    <>
      <section className="bg-surface border border-border rounded-lg overflow-hidden">
        <h1 className="sr-only">应用详情 · {text(app?.应用名称)}</h1>
        <div
          ref={tabBar}
          className="px-4 pt-3 border-b border-border flex items-center gap-2 overflow-x-auto"
          role="group"
          aria-label="应用详情"
        >
          {appTabs.filter((key) => key !== 'sharing' || app?.id === 'mini_program').map((key) => {
            const disabled =
              Object.hasOwn(appPreviewPages, key) &&
              !allowedPages.some((p) => p.id === appPreviewPages[key as keyof typeof appPreviewPages])
            return (
              <button
                key={key}
                ref={key === tab ? activeTab : undefined}
                type="button"
                aria-pressed={key === tab}
                disabled={disabled}
                title={disabled ? '当前角色无此查看权限' : undefined}
                onClick={() => appDetails?.selectTab(key)}
                className={`px-3.5 py-2 border-b-2 font-label text-label-lg whitespace-nowrap disabled:opacity-50 ${key === tab ? 'border-primary text-primary' : 'border-transparent text-on-surface-variant hover:text-on-surface'}`}
              >
                {appTabLabels[key]}
              </button>
            )
          })}
        </div>
        {tab === 'sharing' && app?.id === 'mini_program' ? (
          <div className="p-4 md:p-6">
            <AppShareCoversPanel
              value={appDetails?.shareCovers?.value}
              pending={appDetails?.shareCovers?.pending ?? true}
              saving={appDetails?.shareCovers?.saving ?? false}
              canEdit={appDetails?.shareCovers?.canEdit ?? false}
              error={appDetails?.shareCovers?.error}
              onSave={appDetails?.shareCovers?.onSave ?? (async () => {})}
            />
          </div>
        ) : tab === 'basic' || tab === 'config' ? (
          <dl className="grid grid-cols-1 md:grid-cols-2 gap-6 p-6 text-body-sm">
            {info.map((group, index) => (
              <div className="flex flex-col gap-3 min-w-0" key={index}>
                {group.map(([name, value]) => (
                  <div key={text(name)} className="flex justify-between gap-4 py-2 border-b border-border">
                    <dt className={muted}>{text(name)}</dt>
                    <dd className="font-mono text-mono-sm break-all">{text(value)}</dd>
                  </div>
                ))}
              </div>
            ))}
          </dl>
        ) : (
          <div className="p-6 flex flex-col gap-3 text-body-sm" aria-busy={appDetails?.pending}>
            {columns && preview?.rows.length ? (
              <TableScroller>
                <table className="w-full border-collapse" aria-label={appTabLabels[tab]}>
                  <thead>
                    <tr className="bg-surface-container-low">
                      {columns.map((column) => (
                        <th scope="col" key={column} className="px-3 py-2 text-left whitespace-nowrap">
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {preview.rows.map((row) => (
                      <tr key={text(row.id)}>
                        {columns.map((column) => (
                          <td key={column} className="px-3 py-2 max-w-[520px] break-words">
                            {(section === 'flags' || section === 'maintenance') &&
                            column === '环境' &&
                            target &&
                            app &&
                            typeof row.环境 === 'string' ? (
                              <Link
                                className="text-primary underline"
                                prefetch={false}
                                href={{ pathname: target.path, query: { app: text(app.id), env: row.环境 } }}
                              >
                                {row.环境}
                              </Link>
                            ) : (
                              appPreviewValue(column, row[column])
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroller>
            ) : (
              <p className={muted}>
                {appDetails?.pending
                  ? '正在读取…'
                  : !target
                    ? '当前角色无此查看权限'
                    : preview
                      ? '暂无登记记录'
                      : '暂无法读取'}
              </p>
            )}
            {target && app && (
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  prefetch={false}
                  className={button}
                  href={{ pathname: target.path, query: { app: text(app.id) } }}
                >
                  查看{target.title}
                </Link>
                {!!preview?.total && (
                  <span className={muted}>
                    最近 {preview.rows.length} 条，共 {preview.total} 条
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </section>
      {tab !== 'sharing' && actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </>
  )
}

export function Detail(props: DesignProps) {
  if (props.page.id === 'ADMIN-OPS-002') {
    const row = props.rows?.[0]
    return (
      <Announcement
        key={JSON.stringify([row?.id, row?.标题, row?.状态, row?.公告内容, row?.应用, row?.生效时间])}
        {...props}
      />
    )
  }
  if (props.page.id === 'ADMIN-USER-002') return <Profile {...props} />
  if (props.page.id === 'ADMIN-BIZ-002') return <Schedule {...props} />
  return <AppDetails {...props} />
}

function Announcement({ rows, actions, onEditAnnouncement }: DesignProps) {
  const row = rows?.[0]
  const writable = Boolean(onEditAnnouncement && (!row || row.状态 === 'draft'))
  const date = row?.生效时间 ? new Date(String(row.生效时间)) : null
  const local =
    date && Number.isFinite(date.getTime())
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : ''
  return (
    <section className="bg-surface border border-border rounded-lg p-6 flex flex-col gap-5 mb-6">
      <header className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="font-headline text-headline-md text-on-surface">编辑公告内容与发布范围</h1>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </header>
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          if (!writable) return
          const values = new FormData(event.currentTarget)
          const start = String(values.get('start') ?? '')
          onEditAnnouncement?.({
            id: row?.id,
            标题: String(values.get('title')).trim(),
            公告内容: String(values.get('body')).trim(),
            应用: values.get('app') || undefined,
            生效时间: start ? new Date(start).toISOString() : undefined,
          })
        }}
      >
        <label className="field">
          公告标题 *
          <input
            name="title"
            autoComplete="off"
            defaultValue={String(row?.标题 ?? '')}
            required
            maxLength={100}
            disabled={!writable}
          />
        </label>
        <label className="field">
          公告正文 *
          <textarea
            name="body"
            rows={7}
            defaultValue={String(row?.公告内容 ?? '')}
            required
            maxLength={5000}
            disabled={!writable}
          />
        </label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="field">
            发布范围
            <select name="app" defaultValue={String(row?.应用 ?? '')} disabled={!writable}>
              <option value="">全部端（小程序 / Web / iOS / Android）</option>
              {['mini_program', 'web', 'ios', 'android', 'admin'].map((code) => (
                <option key={code} value={code}>
                  {platform[code][1]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            生效时间（本地时间）
            <input name="start" type="datetime-local" defaultValue={local} disabled={!writable} />
          </label>
        </div>
        <footer className="flex items-center flex-wrap justify-end gap-3 pt-4 border-t border-border">
          {writable ? (
            <>
              <button className="button" type="reset">
                重置
              </button>
              <button className="button primary" type="submit">
                核对草稿
              </button>
            </>
          ) : (
            <span className={muted}>当前公告仅供查看</span>
          )}
        </footer>
      </form>
    </section>
  )
}
