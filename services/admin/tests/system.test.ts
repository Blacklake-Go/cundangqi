import { execFileSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { permissions } from '@cundangqi/admin-permissions'
import { readSystem, writeSystem, executeSystem } from '../packages/domain/src/system'
import { requestApproval, decideApproval, provisionAdmin, type AdminRequest } from '../apps/api/src/security'
import { adminFor } from '../apps/api/src/security/access'
import { cluster } from '../scripts/database.mjs'
import { startTest } from './support'

let test: Awaited<ReturnType<typeof startTest>>
let first: AdminRequest
let second: AdminRequest
async function actor() {
  const [row] = await test.db.query(
    "INSERT INTO admin_users(email,name) VALUES($1,'复核员') RETURNING id,name",
    [randomUUID() + '@example.invalid'],
  )
  await test.db.query("INSERT INTO admin_user_roles VALUES($1,'role_super_admin')", [row.id])
  return {
    admin: { ...row, roles: ['role_super_admin'], permissions, mfaAt: null, passwordVerifiedAt: new Date().toISOString() },
    requestId: randomUUID(),
  } as AdminRequest
}
const page = (n: number, id?: string) =>
  readSystem(test.db.manager, 'ADMIN-SYS-00' + n, { id, page: 1, pageSize: 20, dir: 'desc' }, first.admin)
const apply = (action: string, data: object) =>
  test.db.transaction((tx) =>
    writeSystem(tx, action, { ...data, reason: '系统复核' }, first.admin, randomUUID(), (input) =>
      requestApproval(tx, first, input),
    ),
  )
const accept = (id: unknown, actor = second) =>
  test.db.transaction(async (tx) =>
    executeSystem(tx, await decideApproval(tx, actor, String(id), 'approved', '资料已核对'), actor.admin),
  )
beforeAll(async () => {
  test = await startTest()
  first = await actor()
  second = await actor()
})
afterAll(async () => await test?.close())

it('queries 9 system views, masks email and restricts role and page permissions', async () => {
  for (let i = 1; i <= 9; i++) {
    const data = await page(i, i === 2 ? first.admin.id : undefined)
    expect(data.rows).toBeInstanceOf(Array)
    expect(JSON.stringify(data)).not.toMatch(/example\.invalid|password_hash|token_hash|encrypted_secret/)
  }
  expect((await page(3)).total).toBe(8)
  expect((await page(4)).total).toBe((permissions.length / 7) * 8)
  expect((await page(2, 'new')).rows).toEqual([])
  await expect(page(2, randomUUID())).rejects.toMatchObject({ status: 404 })
  await expect(
    readSystem(
      test.db.manager,
      'ADMIN-SYS-007',
      { page: 1, pageSize: 10, dir: 'desc' },
      { id: randomUUID(), roles: ['role_product_admin'], permissions: ['monitoring:view'] },
    ),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    readSystem(
      test.db.manager,
      'ADMIN-SYS-004',
      { page: 1, pageSize: 10, dir: 'desc' },
      { id: randomUUID(), roles: ['role_support'], permissions: [] },
    ),
  ).rejects.toMatchObject({ status: 403 })
})

it('enrolls only after separate approval, activates offline MFA, revokes sessions on role and status changes', async () => {
  const account = { email: randomUUID() + '@example.invalid', name: '新成员', role: 'role_support' as const }
  const requested = await apply('admin.create', account)
  expect(JSON.stringify(requested)).not.toContain(account.email)
  await expect(accept(requested.id, first)).rejects.toThrow()
  const pending = await accept(requested.id)
  expect(pending.status).toBe('pending_enrollment')
  expect(await test.db.query('SELECT FROM admin_credentials WHERE admin_id=$1', [pending.id])).toHaveLength(0)
  await expect(apply('admin.status', { id: pending.id, status: 'active' })).rejects.toThrow()
  const credentials = {
    password: randomBytes(20).toString('base64url') + 'A9!',
    totpSecret: randomBytes(16)
      .toString('hex')
      .toUpperCase()
      .replace(/[0189]/g, 'W'),
  }
  const id = await provisionAdmin(test.db, { ...credentials, ...account })
  expect(id).toBe(pending.id)
  await expect(provisionAdmin(test.db, { ...credentials, ...account })).rejects.toThrow()
  await test.db.query(
    "INSERT INTO admin_sessions(admin_id,token_hash,expires_at,mfa_at) VALUES($1,$2,now()+interval '1 hour',now())",
    [id, randomUUID()],
  )
  const role = await apply('admin.role', { id, role: 'role_operations' })
  const stale = await apply('admin.status', { id, status: 'disabled' })
  await accept(role.id)
  expect((await adminFor(test.db.manager, id, new Date())).roles).toEqual(['role_operations'])
  expect(
    await test.db.query('SELECT FROM admin_sessions WHERE admin_id=$1 AND revoked_at IS NULL', [id]),
  ).toHaveLength(0)
  await expect(accept(stale.id)).rejects.toMatchObject({ status: 409 })
  await expect(apply('admin.status', { id: first.admin.id, status: 'disabled' })).rejects.toThrow()
  await accept((await apply('admin.status', { id, status: 'disabled' })).id)
  await expect(adminFor(test.db.manager, id, new Date())).rejects.toThrow()
  await accept((await apply('admin.status', { id, status: 'active' })).id)
  expect((await adminFor(test.db.manager, id, new Date())).id).toBe(id)
})

it('suspends and restores grants without expanding the built-in role ceiling', async () => {
  const input = { role: 'role_support', permission: 'dashboard:view' }
  await expect(
    apply('role.permission', { ...input, permission: 'roles:edit', enabled: true }),
  ).rejects.toThrow()
  await expect(
    apply('role.permission', { ...input, role: 'role_super_admin', enabled: false }),
  ).rejects.toThrow()
  const granted = () =>
    test.db.query('SELECT role FROM admin_role_permissions WHERE role=$1 AND permission=$2', [
      input.role,
      input.permission,
    ])
  await accept((await apply('role.permission', { ...input, enabled: false })).id)
  expect(await granted()).toHaveLength(0)
  await accept((await apply('role.permission', { ...input, enabled: true })).id)
  expect(await granted()).toHaveLength(1)
})

it('versions approved settings and records only a manual request for an independently verified snapshot', async () => {
  await expect(apply('system.settings', { baseCurrency: 'CNY', periodDay: 31 })).rejects.toThrow()
  const item = await apply('system.settings', { baseCurrency: 'CNY', periodDay: 20 })
  await accept(item.id)
  expect((await page(9)).rows[0]).toMatchObject({ 基准币种: 'CNY', 账期日: 20 })
  const [snapshot] = await test.db.query(
    'INSERT INTO admin_backup_snapshots(encrypted_bytes,digest,captured_at) VALUES(1024,$1,now()) RETURNING id',
    [randomBytes(32).toString('hex')],
  )
  await expect(apply('backup.restore', snapshot)).rejects.toThrow()
  await test.db.query('UPDATE admin_backup_snapshots SET verified_at=now() WHERE id=$1', [snapshot.id])
  const result = await accept((await apply('backup.restore', snapshot)).id)
  expect(result.status).toBe('awaiting_manual_restore')
  expect((await page(8)).rows[0]['状态']).toBe('awaiting_manual_restore')
})

it('restores an authenticated encrypted, stopped PostgreSQL cluster into a separate temporary directory', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'cdq-rehearsal-'))
  const original = mkdtempSync(join(temp, 'original-'))
  const copy = mkdtempSync(join(temp, 'restore-'))
  const password = randomBytes(24).toString('hex')
  const marker = randomUUID()
  async function run(dir: string, verify: boolean) {
    const options = { dir, password }
    const local = await cluster(options)
    const client = new pg.Client({ connectionString: local.url })
    try {
      await client.connect()
      if (!verify) {
        await client.query('INSERT INTO users(wechat_openid) VALUES ($1)', [marker])
        await client.query(
          `INSERT INTO admin_audit_events(module,action,resource_type,request_id,outcome)
          VALUES('test','checkpoint','test',$1,'success')`,
          [marker],
        )
      }
      expect(
        (
          await client.query(
            `SELECT u.id FROM users u JOIN admin_audit_events a
        ON u.wechat_openid=a.request_id WHERE a.request_id=$1`,
            [marker],
          )
        ).rowCount,
      ).toBe(1)
    } finally {
      await client.end()
      await local.stop()
    }
  }
  try {
    await run(original, false)
    const key = randomBytes(32),
      iv = randomBytes(12)
    const encrypt = createCipheriv('aes-256-gcm', key, iv)
    const archive = execFileSync('tar', ['-C', original, '-czf', '-', '.'], { maxBuffer: 128 * 1024 * 1024 })
    const encrypted = Buffer.concat([encrypt.update(archive), encrypt.final()])
    function decrypt(bytes: Buffer) {
      const decoder = createDecipheriv('aes-256-gcm', key, iv)
      decoder.setAuthTag(encrypt.getAuthTag())
      return Buffer.concat([decoder.update(bytes), decoder.final()])
    }
    expect(() => decrypt(encrypted.subarray(1))).toThrow()
    execFileSync('tar', ['-C', copy, '-xzf', '-'], { input: decrypt(encrypted) })
    await run(copy, true)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}, 120000)
