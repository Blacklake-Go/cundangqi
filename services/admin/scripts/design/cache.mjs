import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { output } from './reference.mjs'

const cachePath = join(output, 'reference-cache.json')
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
function fingerprint() {
  return [
    process.platform,
    process.arch,
    ...[
      'design-source/stitch_cundangqi_admin_console.zip',
      'packages/admin-permissions/src/routes.json',
      'pnpm-lock.yaml',
      'scripts/design/reference.mjs',
      'apps/admin/src/design/tailwind.cjs',
      'apps/admin/src/design/theme.json',
      'apps/admin/src/design/logo.png',
    ].map(hash),
  ].join('/')
}

export function saveBaseline(results) {
  const images = results
    .filter((r) => r.reference)
    .map(({ id, width, reference, sourceLayout }) => {
      if (
        !/^ADMIN-[A-Z]+-\d{3}$/.test(id) ||
        ![1280, 1440].includes(width) ||
        reference !== id + '-' + width + '-prototype.png'
      )
        throw Error('Invalid reference image')
      return { id, width, file: reference, layout: sourceLayout, digest: hash(join(output, reference)) }
    })
  if (images.length !== 114 || new Set(images.map((x) => x.file)).size !== 114)
    throw Error('Incomplete visual baseline')
  writeFileSync(cachePath, JSON.stringify({ key: fingerprint(), images }))
}

export function readBaseline() {
  if (process.env.CI || process.env.CDQ_REFRESH_REFERENCE === '1' || !existsSync(cachePath)) return null
  const cache = JSON.parse(readFileSync(cachePath, 'utf8'))
  if (cache.key !== fingerprint() || cache.images.length !== 114) return null
  const images = new Map()
  for (const record of cache.images) {
    const { file, id, width } = record
    if (
      !/^ADMIN-[A-Z]+-\d{3}$/.test(id) ||
      ![1280, 1440].includes(width) ||
      file !== id + '-' + width + '-prototype.png'
    )
      return null
    const path = join(output, file)
    if (!existsSync(path) || hash(path) !== record.digest) return null
    images.set(id + '-' + width, { file, layout: record.layout, png: readFileSync(path) })
  }
  return images.size === 114 ? images : null
}
