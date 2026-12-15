import { expect, type Page } from '@playwright/test'
import { pages, href } from '@cundangqi/admin-permissions'
import { totp } from '../apps/api/src/security/crypto'
import { mkdirSync } from 'node:fs'
const visualDir = process.env.CDQ_ISOLATED_E2E === '1' ? '.local/visual-e2e' : '.local/visual'
const fixture = () => JSON.parse(process.env.CDQ_E2E ?? '{}')
export const paths: Record<string, string> = Object.fromEntries(
  pages.map((p) => [p.id, fixture().ids ? href(p, fixture().ids[p.id]) : p.path]),
)
export async function captureAuth(page: Page, id: string) {
  mkdirSync(visualDir, { recursive: true })
  const form = page.locator('main form fieldset')
  if (await form.count()) await expect(form).toBeEnabled()
  await page.evaluate(() => document.fonts.ready)
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.locator('main')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: visualDir + '/ADMIN-AUTH-' + id + '-' + width + '-actual.png' })
  }
}
export async function login(page: Page, index = 0, screens = false) {
  const user = fixture().users[index]
  await page.goto('/look-login')
  if (screens) {
    mkdirSync(visualDir, { recursive: true })
    await captureAuth(page, '001')
  }
  await page.getByLabel('企业邮箱').fill(user.email)
  await page.getByLabel('密码', { exact: true }).fill(user.password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  if (user.role !== 'role_super_admin') {
    await page.waitForURL(/\/look-login\/mfa/, { timeout: 15000 })
    if (screens) await captureAuth(page, '002')
    await page.getByLabel('动态口令').fill(totp(user.totpSecret))
    await page.getByRole('button', { name: '验证并继续' }).click()
  }
  await expect(page.locator('[data-ready]')).toHaveAttribute('data-ready', 'ADMIN-DASH-001', {
    timeout: 15000,
  })
}
