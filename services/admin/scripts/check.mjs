import { readdirSync, readFileSync, statSync } from 'node:fs'
import assert from 'node:assert/strict'
function walk(path) {
  for (const f of readdirSync(path)) {
    if (['node_modules', 'dist', '.turbo', '.next', '.next-e2e'].includes(f)) continue
    const name = path + '/' + f
    if (statSync(name).isDirectory()) {
      walk(name)
      continue
    }
    if (!/\.(?:tsx?|[cm]?js|json|sql)$/.test(f)) continue
    const s = readFileSync(name, 'utf8')
    if (/^apps\/(web|miniprogram|mobile)\//.test(name))
      assert(!/admin-permissions|(?:apps|api-client|@cundangqi)\/admin|api\/v1\/admin/.test(s), name)
    if (name.startsWith('packages/') && (!f.endsWith('.json') || f === 'package.json'))
      assert(!/["'](?:(?:\.\.\/)+apps\/|@cundangqi\/(?:admin|api)["'])/.test(s), name)
    assert(
      !/BEGIN (?:RSA |EC )?PRIVATE KEY|sk-[A-Za-z0-9]{32}|AKIA[A-Z0-9]{16}|postgres(?:ql)?:\/\/\w+:[^$\s"']+@/.test(
        s,
      ),
      name,
    )
    if (name.startsWith('apps/admin/'))
      assert(!/dangerouslySetInnerHTML|\.innerHTML\s*=|<iframe/.test(s), name)
  }
}
for (const dir of ['apps', 'packages', 'database']) walk(dir)
for (const file of readdirSync('database').filter((f) => f.endsWith('.up.sql')))
  assert(statSync('database/' + file.replace('.up.', '.down.')).size > 0)
console.log('dependency boundaries, source secret patterns, UI safety, migration pairs passed')
