#!/usr/bin/env bash
set -euo pipefail

# Idempotent initialization for isolated cundangqi-postgres:
# 1. Creates cundangqi_v3 and cundangqi_admin databases
# 2. Runs all User API migrations on cundangqi_v3 and all Admin V2 migrations on cundangqi_admin
# 3. Provisions least-privilege application and Admin V2 -> V3 bridge roles
# 4. Seeds baseline legal documents if absent

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env}"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $ENV_FILE not found. Copy .env.example to .env and chmod 600 .env first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

COMPOSE="docker compose -f $SCRIPT_DIR/docker-compose.yml --env-file $ENV_FILE"
PG_USER="${POSTGRES_SUPERUSER:-postgres}"

echo "[1/5] Ensuring databases cundangqi_v3 and cundangqi_admin exist..."
$COMPOSE exec -T postgres psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'CREATE DATABASE cundangqi_v3' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'cundangqi_v3')\gexec
SELECT 'CREATE DATABASE cundangqi_admin' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'cundangqi_admin')\gexec
SQL

echo "[2/5] Running User API migrations (001..032) on cundangqi_v3..."
$COMPOSE run --rm --no-deps \
  -e DATABASE_URL="postgresql://${PG_USER}:${POSTGRES_SUPERPASS}@postgres:5432/cundangqi_v3" \
  user-api node -e "import('./scripts/database.mjs').then(m => m.migrate(process.env.DATABASE_URL))"

echo "[3/5] Running Admin V2 migrations (00..13) on cundangqi_admin..."
$COMPOSE run --rm --no-deps \
  -e DATABASE_URL="postgresql://${PG_USER}:${POSTGRES_SUPERPASS}@postgres:5432/cundangqi_admin" \
  admin-api node -e "import('./scripts/database.mjs').then(m => m.migrate(process.env.DATABASE_URL))"

echo "[4/5] Ensuring least-privilege DB roles and V3 bridge grants..."
$COMPOSE exec -T postgres psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 \
  -v v3_pass="$CDQ_V3_DB_PASS" \
  -v admin_pass="$CDQ_ADMIN_DB_PASS" \
  -v reader_pass="$CDQ_V3_ADMIN_READER_PASS" \
  -v session_pass="$CDQ_V3_SESSION_OP_PASS" \
  -v finance_pass="$CDQ_V3_FINANCE_OP_PASS" \
  -v release_pass="${CDQ_V3_RELEASE_READER_PASS:-}" <<'SQL'
SET cdq.v3_pass = :'v3_pass';
SET cdq.admin_pass = :'admin_pass';
SET cdq.reader_pass = :'reader_pass';
SET cdq.session_pass = :'session_pass';
SET cdq.finance_pass = :'finance_pass';
SET cdq.release_pass = :'release_pass';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdq_v3_app') THEN
    EXECUTE format('CREATE ROLE cdq_v3_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', current_setting('cdq.v3_pass'));
  ELSE
    EXECUTE format('ALTER ROLE cdq_v3_app WITH PASSWORD %L', current_setting('cdq.v3_pass'));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdq_admin_app') THEN
    EXECUTE format('CREATE ROLE cdq_admin_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', current_setting('cdq.admin_pass'));
  ELSE
    EXECUTE format('ALTER ROLE cdq_admin_app WITH PASSWORD %L', current_setting('cdq.admin_pass'));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdq_v3_admin_reader') THEN
    EXECUTE format('CREATE ROLE cdq_v3_admin_reader LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', current_setting('cdq.reader_pass'));
  ELSE
    EXECUTE format('ALTER ROLE cdq_v3_admin_reader WITH PASSWORD %L', current_setting('cdq.reader_pass'));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdq_v3_session_executor') THEN
    CREATE ROLE cdq_v3_session_executor NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdq_v3_session_operator') THEN
    EXECUTE format('CREATE ROLE cdq_v3_session_operator LOGIN NOINHERIT PASSWORD %L', current_setting('cdq.session_pass'));
  ELSE
    EXECUTE format('ALTER ROLE cdq_v3_session_operator WITH PASSWORD %L', current_setting('cdq.session_pass'));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdq_v3_finance_executor') THEN
    CREATE ROLE cdq_v3_finance_executor NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdq_v3_finance_operator') THEN
    EXECUTE format('CREATE ROLE cdq_v3_finance_operator LOGIN NOINHERIT PASSWORD %L', current_setting('cdq.finance_pass'));
  ELSE
    EXECUTE format('ALTER ROLE cdq_v3_finance_operator WITH PASSWORD %L', current_setting('cdq.finance_pass'));
  END IF;
  IF current_setting('cdq.release_pass', true) IS NOT NULL AND current_setting('cdq.release_pass', true) <> '' THEN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdq_v3_client_release') THEN
      EXECUTE format('CREATE ROLE cdq_v3_client_release LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', current_setting('cdq.release_pass'));
    ELSE
      EXECUTE format('ALTER ROLE cdq_v3_client_release WITH PASSWORD %L', current_setting('cdq.release_pass'));
    END IF;
  END IF;
