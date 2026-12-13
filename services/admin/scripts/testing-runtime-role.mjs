import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Only used with a PostgreSQL instance newly created by the test harness.
export async function createRuntimeRole(owner, url) {
  const password = randomBytes(32).toString('hex')
  await owner.query(
    `CREATE ROLE cdq_admin_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS PASSWORD '${password}'`,
  )
  await owner.query(readFileSync('infra/postgres/runtime-grants.sql', 'utf8'))
  const connection = new URL(url)
  connection.username = 'cdq_admin_runtime'
  connection.password = password
  return connection.href
}
