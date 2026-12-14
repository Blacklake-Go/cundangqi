import type { EntityManager } from 'typeorm'
import { schemas } from '@cundangqi/contracts'
import { CoreError } from './core'

export const products = {
  version: ['versions:create', ''],
  release: ['versions:create', 'versions:approve'],
  rollback: ['releases:create', 'releases:approve'],
  minimum: ['apps:edit', 'versions:approve'],
  flag: ['flags:edit', 'flags:approve'],
  'flag.rollout': ['flags:edit', 'flags:approve'],
  'flag.rollback': ['flags:edit', 'flags:approve'],
  maintenance: ['maintenance:edit', 'maintenance:approve'],
} as const

export { enabledFor } from './feature-rollout'
export type ReleaseAudience = {
  key: string
  activeUsers: (ids: string[]) => Promise<boolean>
  lookupUser?: (id: string) => Promise<{ id: string; rootCode: string } | null>
}
export const isRolloutAction = (action: string) => ['flag', 'flag.rollout', 'flag.rollback'].includes(action)
export function checkRolloutAudience(action: string, payload: object, audience?: ReleaseAudience) {
  const review = (payload as { _review?: { audience?: string } })._review
  if (isRolloutAction(action) && (review?.audience ?? 'legacy') !== (audience?.key ?? 'legacy'))
    throw new CoreError(409, '灰度审批所属用户源与当前连接不一致')
}
const maintenanceFields = `w.id "窗口版本", w.notice "公告", coalesce(w.active,false) "已维护",
  CASE WHEN w.id IS NULL THEN '未设置' WHEN w.active THEN '维护中' ELSE '关闭' END "状态",
  w.expected_recovery_at "预计恢复时间", w.allow_existing_sessions "允许已有会话",
  w.created_at "生效时间", w.created_at _order`

export const maintenanceEnvironmentView = `SELECT coalesce(w.id::text, a.id||':'||$1) id,
  a.id "应用",$1::text "环境",${maintenanceFields} FROM platform_apps a
  LEFT JOIN LATERAL (SELECT * FROM maintenance_windows WHERE app_id=a.id AND env=$1
    ORDER BY created_at DESC,id DESC LIMIT 1) w ON true
  WHERE a.id<>'admin' OR w.id IS NOT NULL`