END $$;
SQL

$COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_v3 -v ON_ERROR_STOP=1 <<'SQL'
GRANT CONNECT ON DATABASE cundangqi_v3 TO cdq_v3_app, cdq_v3_admin_reader, cdq_v3_session_operator, cdq_v3_finance_operator;
GRANT USAGE ON SCHEMA public TO cdq_v3_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO cdq_v3_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.reconciliation_difference_resolutions FROM cdq_v3_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO cdq_v3_app;
SQL

$COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_admin -v ON_ERROR_STOP=1 <<'SQL'
GRANT CONNECT ON DATABASE cundangqi_admin TO cdq_admin_app;
GRANT USAGE ON SCHEMA public TO cdq_admin_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM cdq_admin_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO cdq_admin_app;
SQL
sed 's/cdq_admin_runtime/cdq_admin_app/g' "$REPO_ROOT/services/admin/infra/postgres/runtime-grants.sql" \
  | $COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_admin -v ON_ERROR_STOP=1
if [ -n "${CDQ_V3_RELEASE_READER_PASS:-}" ]; then
  $COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_admin -v ON_ERROR_STOP=1 \
    -c "GRANT CONNECT ON DATABASE cundangqi_admin TO cdq_v3_client_release;"
  $COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_admin -v ON_ERROR_STOP=1 \
    < "$REPO_ROOT/services/admin/infra/postgres/v3-client-release-grants.sql"
fi

# Apply Admin V2 -> V3 bridge SQL (idempotent guard: skip already-installed schemas)
$COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_v3 -v ON_ERROR_STOP=1 \
  < "$REPO_ROOT/services/admin/infra/postgres/v3-admin-read-grants.sql"

for bridge_pair in \
  "cdq_admin_session:v3-session-bridge.sql" \
  "cdq_admin_finance:v3-finance-bridge.sql" \
  "cdq_admin_account_audit:v3-account-audit.sql" \
  "cdq_admin_privacy:v3-privacy-evidence.sql" \
  "cdq_admin_reconciliation:v3-reconciliation-differences.sql"; do
  schema="${bridge_pair%%:*}"
  sqlfile="${bridge_pair##*:}"
  exists=$($COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_v3 -tAc "SELECT 1 FROM information_schema.schemata WHERE schema_name='${schema}'")
  if [ "$exists" != "1" ]; then
    echo "Applying bridge SQL: $sqlfile"
    $COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_v3 -v ON_ERROR_STOP=1 \
      < "$REPO_ROOT/services/admin/infra/postgres/$sqlfile"
  else
    echo "Bridge schema $schema already initialized; skipping $sqlfile"
  fi
done

echo "Refreshing idempotent reconciliation, monthly, and difference-resolution bridges..."
$COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_v3 -v ON_ERROR_STOP=1 \
  < "$REPO_ROOT/services/admin/infra/postgres/v3-reconciliation-differences.sql"
$COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_v3 -v ON_ERROR_STOP=1 \
  < "$REPO_ROOT/services/admin/infra/postgres/v3-monthly-bridge.sql"
$COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_v3 -v ON_ERROR_STOP=1 \
  < "$REPO_ROOT/services/admin/infra/postgres/v3-difference-resolution.sql"

echo "[5/5] Ensuring baseline legal documents exist in cundangqi_v3..."
$COMPOSE exec -T postgres psql -U "$PG_USER" -d cundangqi_v3 -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO legal_documents(kind, version, content, effective_at)
SELECT 'terms', '1.0.0', '存档期用户服务协议（初始生效版本）', now()
WHERE NOT EXISTS (SELECT 1 FROM legal_documents WHERE kind = 'terms');

INSERT INTO legal_documents(kind, version, content, effective_at)
SELECT 'privacy', '1.0.0', '存档期隐私政策（初始生效版本）', now()
WHERE NOT EXISTS (SELECT 1 FROM legal_documents WHERE kind = 'privacy');
SQL

echo "DONE: cundangqi_v3 (001..032 + V3 bridges) and cundangqi_admin (00..13) initialized."
