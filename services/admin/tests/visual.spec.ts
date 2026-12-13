import { expect, test } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { login, paths } from './browser'
import { readBaseline, saveBaseline } from '../scripts/design/cache.mjs'
import { capture, compare, output, references } from '../scripts/design/reference.mjs'

test('protected pages at both viewports match layout gates with prototype comparison', async ({
  browser,
  page,
}) => {
  test.setTimeout(600_000)
  const cache = readBaseline()
  const ref = cache ? null : await references(browser)
  const allPages = Object.entries(paths).filter(([id]) => !id.startsWith('ADMIN-AUTH-'))
  const focus = process.env.CDQ_VISUAL_PAGE_IDS?.split(',').filter(Boolean)
  if (focus && process.env.CDQ_ISOLATED_E2E !== '1') throw Error('Focused capture requires isolated E2E')
  const pages = focus ? allPages.filter(([id]) => focus.includes(id)) : allPages
  if (focus && (!focus.length || pages.length !== focus.length))
    throw Error('Expected nonempty, unique registered visual page IDs')
  const results = []
  try {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await login(page)
    expect(pages).toHaveLength(focus?.length ?? 66)
    for (const [id, path] of pages) {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(path)
      await page.locator('[data-ready]').first().waitFor()
      await expect(page.locator('main')).toHaveAttribute('data-page-id', id)
      await page.evaluate(() => document.fonts.ready)
      expect
        .soft(
          await page.evaluate(() =>
            Array.from(document.fonts).some(
              (face) => face.family.includes('Material Symbols') && face.status === 'loaded',
            ),
          ),
          id + ' icon font',
        )
        .toBe(true)
      const source = await ref?.load(id)
      for (const width of [1440, 1280]) {
        const before =
          source && ref
            ? await capture(ref.page, id, width, 'prototype')
            : (cache?.get(id + '-' + width) ?? null)
        const after = await capture(page, id, width, 'actual')
        const result = await compare(id, width, before, after)
        results.push(result)
        const key = id + ' @ ' + width
        expect.soft(result.actualLayout.overflow, key + ' horizontal overflow').toBe(0)
        expect.soft(result.actualLayout.sidebar?.[2], key + ' sidebar').toBe(240)
        expect.soft(result.actualLayout.top?.[3], key + ' topbar').toBe(64)
        expect
          .soft(result.actualLayout.main?.slice(0, 3), key + ' main frame')
          .toEqual(before?.layout.main?.slice(0, 3) ?? [240, 64, width - 240])
        expect.soft(result.actualLayout.title, key + ' title').not.toBeNull()
        if (before) {
          expect.soft(result.sourceLayout?.sidebar?.[2], key + ' reference sidebar').toBe(240)
          expect.soft(result.sourceLayout?.top?.[3], key + ' reference topbar').toBe(64)
        }
      }
    }
    expect(results.filter((r) => r.reference)).toHaveLength(
      focus ? pages.filter(([id]) => !id.startsWith('ADMIN-SYS-')).length * 2 : 114,
    )
    if (!cache && !focus) saveBaseline(results)
  } finally {
    await ref?.page.close()
    const report = process.env.CDQ_ISOLATED_E2E === '1' ? output : 'docs/evidence'
    mkdirSync(report, { recursive: true })
    writeFileSync(
      report + (focus ? '/visual-focused.json' : '/visual.json'),
      JSON.stringify(
        {
          root: output,
          reusedPrototype: !!cache,
          generatedAt: new Date().toISOString(),
          method:
            '1440/1280 x 900. Local Tailwind, fonts and logo. Prototype JS, remote images and requests blocked. Real test DB. Maximum RGB channel delta >24. No masks. Thumbnails show prototype, actual, differences. SYS actual only.',
          status: 'review_required',
          results,
        },
        null,
        2,
      ) + '\n',
    )
  }
})