export const productViews: Record<string, string> = {
  'APP-001': `SELECT a.id,a.name "应用名称",a.minimum_version "最低版本",a.current_version "当前版本",
  (SELECT version FROM app_versions WHERE app_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1) "最新版本",
  (SELECT string_agg(env,',') FROM (SELECT DISTINCT ON (env) env,active FROM maintenance_windows
   WHERE app_id=a.id ORDER BY env,created_at DESC,id DESC) f WHERE active) "维护状态" FROM platform_apps a`,
  'APP-003': `SELECT v.id,v.app_id "应用",v.version "版本",v.notes "更新说明",v.created_at "登记时间",v.created_at _order
   FROM app_versions v`,
  'APP-004': `SELECT r.id,v.app_id "应用",v.version "版本",r.previous_version "上一版本",r.action "操作",r.created_at "人工登记时间",
 r.approval_id "复核单号",r.created_at _order FROM app_releases r JOIN app_versions v ON r.version_id=v.id`,
  'APP-005': `SELECT DISTINCT ON (f.id) f.id,f.app_id "应用",f.key "功能键",f.env "环境",r.percentage "灰度比例",
 cardinality(r.whitelist) "白名单人数",r.id "规则版本",r.created_at "生效时间",
 EXISTS(SELECT 1 FROM feature_flag_rules older WHERE older.flag_id=f.id AND older.audience=r.audience AND older.id<>r.id) "可回滚",
 CASE WHEN r.percentage>0 OR cardinality(r.whitelist)>0 THEN '启用' ELSE '关闭' END "状态",
 r.created_at _order FROM feature_flags f JOIN feature_flag_rules r ON r.flag_id=f.id WHERE r.audience=$1 ORDER BY f.id,r.created_at DESC,r.id DESC`,
  'APP-006': `SELECT DISTINCT ON (w.app_id,w.env) w.id,w.app_id "应用",w.env "环境",${maintenanceFields}
   FROM maintenance_windows w ORDER BY w.app_id,w.env,w.created_at DESC,w.id DESC`,
}
// Serialize changes to a platform before reading the version that a reviewer is about to authorize.
export async function productSnapshot(
  tx: EntityManager,
  action: keyof typeof products,
  input: unknown,
  audience?: ReleaseAudience,
) {
  if (action === 'version') return
  const value = schemas[action].parse(input)
  const sql =
    'app' in value
      ? 'SELECT $1::text AS app_id'
      : action === 'flag.rollback' || action === 'flag.rollout'
        ? 'SELECT app_id FROM feature_flags WHERE id=$1'
        : action === 'rollback'
          ? 'SELECT v.app_id FROM app_releases r JOIN app_versions v ON r.version_id=v.id WHERE r.id=$1'
          : 'SELECT app_id FROM app_versions WHERE id=$1'
  const [app] = await tx.query(
    `SELECT id,current_version,minimum_version FROM platform_apps
    WHERE id=(${sql}) FOR UPDATE`,
    ['app' in value ? value.app : value.id],
  )
  if (!app) throw new CoreError(409, '应用、版本或规则不存在')
  if (action === 'maintenance') {
    const { env, expectedWindow } = schemas.maintenance.parse(input)
    const [latest] = await tx.query(
      'SELECT id FROM maintenance_windows WHERE app_id=$1 AND env=$2 ORDER BY created_at DESC,id DESC LIMIT 1',
      [app.id, env],
    )
    const current = latest?.id ?? null
    if (expectedWindow !== undefined && expectedWindow !== (current ?? 'none'))
      throw new CoreError(409, '维护状态已变更，请刷新后重新申请')
    return { current }
  }
  if (action === 'flag' || action === 'flag.rollback' || action === 'flag.rollout') {
    const scope = audience ? { audience: audience.key } : {}
    const x = schemas[action].parse(input)
    const [flag] = await tx.query(
      'id' in x
        ? 'SELECT * FROM feature_flags WHERE id=$1'
        : 'SELECT * FROM feature_flags WHERE app_id=$1 AND key=$2 AND env=$3',
      'id' in x ? [x.id] : [x.app, x.key, x.env],
    )
    const [current, previous] = await tx.query(
      `SELECT id,percentage,cardinality(whitelist) AS people FROM feature_flag_rules
    WHERE flag_id=$1 AND audience=$2 ORDER BY created_at DESC,id DESC LIMIT 2`,
      [flag?.id, audience?.key ?? 'legacy'],
    )
    if (action === 'flag.rollout') {
      const proposal = schemas['flag.rollout'].parse(input)
      if (!current || current.id !== proposal.ruleVersion)
        throw new CoreError(409, '规则已变更，请刷新后重新申请')
      if (current.percentage === proposal.percentage) throw new CoreError(409, '灰度比例未变化')
      return { ...scope, app: app.id, key: flag.key, env: flag.env, current }
    }
    if (action === 'flag.rollback' && !previous) throw new CoreError(409, '无可回滚的规则')
    return action === 'flag.rollback'
      ? { ...scope, app: app.id, key: flag.key, env: flag.env, current, target: previous }
      : { ...scope, current: current ?? null, people: schemas.flag.parse(input).whitelist.length }
  }
  const [latest] = await tx.query(
    `SELECT r.id FROM app_releases r JOIN app_versions v ON v.id=r.version_id
    WHERE v.app_id=$1 ORDER BY r.created_at DESC LIMIT 1`,
    [app.id],
  )
  if (action === 'rollback' && latest?.id !== schemas.rollback.parse(input).id)
    throw new CoreError(409, '当前发布版本已变更')
  return { ...app, release: latest?.id ?? null }
}

