#!/usr/bin/env bash
set -euo pipefail

# Phase 14 isolated production backup + restore verification drill.
# Takes fresh dumps via backup-db.sh, restores them into ephemeral databases on cundangqi-postgres,
# verifies migrations, admin accounts, and V3 bridge functions, then drops only the ephemeral DBs.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/backups/postgres}"

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

PG_USER="${POSTGRES_SUPERUSER:-postgres}"
STAMP_OUT="$("$SCRIPT_DIR/backup-db.sh")"
echo "$STAMP_OUT"
STAMP="$(printf '%s\n' "$STAMP_OUT" | sed -n 's/^Backup complete: //p' | tail -n 1)"
if [ -z "$STAMP" ]; then
  echo "ERROR: failed to parse backup stamp" >&2
  exit 1
fi

ADMIN_DUMP="$BACKUP_DIR/cundangqi_admin-${STAMP}.dump"
V3_DUMP="$BACKUP_DIR/cundangqi_v3-${STAMP}.dump"
test -s "$ADMIN_DUMP"
test -s "$V3_DUMP"

docker exec -i cundangqi-postgres pg_restore --list < "$ADMIN_DUMP" >/dev/null
docker exec -i cundangqi-postgres pg_restore --list < "$V3_DUMP" >/dev/null

DRILL_SUFFIX="$(date -u +%s)"
DRILL_ADMIN="cdq_drill_admin_${DRILL_SUFFIX}"
DRILL_V3="cdq_drill_v3_${DRILL_SUFFIX}"

cleanup() {
  set +e
  docker exec cundangqi-postgres psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=0 -c "DROP DATABASE IF EXISTS ${DRILL_ADMIN};" >/dev/null 2>&1
  docker exec cundangqi-postgres psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=0 -c "DROP DATABASE IF EXISTS ${DRILL_V3};" >/dev/null 2>&1
}
trap cleanup EXIT

docker exec cundangqi-postgres psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE ${DRILL_ADMIN};" \
  -c "CREATE DATABASE ${DRILL_V3};" >/dev/null

docker exec -i cundangqi-postgres pg_restore -U "$PG_USER" -d "$DRILL_ADMIN" --no-owner --exit-on-error < "$ADMIN_DUMP"
docker exec -i cundangqi-postgres pg_restore -U "$PG_USER" -d "$DRILL_V3" --no-owner --exit-on-error < "$V3_DUMP"

LIVE_ADMIN_STATS="$(docker exec cundangqi-postgres psql -U "$PG_USER" -d cundangqi_admin -tAc "SELECT (SELECT count(*) FROM admin_schema_versions), (SELECT count(*) FROM admin_users), (SELECT count(*) FROM admin_audit_events)")"
DRILL_ADMIN_STATS="$(docker exec cundangqi-postgres psql -U "$PG_USER" -d "$DRILL_ADMIN" -tAc "SELECT (SELECT count(*) FROM admin_schema_versions), (SELECT count(*) FROM admin_users), (SELECT count(*) FROM admin_audit_events)")"
test "$LIVE_ADMIN_STATS" = "$DRILL_ADMIN_STATS"

LIVE_V3_STATS="$(docker exec cundangqi-postgres psql -U "$PG_USER" -d cundangqi_v3 -tAc "SELECT (SELECT count(*) FROM schema_versions), (SELECT max(name) FROM schema_versions), (SELECT count(*) FROM legal_documents), (SELECT has_function_privilege('cdq_v3_finance_operator','cdq_admin_finance.difference_preview(uuid,uuid,uuid)','EXECUTE'))")"
DRILL_V3_STATS="$(docker exec cundangqi-postgres psql -U "$PG_USER" -d "$DRILL_V3" -tAc "SELECT (SELECT count(*) FROM schema_versions), (SELECT max(name) FROM schema_versions), (SELECT count(*) FROM legal_documents), (SELECT has_function_privilege('cdq_v3_finance_operator','cdq_admin_finance.difference_preview(uuid,uuid,uuid)','EXECUTE'))")"
test "$LIVE_V3_STATS" = "$DRILL_V3_STATS"

DRILL_ADMIN_GRANTS="$(docker exec cundangqi-postgres psql -U "$PG_USER" -d "$DRILL_ADMIN" -tAc "SELECT has_table_privilege('cdq_admin_app','public.admin_audit_events','INSERT'), has_table_privilege('cdq_admin_app','public.admin_audit_events','UPDATE'), has_table_privilege('cdq_admin_app','public.admin_audit_events','DELETE')")"
test "$DRILL_ADMIN_GRANTS" = "t|f|f"

echo "PASS restore drill (${STAMP}): admin=${DRILL_ADMIN_STATS} v3=${DRILL_V3_STATS} grants=${DRILL_ADMIN_GRANTS}"
