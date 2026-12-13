import { type ClientRelease, type ClientReleaseContext } from '@cundangqi/contracts'
import { enabledFor } from './feature-rollout'

type ReleaseRow = {
  registered_version: string | null
  minimum_version: string | null
  maintenance_active: boolean
  maintenance_notice: string | null
  maintenance_recovery: Date | null
  maintenance_allow_sessions: boolean | null
  maintenance_started_at?: string | null
  rules: { id: string; key: string; percentage: number; allowlisted: boolean }[]
}
export type ClientReleaseQuery = (statement: string, params: string[]) => Promise<ReleaseRow[]>

function olderThan(version: string, minimum: string) {
  const current = version.split('.').map(Number)
  const required = minimum.split('.').map(Number)
  for (const [index, part] of current.entries()) {
    if (part !== required[index]) return part < required[index]
  }
  return false
}

// All decisions share one statement snapshot. app and environment come from the host
// configuration, userId from the existing user authentication guard.
async function readRelease(
  query: ClientReleaseQuery,
  context: ClientReleaseContext,
  userId: string,
  version: string,
  audience: string,
  legacyAccount: boolean,
) {
  const [result] = await query(
    `SELECT a.current_version AS registered_version,a.minimum_version,
      coalesce(m.active,false) AS maintenance_active,
      CASE WHEN m.active THEN m.notice END AS maintenance_notice,
      CASE WHEN m.active THEN m.expected_recovery_at END AS maintenance_recovery,
      CASE WHEN m.active THEN m.allow_existing_sessions END AS maintenance_allow_sessions,
      ${
        legacyAccount
          ? 'NULL::text'
          : `CASE WHEN m.active THEN (
        SELECT to_char(min(w.created_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        FROM maintenance_windows w LEFT JOIN LATERAL (
          SELECT ended.created_at,ended.id FROM maintenance_windows ended
          WHERE ended.app_id=a.id AND ended.env=$2 AND NOT ended.active
          ORDER BY ended.created_at DESC,ended.id DESC LIMIT 1
        ) closed ON true
        WHERE w.app_id=a.id AND w.env=$2 AND w.active
          AND (closed.id IS NULL OR (w.created_at,w.id)>(closed.created_at,closed.id))
      ) END`
      } AS maintenance_started_at,
      coalesce(r.rules,'[]'::jsonb) AS rules
    FROM platform_apps a
    LEFT JOIN LATERAL (
      SELECT active,notice,expected_recovery_at,allow_existing_sessions FROM maintenance_windows
      WHERE app_id=a.id AND env=$2 ORDER BY created_at DESC,id DESC LIMIT 1
    ) m ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
        'id',f.id,'key',f.key,'percentage',latest.percentage,
        'allowlisted',$3::uuid=ANY(latest.whitelist)
      ) ORDER BY f.key) AS rules
      FROM feature_flags f
      JOIN LATERAL (
        SELECT percentage,whitelist FROM feature_flag_rules
        WHERE flag_id=f.id AND audience=$4 ORDER BY created_at DESC,id DESC LIMIT 1
      ) latest ON true
      WHERE f.app_id=a.id AND f.env=$2
    ) r ON true
    WHERE a.id=$1 ${
      legacyAccount
        ? `AND EXISTS(
      SELECT 1 FROM users WHERE id=$3::uuid AND status='active' AND canonical_user_id IS NULL
    )`
        : ''
    }`,
    [context.app, context.environment, userId, audience],
  )
  if (!result) return null

  const config: ClientRelease = {
    app: context.app,
    version,
    registeredVersion: result.registered_version,
    minimumVersion: result.minimum_version,
    upgradeRequired: Boolean(result.minimum_version && olderThan(version, result.minimum_version)),
    maintenance: {
      active: result.maintenance_active,
      notice: result.maintenance_notice,
      expectedRecoveryAt: result.maintenance_recovery?.toISOString() ?? null,
      allowExistingSessions: result.maintenance_allow_sessions,
    },
    features: Object.fromEntries(
      result.rules.map((rule) => [
        rule.key,
        rule.allowlisted || enabledFor(rule.id, userId, rule.percentage, []),
      ]),
    ),
  }
  return { config, maintenanceStartedAt: result.maintenance_started_at ?? null }
}

export async function readClientRelease(
  query: ClientReleaseQuery,
  context: ClientReleaseContext,
  userId: string,
  version: string,
) {
  return (await readRelease(query, context, userId, version, 'legacy', true))?.config ?? null
}

// The native V3 gateway has already authorized the account in its own database.
export function readV3ClientRelease(
  query: ClientReleaseQuery,
  context: ClientReleaseContext,
  userId: string,
  version: string,
  audience: string,
) {
  return readRelease(query, context, userId, version, audience, false)
}