async function validateWhitelist(tx: EntityManager, ids: string[], audience?: ReleaseAudience) {
  if (!ids.length) return
  if (audience) {
    if (!(await audience.activeUsers(ids))) throw new CoreError(409, 'V3 用户白名单无效，请重新核查')
    return
  }
  const users = await tx.query(
    "SELECT id FROM users WHERE id=ANY($1::uuid[]) AND status='active' FOR SHARE",
    [ids],
  )
  if (users.length !== ids.length) throw new CoreError(409, '用户白名单无效，请重新核查')
}
export async function productChange(
  tx: EntityManager,
  action: keyof typeof products,
  input: unknown,
  approval?: string,
  audience?: ReleaseAudience,
) {
  if (action === 'version') {
    const x = schemas.version.parse(input)
    const [row] = await tx.query(
      'INSERT INTO app_versions(app_id,version,notes) VALUES($1,$2,$3) RETURNING id',
      [x.app, x.version, x.notes],
    )
    return row
  }
  if (!approval) throw new CoreError(403, '需要审批')
  if (action === 'maintenance') {
    const x = schemas.maintenance.parse(input)
    await tx.query(
      `INSERT INTO maintenance_windows(app_id,env,notice,active,approval_id,created_at,expected_recovery_at,allow_existing_sessions)
        VALUES ($1,$2,$3,$4,$5,clock_timestamp(),$6,$7)`,
      [
        x.app,
        x.env,
        x.notice,
        x.active,
        approval,
        x.active ? (x.expectedRecoveryAt ?? null) : null,
        x.active ? (x.allowExistingSessions ?? null) : null,
      ],
    )
  } else if (action === 'flag' || action === 'flag.rollback' || action === 'flag.rollout') {
    if (action === 'flag') {
      const x = schemas.flag.parse(input)
      const [{ id }] = await tx.query(
        `INSERT INTO feature_flags(app_id,key,env) VALUES($1,$2,$3) ON CONFLICT(app_id,key,env)
    DO UPDATE SET key=excluded.key RETURNING id`,
        [x.app, x.key, x.env],
      )
      await validateWhitelist(tx, x.whitelist, audience)
      await tx.query(
        'INSERT INTO feature_flag_rules(flag_id,percentage,whitelist,approval_id,audience,created_at) VALUES ($1,$2,$3,$4,$5,clock_timestamp())',
        [id, x.percentage, x.whitelist, approval, audience?.key ?? 'legacy'],
      )
    } else {
      const x = schemas[action].parse(input)
      const source = 'ruleVersion' in x ? x.ruleVersion : null
      const [row] = await tx.query(
        `SELECT percentage,whitelist FROM feature_flag_rules WHERE flag_id=$1 AND audience=$4
         AND id=coalesce($3::uuid,(SELECT (payload#>>'{_review,target,id}')::uuid FROM admin_approval_requests WHERE id=$2))`,
        [x.id, approval, source, audience?.key ?? 'legacy'],
      )
      if (!row) throw new CoreError(409, '未找到待复核规则')
      await validateWhitelist(tx, row.whitelist, audience)
      await tx.query(
        'INSERT INTO feature_flag_rules(flag_id,percentage,whitelist,approval_id,audience,created_at) VALUES ($1,$2,$3,$4,$5,clock_timestamp())',
        [
          x.id,
          'percentage' in x ? x.percentage : row.percentage,
          row.whitelist,
          approval,
          audience?.key ?? 'legacy',
        ],
      )
    }
  } else if (action === 'minimum') {
    const x = schemas.minimum.parse(input)
    const [row] = await tx.query('SELECT id FROM app_versions WHERE app_id=$1 AND version=$2', [
      x.app,
      x.version,
    ])
    if (!row) throw new CoreError(409, '版本未登记')
    await tx.query('UPDATE platform_apps SET minimum_version=$2 WHERE id=$1', [x.app, x.version])
  } else {
    const x = schemas[action].parse(input)
    const [v] = await tx.query(
      action === 'release'
        ? 'SELECT * FROM app_versions WHERE id=$1'
        : `SELECT v.* FROM app_releases r JOIN app_versions latest ON latest.id=r.version_id
    JOIN app_versions v ON v.version=r.previous_version AND latest.app_id=v.app_id
    WHERE r.id=$1 AND r.id=(SELECT t.id FROM app_releases t JOIN app_versions av ON av.id=t.version_id WHERE av.app_id=v.app_id ORDER BY t.created_at DESC LIMIT 1)`,
      [x.id],
    )
    if (!v) throw new CoreError(409, '找不到版本或无法回滚历史记录')
    const [app] = await tx.query('SELECT current_version FROM platform_apps WHERE id=$1 FOR UPDATE', [
      v.app_id,
    ])
    if (app.current_version === v.version) throw new CoreError(409, '已登记此版本')
    await tx.query(
      'INSERT INTO app_releases(version_id,action,previous_version,approval_id) VALUES ($1,$2,$3,$4)',
      [v.id, action, app.current_version, approval],
    )
    await tx.query('UPDATE platform_apps SET current_version=$2 WHERE id=$1', [v.app_id, v.version])
  }
  return { approval, status: 'recorded' }
}
