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

echo "[2/5] Running User API migrations (001..034) on cundangqi_v3..."
$COMPOSE run --rm --no-deps \
  -e DATABASE_URL="postgresql://${PG_USER}:${POSTGRES_SUPERPASS}@postgres:5432/cundangqi_v3" \
  user-api node -e "import('./scripts/database.mjs').then(m => m.migrate(process.env.DATABASE_URL))"

echo "[3/5] Running Admin V2 migrations (00..14) on cundangqi_admin..."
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
SELECT 'terms', '1.1.0', $terms$一、服务内容与适用对象
「存档期」是一款面向个人主播、主持人、演员、艺人、平面模特及自媒体创作者的商务档期与收支管理工具，提供待办工作台、排期录入与冲突检测、多维日历视图、客户与商务跟进、分模式计价与收支记账、月度对账及个人资料跨端同步服务。
二、账号授权、多端登录与使用规范
1. 您可通过微信小程序授权登录，并可按需通过微信官方手机号授权、短信验证码或已启用的第三方登录方式将微信小程序、Web 端与 App 关联至同一账户。
2. 微信登录仅使用服务端核验的 OpenID 标识您的账户，我们不会也无法获取您的私人微信号。您应妥善保管账号及登录设备安全。
3. 您在服务内录入的档期、客户、报价、流水、对账单及个人资料均由您自行管理并对其真实性、合法性负责，不得用于违法违规用途。
三、数据归属与免责说明
1. 您录入的全部档期、账单、客户及个人资料数据归您本人所有，可随时通过应用内导出功能备份。
2. 本服务提供的冲突检测、费用汇总与月度对账单仅作为个人商务辅助记录，实际合作结算以您与合作方签署的书面合同或双方确认凭证为准。
四、协议变更、注销与联系我们
如因业务升级修订本协议，我们将在登录页及「个人中心 → 隐私与安全」显著提示最新版本。您可随时查阅生效版本、申请个人数据导出或注销账号。$terms$, now()
WHERE NOT EXISTS (SELECT 1 FROM legal_documents WHERE kind = 'terms' AND version = '1.1.0');

INSERT INTO legal_documents(kind, version, content, effective_at)
SELECT 'privacy', '1.1.0', $privacy$一、我们收集的信息范围与授权方式
1. 微信登录身份标识（OpenID）：在您阅读同意本说明并点击「一键登录」时，用于创建与识别您的统一账户；我们不会也无法读取您的私人微信号、好友列表或聊天记录。
2. 个人头像与称呼（姓名、艺名/昵称）：仅在您主动点选「选择微信头像」、相册上传或在输入框中填写时收集，用于在个人中心、Web 工作台及管理核验中展示；您可以随时修改或跳过。
3. 手机号码（选填）：仅在您主动点击微信手机号授权或短信验证码验证时收集，用于将您的微信小程序、Web 端与 App 安全关联至同一账户；跳过绑定不影响微信小程序内基础使用。
4. 您主动录入的业务数据：包括排期时间、待办事项、客户联系人、商务跟进、收支记账、对账单、职业类型及个人形体资料，仅用于为您提供管理、跨端同步与个人导出服务。
二、数据存储、加密保护与权限说明
1. 敏感身份凭证（如 OpenID、手机号）及个人联系、形体资料均采用加密传输与加密存储，管理后台仅按最小权限展示脱敏信息，绝不向任何第三方出售或非法共享。
2. 头像选择与相册权限仅在您主动更换头像、上传素材或保存图片时申请调用，您可随时在系统或微信设置中关闭授权。
三、您的查阅、更正、导出与注销权
您可随时在「个人中心 → 个人资料」修改头像、姓名、艺名/昵称及其他信息，并可在「个人中心 → 隐私与安全」中申请个人数据导出或永久注销账号。$privacy$, now()
WHERE NOT EXISTS (SELECT 1 FROM legal_documents WHERE kind = 'privacy' AND version = '1.1.0');
SQL

echo "DONE: cundangqi_v3 (001..034 + V3 bridges) and cundangqi_admin (00..13) initialized."
