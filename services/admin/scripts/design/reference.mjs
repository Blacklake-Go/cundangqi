import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const admin = resolve('apps/admin')
const fromAdmin = createRequire(join(admin, 'package.json'))
const sharp = createRequire(fromAdmin.resolve('next/package.json'))('sharp')
const zip = resolve('design-source/stitch_cundangqi_admin_console.zip')
const index = JSON.parse(readFileSync('packages/admin-permissions/src/routes.json', 'utf8'))
const theme = fromAdmin('./src/design/tailwind.cjs')
const files = new Map()
const origin = 'https://stitch.invalid'
export const output = process.env.CDQ_ISOLATED_E2E === '1' ? '.local/visual-e2e' : '.local/visual'

function localFonts(folder, file) {
  const dir = join(admin, 'node_modules', folder)
  return readFileSync(join(dir, file), 'utf8').replace(/url\(([^)]*)\)/g, (_, ref) => {
    ref = ref.replace(/^['"]|['"]$/g, '')
    const url = origin + '/fonts/' + folder + '/' + ref.replace(/^\.\//, '')
    files.set(url, join(dir, ref))
    return 'url(' + url + ')'
  })
}

export async function references(browser) {
  mkdirSync(output, { recursive: true })
  const byId = new Map()
  const fonts =
    ['afacad-flux', 'instrument-sans', 'source-code-pro']
      .map((name) => localFonts('@fontsource-variable/' + name, 'index.css'))
      .join('\n') + localFonts('material-symbols', 'outlined.css')
  const classes = new Set()
  for (const { id, source } of index) {
    if (!source) continue
    if (!/^admin_[a-z0-9_]+\/code\.html$/.test(source)) throw new Error('Invalid prototype path')
    const raw = execFileSync('unzip', ['-p', zip, 'stitch_cundangqi_admin_console/' + source], {
      encoding: 'utf8',
    })
    const markup = raw
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<link\b[^>]*>/gi, '')
      .replace(/<img\b[^>]*>/gi, (tag) =>
        tag.includes('Logo') ? tag.replace(/src="[^"]*"/, 'src="/logo.png"') : tag.replace(/src="[^"]*"/, ''),
      )
    for (const attr of markup.matchAll(/class="([^"]*)"/g))
      for (const cls of attr[1].split(/\s+/)) classes.add(cls)
    byId.set('/' + id, markup)
  }
  const css = await fromAdmin('postcss')([
    fromAdmin('tailwindcss')({ ...theme, content: [{ raw: [...classes].join(' ') }] }),
  ]).process('@tailwind base; @tailwind components; @tailwind utilities;', { from: undefined })
  if (!css.css.includes('text-headline-lg') || byId.size !== 57)
    throw new Error('Incomplete local CSS or source pages')
  const page = await browser.newPage({
    serviceWorkers: 'block',
    javaScriptEnabled: false,
    colorScheme: 'light',
    deviceScaleFactor: 1,
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (files.has(url.href)) return route.fulfill({ path: files.get(url.href), contentType: 'font/woff2' })
    if (url.pathname === '/logo.png') return route.fulfill({ path: join(admin, 'src/design/logo.png') })
    const html = byId.get(url.pathname)
    if (!html) return route.abort()
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      headers: {
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:",
      },
      body: html.replace('<head>', '<head><style>' + fonts + '\n' + css.css + '</style>'),
    })
  })
  return {
    page,
    async load(id) {
      if (!byId.has('/' + id)) return false
      await page.goto(origin + '/' + id)
      await page.evaluate(() => document.fonts.ready)
      if (
        !(await page.evaluate(() =>
          Array.from(document.fonts).some(
            (f) => f.family.includes('Material Symbols') && f.status === 'loaded',
          ),
        ))
      )
        throw new Error('Reference icon font unavailable: ' + id)
      return true
    },
  }
}

export async function capture(page, id, width, kind) {
  await page.setViewportSize({ width, height: 900 })
  await page.evaluate(() => document.fonts.ready)
  const layout = await page.evaluate(() => {
    function rect(selector) {
      const n = document.querySelector(selector)
      if (!n) return null
      const { x, y, width, height } = n.getBoundingClientRect()
      return [x, y, width, height].map(Math.round)
    }
    return {
      sidebar: rect('#sidebar'),
      top: rect('header'),
      main: rect('main'),
      title: rect('main h1'),
      grid: rect('main .grid'),
      table: rect('main table'),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  const file = id + '-' + width + '-' + kind + '.png'
  const png = await page.screenshot({ path: join(output, file), animations: 'disabled', scale: 'css' })
  return { layout, file, png }
}

export async function compare(id, width, reference, actual) {
  const raw = ({ png }) => sharp(png).removeAlpha().raw().toBuffer()
  const [b, a] = await Promise.all([raw(actual), reference && raw(reference)])
  const count = { sidebar: 0, top: 0, body: 0 }
  const hot = Buffer.alloc(b.length)
  const shots = []
  if (a) {
    if (a.length !== b.length || a.length !== width * 900 * 3) throw new Error('Viewport changed')
    for (let i = 0; i < a.length; i += 3) {
      const x = (i / 3) % width,
        y = Math.floor(i / 3 / width)
      if (
        Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 24
      ) {
        count[x < 240 ? 'sidebar' : y < 64 ? 'top' : 'body']++
        hot[i] = 218
        hot[i + 1] = 38
        hot[i + 2] = 80
      } else {
        hot[i] = hot[i + 1] = hot[i + 2] = 180 + Math.round((b[i + 1] / 255) * 75)
      }
    }
    count.sidebar = +((count.sidebar / (240 * 900)) * 100).toFixed(2)
    count.top = +((count.top / ((width - 240) * 64)) * 100).toFixed(2)
    count.body = +((count.body / ((width - 240) * 836)) * 100).toFixed(2)
    shots.push(sharp(reference.png))
  }
  shots.push(sharp(actual.png))
  if (a) shots.push(sharp(hot, { raw: { width, height: 900, channels: 3 } }))
  const thumb = id + '-' + width + '.webp'
  const tw = width / 3
  const tiles = await Promise.all(
    shots.map(async (shot, i) => ({
      input: await shot.resize(Math.round(tw), 300).png().toBuffer(),
      left: i * Math.round(tw),
      top: 0,
    })),
  )
  await sharp({
    create: { width: Math.round(tw) * shots.length, height: 300, channels: 3, background: '#ffffff' },
  })
    .composite(tiles)
    .webp({ quality: 82 })
    .toFile(join(output, thumb))
  return {
    id,
    width,
    reference: reference?.file,
    actual: actual.file,
    thumb,
    sourceLayout: reference?.layout,
    actualLayout: actual.layout,
    diffPercent: a ? count : null,
    status: a ? 'review_required' : 'no_html_source',
  }
}
