import { expect, test, type Page, type Locator } from '@playwright/test'
import { login } from './browser'

type Row = Record<string, unknown>
const api = '/api/v1/admin'
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true })

// Only observe real requests initiated by the UI. A success notice alone never proves a mutation.
async function visit(page: Page, path: string) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === api + path && r.request().method() === 'GET'),
    page.goto(path),
  ])
  expect(response.status(), path).toBe(200)
  await expect(page.locator('[data-ready]')).toBeVisible()
  const result = await response.json()
  expect(result.meta.requestId).toBeTruthy()
  return result.data.rows as Row[]
}

async function rowAction(page: Page, text: string, label: string) {
  const row = page.locator('[data-ready] tbody tr').filter({ hasText: text })
  await button(row, '查看').click()
  await button(page.getByRole('dialog'), label).click()
}

async function submit(page: Page, command: string, reason: string, fields: Record<string, string> = {}) {
  const dialog = page.getByRole('dialog')
  for (const [key, value] of Object.entries({ ...fields, reason })) {
    const control = dialog.locator('[name="' + key + '"]')
    if (await control.evaluate((node) => node.tagName === 'SELECT')) await control.selectOption(value)
    else await control.fill(value)
  }
  await button(dialog, '下一步').click()
  await expect(dialog.getByText(/请复核目标、原因和影响范围/)).toBeVisible()
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === api + '/actions/' + command && r.request().method() === 'POST',
    ),
    dialog.getByRole('button', { name: /^确认/ }).click(),
  ])
  const result = await response.json()
  expect(response.status(), command + ' ' + (result.error?.code ?? '')).toBe(200)
  expect(result.meta.requestId).toBeTruthy()
  await expect(dialog).toHaveCount(0)
  return result.data as { id: string; status?: string }
}

async function approve(peer: Page, request: { id: string; status?: string }, reason: string) {
  expect(request.status).toBe('pending')
  await visit(peer, '/dashboard/tasks')
  const item = peer.getByText(reason, { exact: true }).locator('..')
  await button(item, '复核').click()
  await expect(peer.getByRole('dialog').locator('[name="id"]')).toHaveValue(request.id)
  const result = await submit(peer, 'decide', '另一管理员已经核查' + reason, { decision: 'approved' })
  expect(result).toMatchObject({ id: request.id, status: 'approved' })
  await expect(item).toHaveCount(0)
}

async function withReview(page: Page, index: number, run: (peer: Page) => Promise<void>) {
  test.setTimeout(150_000)
  await login(page, index)
  const peer = await page
    .context()
    .browser()!
    .newPage({ baseURL: new URL(page.url()).origin, locale: 'zh-CN' })
  try {
    await login(peer, index + 1)
    await run(peer)
  } finally {
    await peer.close()
  }
}

test('sessions filter by platform and revoke only the selected account with confirmation', async ({
  page,
}) => {
  const { sessionRoot, otherSessionRoot } = JSON.parse(process.env.CDQ_E2E!)
  const path = '/users/sessions'
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await login(page, 11)
  await visit(page, path)
  await expect(page.getByRole('heading', { level: 1, name: '登录会话管理' })).toBeVisible()
  await expect(page.getByText(/可撤销单个或该用户全部会话的续期授权/)).toBeVisible()
  const rows = page.locator('[data-ready] tbody tr')
  const forUser = rows.filter({ hasText: sessionRoot })
  const other = rows.filter({ hasText: otherSessionRoot })
  const all = button(page, '撤销选中用户全部会话')
  await expect(all).toBeDisabled()
  await expect(forUser.filter({ hasText: 'iOS App' }).getByText('已过期')).toBeVisible()
  await expect(forUser.filter({ hasText: 'iOS App' }).getByRole('button', { name: '撤销会话' })).toHaveCount(
    0,
  )
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.screenshot({ path: test.info().outputPath('session-list-' + width + '.png') })
  }
  const filter = page.getByLabel('登录平台', { exact: true })
  await filter.selectOption('web')
  await expect(page).toHaveURL(/channel=web$/)
  await expect(rows).toHaveCount(2)
  await expect(forUser.getByText('Windows / 1.2.3')).toBeVisible()
  await forUser.getByRole('checkbox').check()
  await other.getByRole('checkbox').check()
  await expect(all).toBeDisabled()
  await expect(page.getByText('撤销全部会话时，请只选择同一用户。')).toBeVisible()
  await other.getByRole('checkbox').uncheck()
  await button(forUser, '撤销会话').click()
  await submit(page, 'revoke', '隔离验收单会话撤销')
  await expect(forUser.getByText('已吊销')).toBeVisible()
  await forUser.getByRole('checkbox').check()
  await all.click()
  await expect(page.getByRole('dialog').locator('[name="id"]')).toHaveValue(sessionRoot)
  await submit(page, 'revoke-all', '隔离验收全端会话撤销')
  await expect(page.getByRole('status').getByText('已撤销 1 个会话的续期授权')).toBeVisible()
  await filter.selectOption('')
  await expect(forUser.filter({ hasText: '微信小程序' }).getByText('已吊销')).toBeVisible()
  await expect(forUser.filter({ hasText: 'iOS App' }).getByText('已过期')).toBeVisible()
  await expect(other.getByText('活跃中')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('session-revoked-1440.png') })
  expect(errors).toEqual([])

  const support = await page
    .context()
    .browser()!
    .newPage({ baseURL: new URL(page.url()).origin, locale: 'zh-CN' })
  try {
    await login(support, 12)
    await visit(support, path)
    await expect(support.getByText(otherSessionRoot, { exact: true })).toBeVisible()
    await expect(button(support, '撤销会话')).toHaveCount(0)
    await expect(button(support, '撤销选中用户全部会话')).toHaveCount(0)
  } finally {
    await support.close()
  }
})

