#!/usr/bin/env bash
# =============================================================================
# Read-only Phase 13 production readiness preflight for cundangqi-cloud
# Verifies container health & loopback bindings, disk/backup/TLS status,
# cdq_admin_app least-privilege ACLs & migration checksums, MFA reviewer count,
# and live HTTPS endpoint probes. Makes zero mutations.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env}"
PUBLIC_ORIGIN="${PUBLIC_ORIGIN:-https://todo.supdance.com}"
PG_CONTAINER="${PG_CONTAINER:-cundangqi-postgres}"
ADMIN_RUNTIME_ROLE="${ADMIN_RUNTIME_ROLE:-cdq_admin_app}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: Missing $ENV_FILE" >&2
  exit 1
fi

fail=0
warn=0
pass() { echo "PASS: $*"; }
note_warn() { echo "WARN: $*"; warn=$((warn + 1)); }
note_fail() { echo "FAIL: $*"; fail=$((fail + 1)); }

echo "[1/5] Checking container health and loopback-only port bindings..."
while IFS='|' read -r name status ports; do
  [[ -z "$name" ]] && continue
  if [[ "$status" != Up* ]] || [[ "$status" == *unhealthy* ]]; then
    note_fail "container $name unhealthy ($status)"
  else
    pass "container $name ($status)"
  fi
  if [[ "$ports" == *"0.0.0.0:"* ]] || [[ "$ports" == *":::"* ]]; then
    note_fail "container $name publishes non-loopback port ($ports)"
  fi
done < <(docker ps -a --filter "name=^cundangqi-" --format "{{.Names}}|{{.Status}}|{{.Ports}}")

echo "[2/5] Checking root filesystem usage, cron backup, and TLS certificate..."
disk_pct=$(df -P / | awk 'NR==2 {gsub("%","",$5); print $5}')
if (( disk_pct >= 85 )); then
  note_fail "root disk usage critical (${disk_pct}%)"
elif (( disk_pct >= 75 )); then
  note_warn "root disk usage elevated (${disk_pct}%)"
else
  pass "root disk usage (${disk_pct}%)"
fi

if (crontab -l 2>/dev/null || true) | grep -q "backup-db.sh"; then
  pass "daily backup-db.sh cron entry present"
else
  note_warn "no backup-db.sh cron entry found for current user"
fi

host="${PUBLIC_ORIGIN#https://}"
host="${host%%/*}"
not_after=$(openssl s_client -servername "$host" -connect 127.0.0.1:443 </dev/null 2>/dev/null \
  | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2 || true)
if [[ -n "$not_after" ]]; then
  pass "TLS certificate for $host valid until $not_after"
else
  note_fail "unable to read TLS certificate for $host on 127.0.0.1:443"
fi

echo "[3/5] Checking $ADMIN_RUNTIME_ROLE read-only privileges, migration checksums, and reviewers..."
expected_migs=$(
  cd "$REPO_ROOT/services/admin/database"
  for f in *.up.sql; do
    printf "%s|%s\n" "$f" "$(sha256sum "$f" | awk '{print $1}')"
  done
)

