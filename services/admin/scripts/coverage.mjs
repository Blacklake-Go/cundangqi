import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { pages } from '@cundangqi/admin-permissions'
import { schemas } from '@cundangqi/contracts'
import { coreActions, managementActions, systemActions } from '@cundangqi/domain'
const openapi = JSON.parse(readFileSync('docs/admin/openapi.json', 'utf8'))
const commands = { ...coreActions, ...managementActions, ...systemActions }
assert.deepEqual(Object.keys(schemas).sort(), [...Object.keys(commands), 'decide'].sort())
const auth = [['login', 'password/change'], ['mfa'], ['reset/request', 'reset'], ['me'], []]
const inventory = pages.map((p) => {
  const api = p.permission
    ? [p.path.replace(/\[(\w+)\]/g, '{$1}')]
    : auth[Number(p.id.slice(-3)) - 1].map((k) => '/auth/' + k)
  for (const path of api) {
    const endpoint = openapi.paths[path]
    assert(endpoint, p.id)
    if (p.permission) assert.equal(endpoint.get['x-permission'], p.permission)
  }
  return {
    id: p.id,
    prototype: p.source ?? 'SOURCE_ADMIN_71.md + SOURCE_ADMIN_DESIGN_SYSTEM.md',
    route: p.path,
    component: 'apps/admin/src/app/' + (p.permission ? '(console)' : '(auth)') + p.path + '/page.tsx',
    module: p.group,
    permission: p.permission,
    api: api.map((path) => '/api/v1/admin' + path),
    test: p.permission ? 'tests/visual.spec.ts' : 'tests/browser.spec.ts',
    visual: 'pending',
    interaction: 'pending',
  }
})
const text = JSON.stringify(inventory, null, 2) + '\n'
if (process.argv.includes('--check')) assert.equal(readFileSync('prototype-inventory.json', 'utf8'), text)
else writeFileSync('prototype-inventory.json', text)
console.log(
  inventory.length,
  'page to API contracts;',
  Object.keys(commands).length,
  'permission-bound operations plus approval decisions',
)
