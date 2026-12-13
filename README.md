# 存档期云端统一后端与管理平台 (`Blacklake-Go/cundangqi`)

本仓库是「存档期」多端架构的**唯一权威后端与管理后台仓库**，支撑 **微信小程序、iOS/Android App、Web 用户前台、Admin V2 管理后台** 四端数据互通。

## 架构与目录边界

| 目录 | 职责 | 数据库 | 路由前缀 |
|---|---|---|---|
| `services/user-api` | 唯一用户业务后端（合流小程序 V3 + App V1 11 个移动端认证模块 + 迁移 `001`–`026`） | `cundangqi_v3` | `/api/v1/client/*`（已收口移除旧 `admin-*` 路由） |
| `services/admin` | 唯一管理后台（Admin V2 NestJS API + Next.js App Router） | `cundangqi_admin` + 最小权限桥接 `cundangqi_v3` | `/api/v1/admin/*` 与管理界面 |
| `apps/web` | 品牌官网、统一用户短信登录、静态工作台 | 用户会话由 `cundangqi_v3` 签发 | `/`、`/auth/login/`、`/workspace/` |
| `docs/api/client-openapi.json` | 三端前端唯一契约（89 条 `/api/v1/client/*` 接口，零 Admin schema） | — | — |
| `infra/deploy` | 独立隔离 Docker Compose、数据库初始化/备份脚本与 Nginx 模板 | 独立 `cundangqi-postgres` 容器 | 仅绑定 `127.0.0.1` |
| `tests/unified-bridge.test.mjs` | 跨服务联合集成测试（小程序 + App + `session_family` + Admin V2 桥接） | 临时隔离 PG | — |

## 关键不变式

1. **唯一业务数据库与统一用户 ID**：所有端（小程序、App、Web）通过已验证手机号与 `user_identity_credentials` 归属到同一个 `users.id`（UUID + 8 位不可变 Root ID），天然共享 `schedules`、`todos`、`clients`、`ledger_entries` 等业务数据。
2. **迁移谱系严格递增**：`services/user-api/database/migrations/001`–`020` 与小程序 V3 逐字节一致，严禁重写；App 端 `015-mobile-login`–`019-mobile-link` 已顺延重编号为 `021`–`025`。
3. **前后端解耦与三端独立**：小程序、App、Web 前端工程**不再各自维护 `apps/api` 或 `database/migrations`**，仅通过 `docs/api/client-openapi.json` 与云端 API Base URL 对接（详见 `docs/FRONTEND_INTEGRATION_GUIDE.md`）。
4. **安全隔离**：Client Bearer Token 与 Admin `__Host-cdq-admin` Cookie / TOTP MFA 严格隔离，互不承认；生产密钥仅存放于服务器 `chmod 600 .env`（已加入 `.gitignore`）。

## 本地验证命令

```bash
# 密钥扫描
pnpm check:secrets

# 全量构建与类型检查
pnpm build
pnpm typecheck

# 契约一致性检查（client-openapi.json）
pnpm check:contracts

# 全量数据库迁移演练（User API 001..027 + Admin V2 00..10）
pnpm db:check

# User API 单元测试 + 全量 222 项集成测试
pnpm test:user-api

# 跨服务联合集成测试（User API + Admin V2 桥接读写与会话撤销）
pnpm test:unified
```

## 云端隔离部署概览

1. 复制 `.env.example` 为 `.env` 并执行 `chmod 600 .env`，填写独立生成的随机数据库密码与 64 位十六进制加密密钥。
2. 启动独立数据库并初始化迁移与桥接角色：
   ```bash
   docker compose -f infra/deploy/docker-compose.yml --env-file .env up -d postgres
   ./infra/deploy/init-db.sh
   ```
3. 构建并启动全部服务（仅绑定 `127.0.0.1` 独立端口 `4301`/`4310`/`4311`/`4320`，数据库不暴露宿主机端口）：
   ```bash
   docker compose -f infra/deploy/docker-compose.yml --env-file .env up -d --build
   ```
4. 按需参考 `infra/deploy/nginx/cundangqi.supdance.com.conf.template` 配置反向代理与 HTTPS，并启用 `infra/deploy/backup-db.sh` 每日定时备份。