test('user status and a financial adjustment only take effect after a second admin approves', async ({
  page,
}) => {
  await withReview(page, 3, async (peer) => {
    for (const [command, label, before, after] of [
      ['disable', '申请禁用', 'active', 'disabled'],
      ['restore', '申请恢复', 'disabled', 'active'],
    ]) {
      const reason = '账户双人复核' + command
      expect((await visit(page, '/users'))[0].状态).toBe(before)
      await rowAction(page, '回归用户', label)
      const request = await submit(page, command, reason)
      expect((await visit(page, '/users'))[0].状态).toBe(before)
      await visit(page, '/dashboard/tasks')
      const own = page.getByText(reason, { exact: true }).locator('..')
      await expect(button(own, '查看申请')).toBeVisible()
      await expect(button(own, '复核')).toHaveCount(0)
      await approve(peer, request, reason)
      expect((await visit(page, '/users'))[0].状态).toBe(after)
    }
    const security = '/users/security'
    const [risk] = await visit(page, security)
    await expect(page.getByRole('heading', { name: '安全事件时间线' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '近期账号禁用记录' })).toBeVisible()
    await expect(
      page.getByText('复核：另一管理员已经核查账户双人复核disable · 操作人：验收管理员 4'),
    ).toBeVisible()
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.screenshot({ path: test.info().outputPath('security-reviewed-' + width + '.png') })
    }
    const eventButton = page.getByRole('button', { name: /异常设备拦截.*查看/ })
    await eventButton.click()
    const drawer = page.getByRole('dialog')
    await button(drawer, '处理安全事件').click()
    await submit(page, 'resolve', '完成设备检查')
    expect((await visit(page, security)).find((item) => item.id === risk.id)?.状态).toBe('resolved')
    await eventButton.click()
    await expect(button(drawer, '处理安全事件')).toHaveCount(0)

    const settlements = '/finance/settlements'
    const reason = '核查超五百元待收差额'
    const [record] = await visit(page, settlements)
    expect(record).toMatchObject({ 待收金额: '1000.00', 已收金额: '0.00' })
    await rowAction(page, String(record.档期), '申请差额调整')
    const request = await submit(page, 'adjust', reason, { direction: 'deduction', amount: '501.25' })
    expect((await visit(page, settlements))[0].待收金额).toBe('1000.00')
    await approve(peer, request, reason)
    expect((await visit(page, settlements))[0]).toMatchObject({
      待收金额: '498.75',
      已确认差额调整: '501.25',
      已收金额: '0.00',
    })
    const [event] = await visit(page, '/finance/adjustments')
    expect(event).toMatchObject({ id: request.id, 状态: 'approved' })
    expect(event.发起人).not.toEqual(event.审核人)
    expect(await visit(page, '/finance/transactions')).toHaveLength(0)
  })
})

