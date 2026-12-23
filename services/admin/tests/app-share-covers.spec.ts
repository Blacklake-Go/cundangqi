import { mkdirSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { login } from './browser'

test('App management menu exposes a third-level mini program cover editor', async ({ page }) => {
  await login(page)
  const nav = page.getByRole('navigation', { name: '主导航' })
  for (const name of ['App统一管理', '小程序管理', 'iOS管理', '安卓管理']) {
    await expect(nav.getByRole('link', { name, exact: true })).toBeVisible()
  }
  expect(await nav.getByRole('link', { name: '小程序管理' }).evaluate((node) => node.parentElement?.parentElement?.getAttribute('aria-label'))).toBe('App管理')
  await nav.getByRole('link', { name: '小程序管理', exact: true }).click()
  const coverLink = nav.getByRole('link', { name: '分享封面管理', exact: true })
  await expect(coverLink).toBeVisible()
  expect(await coverLink.evaluate((node) => node.parentElement?.parentElement?.getAttribute('aria-label'))).toBe('小程序管理页面')
  await coverLink.click()
  await expect(page.getByRole('heading', { name: '微信小程序分享封面' })).toBeVisible()

  const urls = page.getByLabel('HTTPS 图片地址')
  await expect(urls).toHaveCount(2)
  await urls.nth(0).fill('https://cdn.example.com/admin-friend.jpg')
  await urls.nth(1).fill('https://cdn.example.com/admin-moments.jpg')
  await page.getByLabel('变更原因').fill('浏览器封面配置验收')
  await page.getByRole('button', { name: '保存封面配置' }).click()
  await expect(page.getByText('分享封面配置已保存', { exact: true })).toBeVisible()
  await expect(urls.nth(0)).toHaveValue('https://cdn.example.com/admin-friend.jpg')
  await expect(urls.nth(1)).toHaveValue('https://cdn.example.com/admin-moments.jpg')

  mkdirSync('.local/visual-e2e', { recursive: true })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.screenshot({ path: '.local/visual-e2e/app-share-covers-1440.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('#sidebar')).toHaveCSS('width', '72px')
  await expect(page.getByRole('button', { name: '分享封面', exact: true })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.reload()
  await expect(page.getByRole('button', { name: '分享封面', exact: true })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: '.local/visual-e2e/app-share-covers-390.png', fullPage: true })
})
