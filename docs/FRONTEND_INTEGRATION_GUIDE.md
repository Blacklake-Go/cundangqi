# 存档期三端前端独立对接手册

本文档面向 **微信小程序、iOS/Android App、Web 用户前台** 三个独立前端工程，明确唯一云端 API 地址、契约协作规则及待开启的外部依赖清单。

---

## 1. 唯一云端 API 配置

三端前端均只对接统一用户业务接口 `/api/v1/client/*`，**严禁**调用 `/api/v1/admin/*` 或混用管理员凭据。

| 前端工程 | 环境变量 / 配置项 | 云端生产值 | 说明 |
|---|---|---|---|
| **微信小程序** | `CDQ_API_ORIGIN` | `https://todo.supdance.com` | 所有请求路径拼在 `/api/v1/client/*` 下；需先在微信公众平台配置 request 合法域名（`cundangqi.supdance.com` 仅作兼容重定向别名） |
| **App（iOS / Android）** | `EXPO_PUBLIC_API_ORIGIN` | `https://todo.supdance.com` | 复用移动端短信登录、Apple/Google 登录、账号绑定/解绑/冲突合并及全部业务接口 |
| **Web 用户前台** | `apps/web/config.js` 中 `API_BASE_URL` | `/api/v1/client`（同域）或 `https://todo.supdance.com/api/v1/client`（独立托管） | 通过 `window.__CDQ_CONFIG__.API_BASE_URL` 注入，禁止硬编码域名 |

### 统一请求约束
- **认证头**：`Authorization: Bearer <access_token>`（由 `/api/v1/client/auth/*` 签发，有效期 15 分钟，通过 `/api/v1/client/auth/refresh` 轮换并保持 `session_family`）。
- **幂等键**：所有 `POST` / `PATCH` / `DELETE` 写请求必须携带 UUID 格式的 `Idempotency-Key` 请求头。
- **请求追踪**：服务端统一返回 `X-Request-Id` 与 `Cache-Control: no-store`，排查问题时请保留 `request_id`。
- **金额与时间**：金额统一使用十进制字符串（如 `"3200.00"`），时间统一传 ISO-8601。
- **禁止客户端自报 `user_id`**：用户数据归属完全由服务端已验证会话决定。

---

## 2. 三端日常开发的契约协作规则

1. **唯一后端来源**：所有后端接口与数据库迁移只在 `Blacklake-Go/cundangqi`（`services/user-api` 与 `services/admin`）演进；小程序、App、Web 前端仓库**禁止**再维护本地 `apps/api` 或 `database/migrations`。
2. **同步 OpenAPI 契约**：
   - 权威契约文件：`docs/api/client-openapi.json`（由 `services/user-api/scripts/openapi.mjs` 从 NestJS 控制器与 Zod Schema 自动校验生成，当前包含 89 条 `/api/v1/client/*` 接口）。
   - 前端拉取更新时，仅需同步 `docs/api/client-openapi.json` 或 `@cundangqi/contracts` / `@cundangqi/api-client` 的客户端导出，各端按需调用自己已上线的页面接口，功能完整度差异互不阻塞。
3. **向后端提增量需求的流程**：
   - 仅在 `Blacklake-Go/cundangqi` 提交 PR：新增迁移严格向后追加（`026-*` 起，绝不改写 `001`–`025`）。
   - 保持现有 `/api/v1/client/*` 字段向后兼容（新增字段设为可选或提供默认值），避免破坏另两端的既有调用。
   - 合并前必须通过 `pnpm verify`（含密钥扫描、构建、类型检查、OpenAPI 契约一致性、迁移演练、User API 集成测试与 Admin V2 桥接联合测试）。

---

## 3. 尚未开启的外部依赖清单（生产上线前逐项补齐）

未填写正式凭据前，服务端对应接口会**显式返回 `503` 受限状态**，绝不伪造成功或静默降级：

| 依赖项 | 所需环境变量 / 外部动作 | 影响范围 |
|---|---|---|
| **域名 DNS 与 HTTPS 证书** | 已完成：`todo.supdance.com` 与 `cundangqi.supdance.com` 均指向 `43.133.253.76`，已签发 SAN Let's Encrypt 证书并统一规范重定向至 `https://todo.supdance.com` | 四端 HTTPS 可达性、小程序合法域名、Admin `__Host-*` Secure Cookie |
| **微信小程序配置** | 配置 `WECHAT_APP_ID`、`WECHAT_APP_SECRET`，并在微信公众平台登记 `https://todo.supdance.com` 为 request 合法域名 | 小程序微信登录与手机号授权绑定 |
| **火山引擎短信（SMS）** | 配置 `MOBILE_SMS_PROVIDER=volcengine`、`MOBILE_SMS_VOLCENGINE_ACCESS_KEY_ID`、`MOBILE_SMS_VOLCENGINE_SECRET_ACCESS_KEY`、`MOBILE_SMS_VOLCENGINE_SMS_ACCOUNT`、`MOBILE_SMS_VOLCENGINE_TEMPLATE_CODE_KEY`、`MOBILE_SMS_VOLCENGINE_{CN,INTL}_SIGN` 及对应用途模板 ID | 小程序、Web、Mac、App 手机号登录/注册，以及 App 换绑、解绑、账号冲突核验与 OAuth 手机绑定 |
| **Apple / Google OAuth** | 配置 `APPLE_CLIENT_ID`、`APPLE_TEAM_ID`、`APPLE_KEY_ID`、`APPLE_PRIVATE_KEY`、`GOOGLE_CLIENT_ID`、`GOOGLE_ANDROID_CLIENT_ID` | iOS Sign in with Apple、Android Google Credential Manager 登录与绑定 |
| **Admin 初始超管初始化** | 在云端容器内交互执行 `provision` 注册首位 `role_super_admin`（独立强密码 + 32 位大写 Base32 TOTP 认证器种子）；涉及双人复核审批时需登记两名独立管理员 | Admin V2 生产登录与高危审批 |
