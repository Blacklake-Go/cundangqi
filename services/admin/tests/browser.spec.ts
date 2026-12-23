import { test, expect } from '@playwright/test'
import { login, paths, captureAuth } from './browser'
test('protected page, MFA, nine tabs, URL state, light/dark, 404', async ({ page }) => {
  await page.goto('/users')
  await expect(page).toHaveURL(/\/look-login\?/)
  await login(page, 2, true)
  await page.goto('/users')
  await page.locator('[data-ready]').waitFor()
  await page.getByRole('searchbox').fill('回归')
  await page.getByRole('button', { name: '搜索', exact: true }).last().click()
  await expect(page).toHaveURL(/q=/)
  await page.getByRole('combobox', { name: '首次注册端' }).selectOption('web')
  await expect(page.getByText('暂无数据')).toBeVisible()
  await page.getByRole('combobox', { name: '首次注册端' }).selectOption('wechat_miniprogram')
  await page.getByText('回归用户', { exact: true }).first().click()
  await expect.poll(() => new URL(page.url()).pathname).toBe(paths['ADMIN-USER-002'])
  expect(new URL(page.url()).searchParams.get('from')).toContain('q=')
  await page.reload()
  const tabs = page.getByRole('navigation', { name: '用户详情标签' }).getByRole('button')
  await expect(tabs).toHaveCount(9)
  for (let i = 0; i < 9; i++) {
    await tabs.nth(i).click()
    await expect(page).toHaveURL(new RegExp('tab=' + (i + 1)))
    await page.locator('[data-ready]').waitFor()
  }
  const back = page.getByRole('link', { name: /返回.*用户/ }).first()
  await expect(back).toHaveAttribute('href', /\/users\?q=/)
  await back.click()
  await expect(page.getByRole('searchbox')).toHaveValue('回归')
  await page.goto('/finance/settlements')
  const settlement = page.locator('tbody tr').first()
  await expect(settlement.getByText('待收款', { exact: true })).toBeVisible()
  await expect(settlement.getByText('¥1,000.00', { exact: true }).first()).toBeVisible()
  await page.goto('/users/data-requests')
  await expect(page.getByRole('button', { name: '数据删除处理', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '账号注销申请', exact: true }).click()
  await expect(page).toHaveURL(/requestKind=deletion/)
  await expect(page.getByRole('button', { name: '账号注销申请', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.goto('/agent-hub/analytics')
  await page.getByRole('combobox', { name: '统计周期' }).selectOption('30d')
  await expect(page.getByText('30日总调用次数', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '高频调用 Tool TOP 5' })).toBeVisible()
  await page.goto('/dashboard')
  await page.getByRole('button', { name: /深色/ }).first().click()
  await page.goto('/users')
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.goto('/reset-password')
  await expect(page.locator('label.field').first()).toHaveCSS('color', 'rgb(232, 234, 242)')
  await captureAuth(page, '003')
  await page.goto('/users/invalid')
  await expect(page.getByRole('heading', { name: /404/ })).toBeVisible()
  await page.goto('/404')
  await captureAuth(page, '005')
})
test('support does not see protected finance controls', async ({ page }) => {
  await login(page, 1, true)
  await page.goto('/finance')
  await expect(page).toHaveURL(/\/403/)
  await expect(page.getByText(/finance:view/)).toBeVisible()
  await captureAuth(page, '004')
  await page.goto('/users/security')
  await page.getByRole('button', { name: /异常设备拦截.*查看/ }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('button', { name: '处理安全事件' })).toHaveCount(0)
})
test('super admin changes password from the console and signs in again without an MFA prompt', async ({ page }) => {
  await login(page, 15)
  const credentials = JSON.parse(process.env.CDQ_E2E!).users[15]
  const passphrase = 'mango123'
  await page.getByRole('link', { name: '修改密码' }).click()
  await expect(page.getByRole('heading', { name: '修改密码' })).toBeVisible()
  await expect(page.getByLabel('新密码')).toHaveAttribute('minlength', '8')
  await captureAuth(page, 'password-change')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: '保存新密码' })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('password-change-390.png') })
  await page.getByLabel('当前密码').fill(credentials.password)
  await page.getByLabel('新密码').fill(passphrase)
  await page.getByRole('button', { name: '保存新密码' }).click()
  await expect(page.getByRole('status')).toHaveText('密码已更新，请重新登录。')
  await page.getByLabel('企业邮箱').fill(credentials.email)
  await page.getByLabel('密码', { exact: true }).fill(passphrase)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-DASH-001')
  await page.goto('/reset-password')
  await expect(page.getByLabel('新密码')).toHaveAttribute('minlength', '8')
  await expect(page.getByText('至少 8 个字符，可以使用一句好记的短语。')).toBeVisible()
  await captureAuth(page, 'reset-password-policy')
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('reset-password-policy-390.png') })
})

