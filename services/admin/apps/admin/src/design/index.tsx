'use client'

import Link from 'next/link'
import { useState } from 'react'
import { type DesignProps, Icon } from './primitives'
import { prototype } from './metadata'
import { Shell } from './Shell'
import { Dashboard, MetricCards } from './Metrics'
import { Detail, Notice, PagePanels, Results } from './Panels'

export { Icon, ThemeToggle, TableScroller, type DesignProps } from './primitives'
export { prototype } from './metadata'
export { Shell } from './Shell'

const defaultMain = 'flex-1 p-6 flex flex-col gap-6 max-w-[1600px] w-full mx-auto'

function DashboardControls({ onRefresh }: Pick<DesignProps, 'onRefresh'>) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <div
        role="group"
        aria-label="平台筛选"
        className="inline-flex items-center p-1 rounded bg-surface border border-border"
      >
        {['全部平台', '微信小程序', 'Web', 'iOS', 'Android'].map((name, i) => (
          <button
            key={name}
            type="button"
            disabled
            aria-pressed={i === 0}
            title="当前接口只提供跨端去重汇总"
            className={`px-3 py-1 rounded text-label-md font-label whitespace-nowrap ${i === 0 ? 'bg-primary text-on-primary' : 'text-on-surface-variant cursor-not-allowed'}`}
          >
            {name}
          </button>
        ))}
      </div>
      <select
        aria-label="统计时间范围"
        disabled
        className="px-3 py-1.5 rounded border border-border bg-surface text-body-sm text-on-surface cursor-not-allowed"
      >
        <option>统计周期：近 7 天</option>
      </select>
      <button
        type="button"
        onClick={onRefresh}
        disabled={!onRefresh}
        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-primary hover:bg-primary-hover text-on-primary transition-colors duration-state-change whitespace-nowrap"
      >
        <Icon name="refresh" />
        <span className="font-label text-label-lg">刷新数据</span>
      </button>
    </div>
  )
}

function Currency({
  rows = [],
  value,
  change,
}: {
  rows?: DesignProps['rows']
  value: string
  change: (currency: string) => void
}) {
  const currencies = Array.from(
    new Set([
      'CNY',
      ...rows.map((r) => r.id).filter((x): x is string => typeof x === 'string' && /^[A-Z]{3}$/.test(x)),
    ]),
  )
  return (
    <select
      aria-label="选择币种"
      value={value}
      onChange={(e) => change(e.currentTarget.value)}
      className="py-1.5 pl-3 rounded border border-border bg-surface text-body-sm text-on-surface"
    >
      {currencies.map((code) => (
        <option key={code} value={code}>
          币种：{code}
        </option>
      ))}
    </select>
  )
}

export function DesignPage(props: DesignProps) {
  const { page, allowedPages, actions, adminName, metrics, onRefresh, rows } = props
  const [currency, setCurrency] = useState('CNY')
  const spec = prototype(page.id)
  const dashboard = page.id === 'ADMIN-DASH-001'
  const finance = page.id === 'ADMIN-FIN-001'
  const selected = rows?.find((row) => row.id === currency)
  const values =
    finance && currency !== 'CNY'
      ? Object.fromEntries(
          Object.entries(selected ?? {}).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        )
      : metrics
  const day =
    dashboard &&
    Object.keys(metrics ?? {})
      .filter((k) => /^新增:\d{4}-\d{2}-\d{2}$/.test(k))
      .sort()
      .at(-1)
      ?.slice(3)
  const requests = page.id === 'ADMIN-USER-007' && allowedPages.find((p) => p.id === 'ADMIN-USER-006')
  const title = dashboard ? '欢迎回来，' + adminName : (spec?.title ?? page.title)
  const detail = ['ADMIN-USER-002', 'ADMIN-BIZ-002', 'ADMIN-APP-002', 'ADMIN-OPS-002'].includes(page.id)
  const topActions = page.id.startsWith('ADMIN-AG-') && page.id !== 'ADMIN-AG-001'
  return (
    <Shell {...props} actions={topActions ? actions : null}>
      <main className={(spec?.main ?? defaultMain) + ' min-w-0'} data-page-id={page.id}>
        {detail ? (
          <Detail {...props} />
        ) : (
          <section className={spec?.heading || 'flex flex-wrap items-center justify-between gap-4'}>
            <div className="flex flex-col gap-1">
              <div className="flex items-center flex-wrap gap-3">
                <h1 className="font-headline text-headline-lg text-on-surface break-words">{title}</h1>
                {dashboard && (
                  <span className="font-body text-body-sm text-on-surface-variant">
                    {day &&
                      new Date(day + 'T00:00:00+08:00').toLocaleDateString('zh-CN', {
                        timeZone: 'Asia/Shanghai',
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                        weekday: 'long',
                      }) + ' · '}
                    数据口径：跨端统一身份去重
                  </span>
                )}
              </div>
              {spec?.description && (
                <p
                  className={`font-body text-on-surface-variant ${dashboard ? 'text-body-md' : 'text-body-sm'}`}
                >
                  {page.id === 'ADMIN-DASH-002'
                    ? '汇总已接入的审批、合规请求、账号安全与财务事项，默认按提交时间排序。'
                    : page.id === 'ADMIN-USER-004'
                      ? props.nativeSessionRevocation
                        ? '查看用户在小程序、Web、iOS 与 Android 的会话。撤销后，访问和刷新令牌立即失效。'
                        : '查看用户在小程序、Web、iOS 与 Android 的会话，可撤销单个或该用户全部会话的续期授权。'
                      : spec.description}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {page.id === 'ADMIN-USER-001' && (
                <>
                  <button
                    type="button"
                    className="button"
                    onClick={props.onExport}
                    disabled={!props.onExport}
                    title={props.onExport ? '申请导出已选用户' : '请先勾选需导出的用户；需具备导出权限'}
                  >
                    <Icon name="download" />
                    导出用户
                  </button>
                  <button type="button" className="button primary" disabled title="企业导入服务未接入">
                    <Icon name="person_add" />
                    新增用户（仅内部导入）
                  </button>
                </>
              )}
              {page.id === 'ADMIN-DASH-002' && (
                <>
                  <button type="button" className="button" onClick={props.onReset} disabled={!props.onReset}>
                    重置筛选
                  </button>
                  <button type="button" className="button primary" onClick={onRefresh} disabled={!onRefresh}>
                    <Icon name="refresh" />
                    刷新队列
                  </button>
                </>
              )}
              {dashboard && <DashboardControls onRefresh={onRefresh} />}
              {finance && (
                <>
                  <select
                    disabled
                    className="cdq-input"
                    aria-label="结算平台"
                    title="当前口径仅支持全平台汇总"
                  >
                    <option>全部平台</option>
                  </select>
                  <Currency rows={rows} value={currency} change={setCurrency} />
                </>
              )}
              {requests && (
                <Link
                  href={requests.path}
                  prefetch={false}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-border bg-surface hover:bg-surface-container-low text-on-surface text-label-lg font-label whitespace-nowrap"
                >
                  <Icon name="file_download" />
                  用户数据请求 (UM-006)
                </Link>
              )}
              {!topActions && actions}
            </div>
          </section>
        )}
        <Notice {...props} />
        <MetricCards {...props} metrics={values} currency={currency} />
        {dashboard && <Dashboard metrics={metrics} />}
        <PagePanels {...props} />
        <Results {...props} />
      </main>
    </Shell>
  )
}
