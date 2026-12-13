#!/usr/bin/env bash
set -euo pipefail

# Daily pg_dump backup for cundangqi_v3 and cundangqi_admin (14-day retention)
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/backups/postgres}"

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

PG_USER="${POSTGRES_SUPERUSER:-postgres}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

for db in cundangqi_v3 cundangqi_admin; do
  out="$BACKUP_DIR/${db}-${STAMP}.dump"
  docker exec cundangqi-postgres pg_dump -U "$PG_USER" -Fc "$db" > "$out"
  chmod 600 "$out"
done

find "$BACKUP_DIR" -type f -name '*.dump' -mtime +14 -delete
echo "Backup complete: $STAMP"