test('manual version metadata and a DEV rollout persist after review', async ({ page }) => {
  await withReview(page, 5, async (peer) => {
    await visit(page, '/apps/versions')
    await button(page, '登记版本').click()
    const version = '1.2.3'
    await submit(page, 'version', '登记测试版本', { app: 'web', version, notes: '仅本地测试' })
    expect((await visit(page, '/apps/versions'))[0].版本).toBe(version)
    await rowAction(page, version, '登记人工发布')
    const release = '仅记录人工发布元数据'
    const application = await submit(page, 'release', release)
    expect((await visit(page, '/apps/web'))[0].当前版本).toBeNull()
    await approve(peer, application, release)
    expect((await visit(page, '/apps/web'))[0].当前版本).toBe(version)
    const flags = '/apps/feature-flags'
    await visit(page, flags)
    await button(page, '配置功能开关').click()
    const reason = '仅限开发环境灰度'
    const request = await submit(page, 'flag', reason, {
      app: 'web',
      key: 'qa.rollout',
      env: 'DEV',
      percentage: '25',
    })
    expect(await visit(page, flags)).toHaveLength(0)
    await approve(peer, request, reason)
    expect((await visit(page, flags))[0]).toMatchObject({ 功能键: 'qa.rollout', 环境: 'DEV', 灰度比例: 25 })
    await visit(page, '/apps/maintenance')
    await page.getByLabel('环境筛选').selectOption('DEV')
    const webMaintenance = page.locator('article').filter({
      has: page.getByRole('heading', { name: 'Web 用户端维护模式' }),
    })
    await expect(webMaintenance.getByText('未设置', { exact: true })).toBeVisible()
    await button(webMaintenance, '开启维护模式（需二次确认）').click()
    await page.getByRole('dialog').locator('[name="allowExistingSessions"]').check()
    const maintReason = '登记 Web 开发维护窗口'
    const maintenance = await submit(page, 'maintenance', maintReason, {
      notice: '隔离验收维护公告',
      expectedRecoveryAt: '2027-01-13T12:00',
    })
    await expect(webMaintenance.getByText('未设置', { exact: true })).toBeVisible()
    await approve(peer, maintenance, maintReason)
    await page.reload()
    await expect(webMaintenance.getByText('维护中', { exact: true })).toBeVisible()
    await expect(webMaintenance.getByText('允许已有会话继续访问').locator('..')).toContainText('已开启')

    await visit(page, '/apps')
    const webCard = page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name: 'Web', exact: true }) })
    await expect(webCard.getByText('当前登记')).toBeVisible()
    await webCard.getByRole('link', { name: '进入应用详情' }).click()
    await expect(page).toHaveURL(/\/apps\/web$/)
    const tab = page.getByRole('group', { name: '应用详情' })
    await expect(page.getByText('当前登记版本', { exact: true })).toBeVisible()
    await button(tab, '配置').click()
    await expect(page.getByText('应用登记标识', { exact: true })).toBeVisible()
    await button(tab, '版本信息').click()
    await expect(
      page.getByRole('table', { name: '版本信息' }).getByText(version, { exact: true }),
    ).toBeVisible()
    await page.reload()
    await expect(page.getByRole('table', { name: '版本信息' }).getByText('仅本地测试')).toBeVisible()
    await button(tab, '发布历史').click()
    await expect(page.getByRole('table', { name: '发布历史' }).getByText('登记发布')).toBeVisible()
    await expect(page.locator('header').getByText('应用详情 · Web', { exact: true })).toBeVisible()
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.screenshot({ path: test.info().outputPath('app-release-' + width + '.png') })
    }
    await page.goBack()
    await expect(button(tab, '版本信息')).toHaveAttribute('aria-pressed', 'true')
    await button(tab, '维护状态').click()
    await expect(page.getByRole('table', { name: '维护状态' }).getByText('隔离验收维护公告')).toBeVisible()
    await page
      .getByRole('table', { name: '维护状态' })
      .getByRole('link', { name: 'DEV', exact: true })
      .click()
    await expect(page).toHaveURL(/\/apps\/maintenance\?app=web&env=DEV$/)
    await expect(webMaintenance.getByText('隔离验收维护公告', { exact: true })).toBeVisible()
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.screenshot({ path: test.info().outputPath('app-maintenance-' + width + '.png') })
    }
    await button(webMaintenance, '申请结束维护').click()
    const closing = '撤回 Web 开发维护窗口'
    const closed = await submit(page, 'maintenance', closing)
    await expect(webMaintenance.getByText('维护中', { exact: true })).toBeVisible()
    await approve(peer, closed, closing)
    await page.reload()
    await expect(webMaintenance.getByText('关闭', { exact: true })).toBeVisible()
    await page.goBack()
    await expect(button(tab, '维护状态')).toHaveAttribute('aria-pressed', 'true')

    await button(tab, '功能开关').click()
    await expect(
      page.getByRole('table', { name: '功能开关' }).getByText('25%', { exact: true }),
    ).toBeVisible()
    await page
      .getByRole('table', { name: '功能开关' })
      .getByRole('link', { name: 'DEV', exact: true })
      .click()
    await expect(page).toHaveURL(/\/apps\/feature-flags\?app=web&env=DEV$/)
    await expect(page.getByText('应用：web', { exact: true })).toBeVisible()
    const environment = page.getByLabel('环境筛选')
    await expect(environment).toHaveValue('DEV')
    await environment.selectOption('STAGING')
    await expect(page).toHaveURL(/app=web&env=STAGING$/)
    await expect(page.getByRole('region', { name: '灰度规则' })).toHaveCount(0)
    await page.reload()
    await expect(environment).toHaveValue('STAGING')
    await page.goBack()
    await expect(environment).toHaveValue('DEV')

    const card = page
      .getByRole('region', { name: '灰度规则' })
      .locator('article')
      .filter({ hasText: 'qa.rollout' })
    await expect(card.getByText(/已生效：25%/)).toBeVisible()
    const slider = card.getByRole('slider')
    await slider.press('End')
    await expect(slider).toHaveValue('100')
    await expect(card.getByText(/已生效：25%/)).toBeVisible()
    await button(card, '申请调整').click()
    const adjustReason = '从卡片申请灰度调整'
    const adjusted = await submit(page, 'flag.rollout', adjustReason)
    await expect(card.getByText(/已生效：25%/)).toBeVisible()
    await approve(peer, adjusted, adjustReason)
    await page.reload()
    await expect(card.getByText(/已生效：100%/)).toBeVisible()
    await button(card, '回滚灰度规则').click()
    const rollbackReason = '从卡片申请恢复灰度'
    const restored = await submit(page, 'flag.rollback', rollbackReason)
    await approve(peer, restored, rollbackReason)
    await page.reload()
    await expect(card.getByText(/已生效：25%/)).toBeVisible()
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.screenshot({ path: test.info().outputPath('app-rollout-' + width + '.png') })
    }
  })
})

