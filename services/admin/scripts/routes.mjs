import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { dirname, relative } from 'node:path'
const pages = JSON.parse(readFileSync('packages/admin-permissions/src/routes.json', 'utf8'))
for (const p of pages) {
  const dir = 'apps/admin/src/app/' + (p.permission ? '(console)' : '(auth)') + p.path
  const file = dir + '/page.tsx'
  const component = relative(dirname(file), 'apps/admin/src/Screen')
  const text = `import Screen from '${component}'\nexport default function Page(props: { params: Promise<Record<string,string>> }) {\n return <Screen id="${p.id}" params={props.params}/>\n}\n`
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8') !== text) throw Error(file)
  } else {
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, text)
  }
}
console.log(pages.length, 'Next App Router pages')
