# 存档期 Admin V2.0

本地管理端工程。Next.js App Router、NestJS、TypeORM、PostgreSQL，基于 pnpm workspace 与 Turborepo。原始目标见 [Admin 主指令](docs/admin/MASTER_ADMIN_DEVELOPMENT_PROMPT.md)，当前验收范围见 [TASK_STATE](docs/TASK_STATE.md)。本仓库没有生产环境或用户端发布配置。

## 本机启动

使用 Node 24、pnpm 11.25.0、Python 3 及 unzip。依赖和浏览器仅首次或锁文件改变后安装。在项目根目录运行。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
pnpm provision
pnpm dev
```

用浏览器打开 [localhost 管理端](http://localhost:3000/login)。首次使用先运行交互式 `pnpm provision`，已有开发服务运行时也可从本机另一终端执行。该命令只操作本机开发数据库。输入独立管理员姓名、企业邮箱、角色、密码和认证器种子，密码与种子不会回显。初始管理员使用 `role_super_admin`。种子须为独立生成、已存入本人的认证器的 32 位大写 Base32（无填充），登录第二步填 6 位 TOTP。双人复核要登记两名独立管理员。没有预置密码、固定验证码或绕过登录入口。不能用普通用户登录。

`pnpm dev` 运行之前构建的 Next 产物、Nest 应用及持久化 PostgreSQL，仅绑定本机。Web 占用 3000，API 为 4100，数据库为 55372。浏览器使用 localhost 以符合开发环境 Secure Cookie 约束。开发库和本机密钥保存在受 Git 忽略的 .local 下，勿共享、清空或提交。修改代码后重跑构建再启动。Ctrl+C 关闭。首次运行会创建真实空库，只有内置角色权限与五端产品登记，无演示业务数据。

## 校验

在本机开发服务停止时运行 `pnpm verify`。脚本检查设计包摘要、路由、依赖边界、常见密钥模式、构建、OpenAPI 与 SDK 漂移、类型、lint、迁移、Vitest 和 Playwright。测试仅使用独立的临时 PostgreSQL 及专用管理员，运行后清理。E2E 独占 3117 和 4100，使用已构建产物。开发服务有一个数据库连接不代表该环境已接入既有用户系统。

- [页面与接口映射](prototype-inventory.json) 包含 71 个入口。角色限制、动态参数和高危升阶取自 [路由数据](packages/admin-permissions/src/routes.json)。验收字段在人工复核前保持 pending。
- [OpenAPI 3.1](docs/admin/openapi.json) 是交付给调用方的契约。经 Zod DTO 和路由注册表生成。先构建相应包，再运行 `node scripts/openapi.mjs`、`pnpm exec openapi-typescript docs/admin/openapi.json -o packages/api-client/src/generated.ts`、`node scripts/coverage.mjs` 和 `pnpm build`。管理端 SDK 仅从 @cundangqi/api-client/admin 引入。读取结果中的 rows 为各页专属投影，当前契约只约束共同分页结构。
- [数据库运行边界](infra/LOCAL_DATABASE.md)、[身份与安全](docs/admin/SECURITY.md)、[账务及身份口径](docs/admin/CORE.md)、[独立 QA](docs/evidence/QA.md)、[设计复核](docs/admin/VISUAL_REVIEW.md)。
- 原型脚本不参与运行。企业 SSO、通知送达、应用商店、AI 平台官方验证、外部监控和生产备份都需要真实独立配置。审批通过仅能执行已实现的管理端动作。

开发服务运行时，可用 `CDQ_ISOLATED_E2E=1 pnpm verify` 在另一个 Next 构建目录和独立临时库运行检查。该模式使用 Web 3117、API 4417，截图与报告保存至 .local/visual-e2e。

V3 业务联调使用独立 Admin 库和 V3 业务库。独立启动 Admin API 时可向 `ADMIN_V3_READ_DATABASE_URL` 注入 V3 专用只读账号的连接。启用后，已适配页面及用户脱敏导出读取 V3，导出审批、授权和审计保存在 Admin 库。[Phase 11 复现命令与验收](docs/admin/PHASE11_SHARED_API.md#v3-小程序端写入与-admin-回读)

V3 会话撤销使用单独的 `ADMIN_V3_SESSION_DATABASE_URL`。该连接仅供会话撤销命令使用，并要求与读取连接匹配同一个 V3 数据源。[会话命令与回退](docs/admin/PHASE11_SHARED_API.md#v3-原生会话撤销)

V3 财务调整及月结使用 `ADMIN_V3_FINANCE_DATABASE_URL` 和经核验的管理员映射，同时保留 Admin 双人复核。月结通过单独的 SQL 授权启用。[财务复核与回退](docs/admin/PHASE11_SHARED_API.md#admin-发起-v3-月结)
