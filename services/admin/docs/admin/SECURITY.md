# Phase 1 管理员安全

## 2026-12-15 · 超管密码认证

- 服务端从数据库读取当前角色。`role_super_admin` 通过密码签发 8 小时会话，记录 `password_verified_at`，不会进入 TOTP 或恢复码交换；超级管理员在整个登录会话内访问敏感页面和操作时无需重复验证密码。其他角色只有在第二步完成后取得管理员会话，普通会话刷新不延长 15 分钟的敏感操作确认窗口。财务及权限等操作原有的独立审批继续执行。
- 登录后可在侧栏打开「修改密码」，由 `POST /api/v1/admin/auth/password/change` 校验当前密码，撤销同一账号所有会话及尚未使用的重置码。忘记密码继续走 `/reset-password`，由 SMTP 或企业邮件网关发送 10 分钟单次码。2026-12-19 经用户批准，生产新密码规则改为 8–128 字符、拒绝纯空白，不要求字符组合且不再拦截原常见口令列表；登录限流、会话保护和其他角色 MFA 保持不变。旧密码哈希与旧密码输入兼容，密码和重置码均不写入审计正文。[发布证据](../evidence/password-policy-20261219/README.md)
- `15-admin-password-sessions` 追加会话字段并吊销超管旧会话。既有超管的历史 TOTP 种子及恢复码保留供回滚和获批的角色转换，新策略下无法用于超管登录。新超管不登记第二因子。没有登记 TOTP 的超管转入其他角色之前须由运维完成受控登记，防止转角色时失去登录能力。
- 上线前准备数据库备份和现有超管回滚凭据，先应用迁移，再切换 Admin API 与 Web 并测试两类账号及双人审批。回滚时先停用候选版本并切回上一版应用，再降级迁移以吊销密码会话。新建的无 TOTP 超管如果需在旧版本登录，须通过运维登记 TOTP。生产发布与真实邮件重置已验证，历史凭据保留作回滚用途。[生产验收](../PROGRESS_LOG.md#2026-12-15--超管邮箱更正与真实邮件重置--accepted)

## 审计与实施顺序

2026-12-12。当前工作目录起初只有规范与设计包，未发现已有 Admin 应用、管理员账户或测试记录。相邻用户端工程的 0001_init.sql 及 auth 模块包含普通用户、微信登录和 refresh_tokens，不能用于管理员登录。只在本地独立 PostgreSQL schema 增量添加 admin_ 表，不修改原用户身份。以 MASTER_ADMIN_DEVELOPMENT_PROMPT、SOURCE_ADMIN_TURBOREPO、SOURCE_ADMIN_RBAC、ADMIN_API_DATABASE_BLUEPRINT 为准。

1. 先建立可回滚管理员身份、登录凭证、会话、权限、限流、审批和追加式审计表。
2. 接入 Nest 全局守卫，默认拒绝未声明访问条件的接口。公共入口也校验请求来源、访问频率和白名单。动态权限在业务服务按当前角色和权限二次校验。
3. 独立的密码及 MFA，两段会话隔离、重放保护、轮换、密码重置、一次性恢复码。生产未配置企业 SSO 或邮件服务时不得声明成功。
4. 高危请求在同一数据库事务内写入申请、复核、业务变更和审计。敏感数据调阅与导出授权由对应 Domain 校验工单、对象、范围及期限。
5. 独立测试实际 PostgreSQL 上的登录、认证挑战、过期、越权、跨站拦截、限流、复核分离与审计不可修改。关注多副本、并发使用同一动态码、密码重置与会话并发等风险。

## 部署前配置与本地账号

- 数据库运行 00 基线及增量迁移。API 设置 `DATABASE_URL`、`ADMIN_MFA_KEY`（离线生成独立 32 随机字节，以 64 位 hex 注入，禁止入库、入源码或日志）与唯一 `ADMIN_ORIGIN`（如本地 `http://localhost:3000`，无尾斜杠）。密钥丢失将使已有 TOTP 种子无法解密，请在独立密钥管理系统保管、备份并受控轮换。
- 构建后从仓库根目录运行 `node apps/api/dist/security/provision.js`。仅限本机、非生产、已迁移的 PostgreSQL。通过进程环境安全注入上述数据库与密钥、`ADMIN_EMAIL`、`ADMIN_NAME`、`ADMIN_ROLE`（八个内置角色之一）、`ADMIN_PASSWORD`（规则见上）、`ADMIN_TOTP_SECRET`（认证器安全生成的 20 字节随机种子，32 个 Base32 大写字符，无填充）。可选 `ADMIN_RECOVERY_CODES` 取 1–10 个独立的随机恢复码，以逗号分隔，每项至少 128 位熵、22–64 个 URL 安全字符。不要把明文参数写入命令历史。已存在的有效或禁用账号不会被覆盖。本机双人复核需两个不同管理员及各自的 MFA。
- 通过同源反向代理访问 `/api/v1/admin/auth`。Cookie 仅限当前主机，始终使用 Secure、HttpOnly、SameSite=Strict 和 Path=/。本机浏览器应使用 localhost，其他环境必须 HTTPS。非读取请求要求 Origin 精确匹配且带请求体时只接收 JSON。
- 先 POST login 获得 5 分钟挑战，再 POST mfa 以 6 位动态码或单次恢复码签发 8 小时管理员会话。TOTP 每 30 秒更新，容忍前后各一个时间片，已使用及更早时间片拒绝。恢复码登录后高危操作仍需 TOTP。15 分钟后以当前会话 POST mfa 完成升阶。GET me 以服务器会话与数据库授权为准。POST refresh 轮换，保留原到期时间和 MFA 时间。POST logout 撤销。密码重置撤销包括挑战在内的全部旧会话。
- POST reset/request 需 `ADMIN_MAIL_URL`（HTTPS）和 `ADMIN_MAIL_TOKEN`，以 Bearer 和 JSON 调用企业邮件网关，传递 to、template=admin-password-reset 和 code。网关须用 2xx 表示已接收任务。缺配置或网关失败返回 503。POST reset 使用邮箱、8 位验证码和新密码。企业 SSO、外部邮件投递均未联调。此处未启用 SSO 登录。
- 全局 admin_ip_allowlist 默认为空。未配置反向代理真实 IP 信任链和独立应急通路，不开放在线编辑，当前只信任直连地址。启用前由两名管理员核对网段、代理配置、独立运维入口与批准的恢复脚本。在隔离环境先验证错误网段可从应急入口恢复到已备份配置，经审批再单独部署。禁止依赖未经验证的 X-Forwarded-For。
- 角色关联表只在新角色创建时按内置矩阵填充。每次请求按数据库授权与内置上限的交集计算权限。审批使用事务内锁、唯一请求键和不同审批人约束。高危业务与审计必须同事务执行。审计表及审批决定表的 UPDATE、DELETE、TRUNCATE 触发器提供应用数据库层追加保护，不具备抵御数据库所有者权限的外部 WORM 能力。
- 回滚按迁移号倒序执行，降级前独立备份并核验账号、审批与审计数据的可恢复性。不得对有业务记录的生产库直接执行删除表结构的 down 脚本。

## Phase 1 验证

本机真实隔离 PostgreSQL，`pnpm exec vitest run tests/security.test.ts` 通过 5 项，含 TOTP 向量、并发兑换、CSRF、未登录与普通会话、Cookie 轮换、恢复码、重置吊销、脱敏、限流、双人审批、回滚与追加式保护。重置测试只写入隔离库的验证码哈希，未向任何邮箱发信。外部服务验收及生产部署未执行。

## Phase 8 系统治理范围

继续使用 01 身份和审批表、core 的事务查询和权限断言。08 只增加待激活状态、待审核新账号资料、已撤销的矩阵授权、全局设置版本、备份目录与人工恢复工单。变更均经双人审核，批准前复查资源版本和权限，审批与执行一并回滚。身份变更撤销该账号全部会话。管理员不能发起或审批本人权限变更。禁止通过矩阵扩展内置授权上限、禁用超级管理员角色或关闭强制 MFA。IP 白名单在线编辑保持关闭。

验证目标包括九页查询、无权限拒绝、待激活不可登录、角色变更后撤销、并发审批冲突、不可重放、配置版本和恢复工单，以及临时 PostgreSQL 的停库加密备份和隔离恢复。没有生产备份服务时目录应为空，审批只创建待人工执行工单。

### 系统变更与回滚

- 统一云端部署可通过运行中的 Admin API 容器执行 `node apps/api/dist/security/provision.js --bootstrap-first`。该命令从标准输入接收包含邮箱、姓名、角色、密码、TOTP 种子和可选恢复码的 JSON，仅允许向空的 `cundangqi_admin` 库登记首位超级管理员。容器执行需要运维权限，凭据经 SSH 标准输入传输。初始化成功会追加审计，之后由常规管理员审批流程管理账号。
- 管理员创建申请经审批后仅登记为 `pending_enrollment`，不生成默认密码、恢复码或种子。通过上面的本地 CLI 为同邮箱、姓名和角色的待激活账号设置凭证。生产正式入职验证和凭证分发需由独立受控流程完成。回滚 08 前先核查未激活记录，存在待激活时迁移将因旧状态约束而拒绝降级。
- 版本、功能开关、维护窗口、Agent 配置、授权 Scope 等审批保存待变更资源的当前版本或影响范围。审批执行时重新获取数据库记录和父资源锁，比对申请快照，不一致则返回冲突并保持业务状态。页面隔离和审批权限同时生效，具备共享模块审批键不会获得其他页面审批权。
- 工单联系方式在数据库投影阶段脱敏后再筛选。邮件、电话及带标识词的常见凭据可识别，自由文本仍可能包含不可自动识别的敏感信息，请勿在业务表单中粘贴密钥或原始证件资料。

### 恢复演练

本机空库生成业务及审计哨兵，关闭临时 PostgreSQL 后压缩其完整数据目录，使用独立临时密钥进行 AES-256-GCM 认证加密，再验证损坏数据被拒绝，解密到另一个新目录并重新启动 PostgreSQL。恢复后核验业务行与审计行对应关系，自动清理本次临时材料。仅证明同平台、同版本、停库全量恢复路径。未执行生产快照、在线恢复、PITR、异地灾备、生产密钥恢复或外部不可变归档。

## Phase 8 实测记录

2026-12-12，本机独立 PostgreSQL 19.0。基于 HTTP 及 Domain 的自动化验证，浏览器验收另记。

| 命令 | 结果 |
|---|---|
| `pnpm exec vitest run tests/system.test.ts tests/security.test.ts --no-file-parallelism` | 2 files / 10 tests passed，19.64s。含系统九页、权限收回与恢复、审批失效、身份变更、人工恢复请求及停库恢复演练 |
| `pnpm exec vitest run tests/security-review.test.ts`（修复前） | 4/4 failed，9.31s。审批列表出现超范围数据，配置和灰度回滚仍接受旧申请，工单包含明文联系方式 |
| `pnpm exec vitest run tests/security-review.test.ts tests/qa.test.ts tests/security.test.ts tests/system.test.ts --no-file-parallelism` | 4 files / 25 tests passed，65.95s。包含修复后四项及其他审核和安全用例 |
| `pnpm exec vitest run tests/security-review.test.ts`（扩展后） | 1 file / 5 tests passed，11.10s。追加 Dashboard 授权范围及 OAuth 授权人群变化后拒绝旧审批 |
| `node scripts/database.mjs` | isolated up + repeat + down to shared baseline + up passed。含 00、01、02、03、05、06、07、08 八份迁移，未连接既有业务库 |
| `node scripts/check.mjs` | dependency boundaries, source secret patterns, UI safety, migration pairs passed |