db_report=$(docker exec -i "$PG_CONTAINER" psql -U "$ADMIN_RUNTIME_ROLE" -d cundangqi_admin -v ON_ERROR_STOP=1 -AtF "|" <<'SQL'
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL search_path = pg_catalog, public;
SELECT 'role_elevated', (
  rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
  OR has_schema_privilege(current_user,'public','CREATE')
  OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
  OR EXISTS(SELECT 1 FROM pg_database WHERE datname=current_database() AND datdba=r.oid)
  OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='public' AND nspowner=r.oid)
  OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relowner=r.oid)
)::text FROM pg_roles r WHERE rolname=current_user;
SELECT 'protected_rewrite', bool_or(
  has_any_column_privilege(current_user,'public.'||name,'UPDATE')
  OR has_table_privilege(current_user,'public.'||name,'DELETE')
  OR has_table_privilege(current_user,'public.'||name,'TRUNCATE')
)::text FROM unnest(ARRAY[
  'admin_schema_versions','admin_audit_events','admin_approval_decisions',
  'admin_system_changes','admin_monthly_snapshots','transactions',
  'payment_records','reconciliation_statements','reconciliation_items',
  'reconciliation_audit_logs','settlement_adjustments','maintenance_windows',
  'agent_call_logs'
]) AS t(name);
SELECT 'can_audit', has_table_privilege(current_user,'public.admin_audit_events','INSERT')::text;
SELECT 'can_create_history', (
  has_any_column_privilege(current_user,'public.admin_schema_versions','INSERT')
  OR has_any_column_privilege(current_user,'public.transactions','INSERT')
  OR has_any_column_privilege(current_user,'public.payment_records','INSERT')
)::text;
SELECT 'reads_identity_material', (
  has_column_privilege(current_user,'public.user_identity_credentials','identifier_encrypted','SELECT')
  OR has_column_privilege(current_user,'public.user_identity_credentials','identifier_lookup_hash','SELECT')
)::text;
SELECT 'enrolled_super_admins', count(DISTINCT u.id)::text
FROM public.admin_users u
JOIN public.admin_user_roles r ON r.admin_id=u.id AND r.role='role_super_admin'
JOIN public.admin_mfa_credentials m ON m.admin_id=u.id
JOIN public.admin_credentials c ON c.admin_id=u.id
WHERE u.status='active';
SELECT 'mig|' || name, digest FROM public.admin_schema_versions ORDER BY name;
ROLLBACK;
SQL
)

val_of() { printf '%s\n' "$db_report" | awk -F'|' -v k="$1" '$1==k {print $2; exit}'; }
[[ "$(val_of role_elevated)" == "false" ]] && pass "$ADMIN_RUNTIME_ROLE has no elevated/owner privileges" || note_fail "$ADMIN_RUNTIME_ROLE has elevated/owner privileges"
[[ "$(val_of protected_rewrite)" == "false" ]] && pass "protected audit/ledger tables are immutable to $ADMIN_RUNTIME_ROLE" || note_fail "protected tables allow rewrite"
[[ "$(val_of can_audit)" == "true" ]] && pass "$ADMIN_RUNTIME_ROLE can append admin_audit_events" || note_fail "$ADMIN_RUNTIME_ROLE cannot append admin_audit_events"
[[ "$(val_of can_create_history)" == "false" ]] && pass "$ADMIN_RUNTIME_ROLE cannot insert schema_versions/transactions/payment_records" || note_fail "$ADMIN_RUNTIME_ROLE can insert history tables"
[[ "$(val_of reads_identity_material)" == "false" ]] && pass "$ADMIN_RUNTIME_ROLE cannot read identity ciphertext/lookup hash" || note_fail "$ADMIN_RUNTIME_ROLE can read identity material"

actual_migs=$(printf '%s\n' "$db_report" | awk -F'|' '$1=="mig" {print $2 "|" $3}')
if [[ "$actual_migs" == "$expected_migs" ]]; then
  pass "all $(printf '%s\n' "$expected_migs" | wc -l | tr -d ' ') Admin migration checksums match repository"
else
  note_fail "Admin migration checksums differ from repository"
fi

reviewers=$(val_of enrolled_super_admins)
if (( reviewers >= 2 )); then
  pass "$reviewers active MFA-enrolled super admins available for two-person review"
else
  note_fail "only ${reviewers:-0} active MFA-enrolled super admin(s); two-person review requires >= 2"
fi

echo "[4/5] Checking live HTTPS probes on $PUBLIC_ORIGIN..."
probe_code() {
  local path="$1" expected="$2" actual
  actual=$(curl -sS -o /dev/null -w "%{http_code}" "${PUBLIC_ORIGIN}${path}")
  if [[ "$actual" == "$expected" ]]; then
    pass "GET ${path} => ${actual}"
  else
    note_fail "GET ${path} => ${actual} (expected ${expected})"
  fi
}
probe_code "/" "200"
probe_code "/login" "200"
probe_code "/look-login" "200"
probe_code "/api/v1/admin/auth/me" "401"
probe_code "/api/v1/client/legal/current" "200"

echo "[5/5] Summary: failures=$fail warnings=$warn"
if (( fail > 0 )); then
  exit 1
fi