test('announcement draft and publication remain separate, and new AI platforms stay pending verification', async ({
  page,
}) => {
  await withReview(page, 7, async (peer) => {
    const list = '/operations/announcements',
      title = '隔离验收公告'
    await visit(page, list)
    await page.getByRole('link', { name: '新建公告', exact: true }).click()
    await expect(page).toHaveURL(list + '/new')
    await button(page, '新建公告').click()
    const draft = await submit(page, 'announcement', '创建隔离库草稿', {
      title,
      body: '本测试不发送外部消息',
      app: 'web',
    })
    const status = async () => (await visit(page, list)).find((row) => row.id === draft.id)?.状态
    expect(await status()).toBe('draft')
    await rowAction(page, title, '发布公告')
    const reason = '核对公告内容和目标端'
    const publication = await submit(page, 'publish', reason)
    expect(await status()).toBe('draft')
    await approve(peer, publication, reason)
    expect(await status()).toBe('published')
    const platforms = '/agent-hub/platforms'
    await visit(page, platforms)
    await button(page, '新增平台').click()
    const name = '本地待验证平台'
    const created = await submit(page, 'platform', '核查平台接入状态', { name })
    await expect(page.getByText('平台已登记，待验证', { exact: true })).toBeVisible()
    expect((await visit(page, platforms)).find((row) => row.id === created.id)).toMatchObject({
      平台: name,
      状态: 'pending',
    })
  })
})

test('a verified merger preserves the target and a deletion enters a 15-day cooling-off period', async ({
  page,
}) => {
  await withReview(page, 9, async (peer) => {
    const merge = '/users/merge-approvals'
    const [pair] = await visit(page, merge)
    expect(pair).toMatchObject({ 状态: 'pending', 源流水数: 0 })
    await rowAction(page, String(pair.源账户), '申请身份合并')
    const mergeReason = '独立核验源与目标账户'
    const application = await submit(page, 'merge', mergeReason)
    expect((await visit(page, merge))[0].状态).toBe('pending')
    await approve(peer, application, mergeReason)
    expect((await visit(page, merge))[0].状态).toBe('merged')
    const active = await visit(page, '/users')
    expect(active.some((row) => row['Root ID'] === pair.源账户)).toBe(false)
    expect(active.some((row) => row['Root ID'] === pair.目标账户 && row.状态 === 'active')).toBe(true)
    const deletion = '/users/deletion-approvals'
    const [item] = await visit(page, deletion)
    expect(item.状态).toBe('pending')
    await rowAction(page, String(item['Root ID']), '申请注销复核')
    const reason = '核实本人确认与无在途账务'
    const review = await submit(page, 'delete', reason)
    expect((await visit(page, deletion))[0].冷静期截止).toBeNull()
    await approve(peer, review, reason)
    const [result] = await visit(page, deletion)
    expect(result.状态).toBe('cooldown')
    const days = (Date.parse(String(result.冷静期截止)) - Date.now()) / 86400000
    expect(days).toBeGreaterThan(14.99)
    expect(days).toBeLessThanOrEqual(15)
    expect(
      (await visit(page, '/users')).some(
        (row) => row['Root ID'] === item['Root ID'] && row.状态 === 'deleting',
      ),
    ).toBe(true)
  })
})