test('sign-in accepts silent autofill and offers the browser saving only after a valid password login', async ({ page }) => {
  const credentials = JSON.parse(process.env.CDQ_E2E!).users[0]
  const saves: Array<{ id: string; matchesForm: boolean }> = []
  await page.exposeFunction('observePasswordSave', (id: string, matchesForm: boolean) => saves.push({ id, matchesForm }))
  await page.addInitScript(() => {
    Object.defineProperty(window, 'PasswordCredential', {
      configurable: true,
      value: class {
        constructor(public data: { id: string; password: string }) {}
      },
    })
    Object.defineProperty(navigator.credentials, 'store', {
      configurable: true,
      value: async ({ data }: { data: { id: string; password: string } }) => {
        await Reflect.get(window, 'observePasswordSave')(
          data.id,
          data.password === document.querySelector<HTMLInputElement>('#admin-password')?.value,
        )
      },
    })
  })
  await page.goto('/look-login')
  const loginButton = page.getByRole('button', { name: '登录', exact: true })
  await expect(loginButton).toBeEnabled()
  const fillSilently = (password: string) => page.evaluate(({ email, password }) => {
    document.querySelector<HTMLInputElement>('#admin-email')!.value = email
    document.querySelector<HTMLInputElement>('#admin-password')!.value = password
  }, { email: credentials.email, password })
  await fillSilently('invalid test password')
  await loginButton.click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(saves).toEqual([])
  await fillSilently(credentials.password)
  await loginButton.click()
  await expect(page).toHaveURL(/\/dashboard$/)
  expect(saves).toEqual([{ id: credentials.email, matchesForm: true }])
})

test('growth period changes the database rollup while table filters and reload preserve the period', async ({
  page,
}) => {
  await login(page, 10)
  await page.goto('/analytics/growth')
  await expect(page.getByRole('heading', { name: '职业身份分布（新注册）' })).toBeVisible()
  await expect(page.getByText('主持人', { exact: true })).toBeVisible()
  await expect(page.locator('[data-growth-day]')).toHaveCount(30)
  const response = page.waitForResponse(
    (r) => r.ok() && r.url().includes('/api/v1/admin/analytics/growth?period=90d'),
  )
  await page.getByRole('button', { name: '近 90 日' }).click()
  const body = await (await response).json()
  expect(body.data.growth.trend).toHaveLength(90)
  expect(body.data.growth.trend).toContainEqual(
    expect.objectContaining({ miniProgram: 1, web: 1, mobile: 1 }),
  )
  await expect(page.locator('[data-growth-day]')).toHaveCount(90)
  await page.getByRole('button', { name: '近 7 日' }).click()
  await expect(page.locator('[data-growth-day]')).toHaveCount(7)
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  const filtered = page.waitForResponse((r) => {
    const url = new URL(r.url())
    return (
      r.ok() && url.pathname.endsWith('/analytics/growth') && url.searchParams.get('status') === 'Web 用户端'
    )
  })
  await page.getByRole('combobox', { name: '首触平台' }).selectOption('Web 用户端')
  expect((await (await filtered).json()).data.rows).toMatchObject([{ 首触平台: 'Web 用户端', 新增注册: 1 }])
  const table = page.locator('[data-ready="ADMIN-DATA-001"]').getByRole('table')
  await expect(table.getByRole('cell', { name: 'Web 用户端' })).toBeVisible()
  await expect(table.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('[data-growth-day]')).toHaveCount(7)
  await page.reload()
  await expect(page.getByRole('button', { name: '近 7 日' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('combobox', { name: '首触平台' })).toHaveValue('Web 用户端')
  await expect(page.getByRole('button', { name: '导出增长报表' })).toBeDisabled()
})

test('credential forms stay disabled until client scripts load and use POST as the HTML fallback', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
  try {
    const page = await context.newPage()
    await page.goto('/look-login')
    await expect(page.locator('form')).toHaveAttribute('method', 'post')
    await expect(page.getByLabel('企业邮箱')).toBeDisabled()
    await expect(page.getByLabel('密码', { exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeDisabled()

    await page.goto('/reset-password')
    await expect(page.locator('form')).toHaveAttribute('method', 'post')
    await expect(page.getByLabel('新密码')).toBeDisabled()
    await expect(page.getByLabel('邮箱验证码')).toBeDisabled()
    await expect(page.getByRole('button', { name: '发送验证码' })).toBeDisabled()
  } finally {
    await context.close()
  }
})

test('single user detail renders all QQ and WeChat profile fields', async ({ page }) => {
  await login(page, 2)
  const qqProfile = {
    ret: 0,
    msg: '',
    is_lost: 0,
    nickname: 'QQ 展示用户',
    figureurl_qq_1: 'http://q.qlogo.cn/qqapp/123/avatar/40',
    figureurl_qq_2: 'https://q.qlogo.cn/qqapp/123/avatar/100',
    gender: '男',
    gender_type: 2,
    province: '北京',
    city: '海淀',
    year: '2000',
    constellation: '水瓶座',
    is_yellow_vip: 1,
    yellow_vip_level: 5,
    is_yellow_year_vip: 1,
  }
  const wechatProfile = {
    openid_bound: true,
    unionid_bound: true,
    auth_channel: 'wechat_miniprogram',
    nickname: '微信展示用户',
    avatar_source: 'third_party_wechat',
    avatar_media_type: 'data_url',
    gender: 1,
    country: '中国',
    province: '上海',
    city: '上海',
    language: 'zh_CN',
    phone_masked: '+86 138****8000',
    phone_country_code: '86',
    phone_watermark_appid: 'wx-demo',
    phone_watermark_timestamp: 1765000000,
    phone_verified: true,
  }
  await page.route(
    /\/api\/v1\/admin\/users\/[^/?]+(\?.*)?$/,
    async (route) => {
      const url = new URL(route.request().url())
      if (
        !/^\/api\/v1\/admin\/users\/[^/]+\/?$/.test(url.pathname) ||
        (url.searchParams.get('tab') ?? '1') !== '1'
      ) {
        await route.continue()
        return
      }
      const response = await route.fetch()
      const payload = await response.json()
      console.log('ADMIN_USER_RESPONSE_KEYS', Object.keys(payload ?? {}), Object.keys(payload?.data ?? {}))
      const row = payload?.data?.rows?.[0]
      if (row) {
        row['QQ资料'] = qqProfile
        row['QQ资料更新时间'] = '2026-12-15T07:00:00.000Z'
        row['微信资料'] = wechatProfile
        row['微信资料更新时间'] = '2026-12-15T07:00:00.000Z'
      }
      await route.fulfill({ response, json: payload })
    },
  )
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/admin/users/')) {
      console.log('ADMIN_USER_REQUEST', request.url())
    }
  })
  await page.goto(paths['ADMIN-USER-002'])
  await page.locator('[data-ready]').waitFor()
  await expect(page.getByRole('heading', { name: 'QQ 资料（全部字段）' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '微信资料（全部字段）' })).toBeVisible()
  await expect(page.getByText('QQ 展示用户', { exact: true })).toBeVisible()
  await expect(page.getByText('水瓶座', { exact: true })).toBeVisible()
  await expect(page.getByText('黄钻等级', { exact: true })).toBeVisible()
  await expect(page.getByText('微信展示用户', { exact: true })).toBeVisible()
  await expect(page.getByText('UnionID 已绑定', { exact: true })).toBeVisible()
  await expect(page.getByText('手机号水印 AppID', { exact: true })).toBeVisible()
  await expect(page.getByText('手机区号', { exact: true })).toBeVisible()
  await expect(page.getByText('wx-demo', { exact: true })).toBeVisible()
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true)
  await page.screenshot({ path: '.local/visual/USER-DETAIL-002-qq-wechat.png' })
})
