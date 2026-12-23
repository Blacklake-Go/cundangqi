# 存档期 Admin V2.0 · 当前断点

## 2026-12-19 · 管理员密码长度调整

- 原始目标：管理员新密码最少 8 个字符，并将 `support@supdance.com` 密码重置为账号持有人指定的值；密码明文不写入项目或证据。
- 密码重置：`verified`。生产账号处于 active，角色为超级管理员；已按账号持有人要求重置并实测 HTTPS 登录、超管身份和退出均为 200；操作事务追加审计，当时有效旧会话和重置码均为 0。
- 8 位规则：`verified`（本机及生产）。经用户批准，`admin-password8-20261219T080130Z` 已发布；线上实际账号登录、改密/重置页面、7/8 字符校验边界和退出均通过。全量单测及集成 66/66、专项 Chrome E2E、类型、Lint、构建和契约检查通过。部署时持有管理后台及全站维护锁，只切换 Admin API 和 Web；并行分享封面发布的 17 份数据库迁移在切换前后保持不变，用户 API 镜像保持不变。
- 验收 `pending`：`pnpm check` 仍因已有 `pages.json` 与设计源的三个业务页面列名差异失败；尚无独立 QA 人员签收，认证页原型逐项视觉验收未完成。不能将本次任务标为 `accepted`。
- 断点与发布记录：[测试证据、线上验收和回滚信息](evidence/password-policy-20261219/README.md)。候选基于现网镜像源码，未打包其他工作树改动；不迁移数据库，不改会话、角色和 MFA 规则。并行分享封面候选基于旧后台镜像，后续发布前必须合入本次密码规则并重新验证。将最低要求降到 8 位并取消原有常见口令黑名单会增加被猜测的风险。

2026-12-12。原始目标以 [Admin 主指令](admin/MASTER_ADMIN_DEVELOPMENT_PROMPT.md) 和 [验收要求](admin/ADMIN_ACCEPTANCE.md) 为准。独立 Git 分支 feat/admin-v2，本地保存，未发布。用户端仅保留目录。起始代码、资料和相邻小程序工作树的审计见 [启动记录](PROJECT_MASTER_PLAN.md)。

| 阶段 | 状态 | 已有证据和范围 |
|---|---|---|
| P0 | verified | [源审计](evidence/phase0.txt)、[71 路由](../packages/admin-permissions/src/routes.json)、[页面清单](../prototype-inventory.json) |
| P1 | verified | 管理员登录、强制 MFA、会话、撤销、审批、角色和审计专项，[安全记录](admin/SECURITY.md) |
| P2 | in_progress | 已有 71 页，首屏对照、路由和布局检查通过；[严格还原待验](admin/VISUAL_REVIEW.md) |
| P3 | in_progress | Dashboard 和用户查询、九 Tab、审批与导出已验证；带历史业务合并及注销后续流程待接通 |
| P4 | verified | 业务监管、结算调整、不可变快照、一次性导出专项。[口径](admin/CORE.md) |
| P5 | implemented | [独立 QA](evidence/QA.md) 验证登记、复核、人工回滚和灰度，终端消费未验证 |
| P6 | in_progress | 公告、工单、授权队列、协议版本、留存指标专项。第三方送达 blocked |
| P7 | in_progress | 平台治理、工具策略、连接吊销、调用审计等已验证。真实兼容认证 blocked |
| P8 | in_progress | 本地权限变更、系统页、审计和冷备恢复已验证；最终验收及生产准备待完成 |

accepted 数为 0。状态仅对应表内验证范围。未执行项目按 not_run 管理。未配置外部凭据、真实部署和生产操作见 [未闭合项](KNOWN_ISSUES.md)。本轮记录见 [工程日志](PROGRESS_LOG.md) 和 [本地测试输出](evidence/domain-tests.txt)。

恢复时先运行 git status 和 git log，在仓库根执行 pnpm verify。优先按首轮审阅和最新截图补齐专属交互，再逐一核查真实用户系统的身份、撤销与脱敏数据接入。禁止用旧项目测试代替本库实测，禁止直接对既有数据库执行空库基线。

### 最近一次验证

- [pnpm verify](evidence/verify.txt) 通过。之后增补的合并及注销浏览器用例单独通过，总计覆盖 7 个浏览器场景。登录后 66 个页面均经过两档宽度验证，5 个独立认证和异常页面也已截图。
- [财务及用户交互](evidence/business-browser.txt) · [合并与冷静期](evidence/privacy-browser.txt) · [指标复测](evidence/metrics-tests.txt) · [最新截图](evidence/screens.md) · [开发服务检查](evidence/local-smoke.txt)。
- 全套自动化、二次定位与手工验收是不同结论。待复核部分见 [首轮差异及复测](admin/VISUAL_REVIEW.md)。远程 CI、真实授权、外部送达、生产恢复与部署均为 not_run。保留本机预览时用 `CDQ_ISOLATED_E2E=1 pnpm verify`，隔离 API 在 4417 运行。

## Phase 9–14 续作

| 阶段 | 状态 | 当前断点 |
|---|---|---|
| P9 | in_progress | [用户增长周期与职业分布](admin/PHASE9_ACCEPTANCE.md#用户增长周期与职业分布)已复测。逐页产品验收仍待完成 |
| P10 | in_progress | [V3 019 迁移谱系复核](admin/PHASE10_DATABASE_COMPATIBILITY.md#v3-019-迁移谱系复核)通过双向基线保护。权威业务库仍待确认 |
| P11 | in_progress | 账户复核、候选冷静期、用户审计、工作台、原生对账差异与销项双人复核、以及 [V3 总览](admin/PHASE11_SHARED_API.md#v3-总览指标与趋势)已隔离验证。真实身份和合同证据、用户自助数据交付、到期作业及权威环境待验 |
| P12 | in_progress | 统一用户 API 已在 `supdance-prod` 正式启用 `GET /api/v1/client/release-config` 与最小权限只读角色 `cdq_v3_client_release`（`RELEASE_ENV=PROD`，默认兼容模式 `RELEASE_ENFORCE_BUSINESS_REQUESTS=0`），Web 工作台已上线 `X-Client-Version` 请求头与发布/维护配置消费，跨服务测试覆盖 `400`/`426`/`503` 与 `session_family` 边界。小程序/App 客户端发版携带版本头、商店元数据及外部 AI 认证待外部条件就绪后验收 |
| P13 | verified | 统一仓库根目录 CI（`d85664b`）全绿通过，主仓已同步第三方登录管理台与迁移 `11-social-auth`（60 项受限角色单测、10 项交互、66 路由视觉回归全通过）。线上 `preflight-prod.sh` 实测 **0 失败 0 警告**（2 名活跃 MFA 超级管理员、根分区 68%、12 份迁移校验和、`cdq_admin_app` 最小权限、TLS 与 5 项 HTTPS 探活全通过） |
| P14 | in_progress | `034-deletion-anonymization` 与注销 15 天冷静期到期自动匿名化作业已实现并部署上线 `supdance-prod`（Admin 14 份迁移、V3 34 份迁移，客户端 OpenAPI 108 条路径），线上 `https://todo.supdance.com` 已实测全部 **66/66 条受保护 Admin API 路由返回 `200`** 及 **68/68 管理台页面 SSR 正常**。剩余暂缓外部凭据接入、客户端 `X-Client-Version` 发版切换与逐页产品人工签收（`accepted`）待完成 |

09–14 继续沿用 06dc96d 的验证证据及版本链。小程序预览库与 Admin 开发库仅做只读目录和聚合核查。

### 统一云端续作（2026-12-14）

- P11 `in_progress`。V3 模式下全部 **66/66 受保护路由（71/71 总路由）已实现零 `503` 全量可用**。新增 `13-v3-agent-audience` 迁移（总计 14 份 Admin 迁移），按 `audience` 隔离 `user_agent_connections` 与 `agent_call_logs`，完整打通 `ADMIN-AG-008`（用户连接与撤销）、`ADMIN-AG-009`（调用审计）、`ADMIN-AG-010`（使用分析）以及 `ADMIN-AG-001` 实时计数，全部通过双视口浏览器与受限角色单测。
- 范围优先级调整（2026-12-14 用户确认）。企业 SSO 暂停开发，短信与第三方登录因外部资质申请暂缓并移至最后收尾，优先推进 Web 端管理员后台与用户后端的核心功能、数据库与路由映射联调。
- P11 `in_progress`。`ADMIN-USER-008`（身份合并审核）接入 V3 原生 `user_merge_records` 只读队列及源账户实时业务计数，写操作按只读边界返回 409，17 项 V3 浏览器场景（含 `ADMIN-DATA-002..005` 与 `ADMIN-USER-008` 双视口）通过。
- P12 `in_progress`。统一用户 API 挂载 `GET /api/v1/client/release-config`（客户端 OpenAPI 90 路径）及可选业务请求强制守卫（`RELEASE_ENFORCE_BUSINESS_REQUESTS=1`），以 `cdq_v3_client_release` 只读角色执行 `400` 缺头校验、`426 UPGRADE_REQUIRED`、`503 MAINTENANCE`（含 `session_family` 刷新延续与维护重开边界）及失权 `503`，跨服务集成测试全绿。
- P13/P14 `in_progress`。根目录 CI 在 `ubuntu-24.04` 连续通过，修复 `.gitignore`/`.dockerignore` 漏打 `/system/backups` 页面并同步上线，线上 `cdq_admin_app` 应用 `runtime-grants.sql` 最小权限加固，生产恢复演练检出 3 条历史冒烟孤儿外键记录待批准清理。

### 统一云端续作（2026-12-15）

- 超管登录与敏感操作降低验证门槛 `verified`。生产已发布 `admin-session-20261215T063049Z`：8 小时密码会话内敏感操作免重复验证，其他角色保留 15 分钟确认；单账号登录限流为 5 分钟 20 次且成功后清零。64 项后端测试、6 项浏览器测试与生产编译/HTTPS 复核通过，用户 API 和 16 份迁移未变。[生产证据](docs/PROGRESS_LOG.md#2026-12-15--超管登录与敏感操作降低验证门槛--verified)
- QQ 官方 SDK 登录与跨端身份统一 `verified`（代码、隔离与生产部署验证）。`/oauth2.0/token` 启用 `need_openid=1` 单次取 OpenID；桌面端接入官方 `QQLogin` CDN 弹层，移动端和加载失败回退 OAuth；迁移 035 支持 `qq_unionid` 与 OpenID 双身份绑定，发现跨用户冲突时阻止重复账号，Admin 的 UnionID 开关默认关闭。专项集成、单测、迁移往返、跨服务桥接、Admin 配置测试、构建/类型/Lint、OpenAPI 与 Playwright 验证通过；生产已发布 `qq-login-sdk-20261215T070522Z`（迁移 35/35、HTTPS 与真实 `QQLogin 1.0.6` 组件加载通过）。真实 QQ 账号授权与 UnionID 真实跨应用联调 `blocked`，分别等待账号持有人完成授权与 QQ 权限；预检仅有根分区 92% 警告。[验证记录](docs/PROGRESS_LOG.md#2026-12-15--qq-官方-sdk-登录与跨端身份统一--verified)
- QQ 头像与昵称回填补修 `verified`（本地验证，生产发布待授权）。修复 `http://*.qlogo.cn` 头像地址被 HTTPS 校验过滤的问题，优先保存 100×100 头像并回退 40×40；昵称为空时写入 QQ 昵称。已有 QQ 用户需重新登录后回填。
- 后台密码保存兼容与普通 Web QQ、抖音登录入口 `verified`。隔离浏览器已验证表单自动填充、浏览器保存接口调用和第三方按钮，真实保存弹窗及发布 `not_run`。生产两渠道未开放。[验证记录](docs/PROGRESS_LOG.md#2026-12-15--浏览器保存后台密码与普通登录入口--verified)
- 普通登录页品牌图标与微信去重 `verified`。生产已上线，Chrome 与 390/1440 视口确认单一微信入口、QQ 企鹅和彩色抖音音符图标；QQ 当前可用，抖音暂未开放。[生产验证](docs/PROGRESS_LOG.md#2026-12-15--普通登录页品牌图标与微信入口去重--verified)
- 普通登录页无描边优化与正式品牌 Logo `verified`。已发布生产，320/390/1440 宽度无溢出，静态/焦点均无描边，修复图标错位、手机号预填误校验、二维码轮询与重复文案；真实 Chrome 已确认。[生产验证](docs/PROGRESS_LOG.md#2026-12-15--普通登录页无描边重构与品牌-Logo-替换--verified)
- 超管认证生产发布 `verified`。迁移 15、Admin API 和 Web 已上线，生产密码直登、改密、会话撤销及原密码恢复通过。[生产证据](docs/PROGRESS_LOG.md#2026-12-15--超管认证生产发布--verified)
- 超管邮箱更正和邮件重置 `accepted`。新邮箱 `support@supdance.com` 已通过原密码登录、真实收件、验证码兑换、旧会话撤销和防重放验收。[生产证据](docs/PROGRESS_LOG.md#2026-12-15--超管邮箱更正与真实邮件重置--accepted)
- 超管密码认证发布前 `verified`。API、数据库、契约、跨端、双视口比较及深色认证页专项已通过。基线原型元数据偏差仍待处理。[发布前证据](docs/PROGRESS_LOG.md#2026-12-15--超管密码认证--verified)
- 生产超管凭据恢复 `verified`。本次仅轮换 `supprot@supdance.com`，已实测新密码、TOTP、超管身份及退出后的会话失效。邮件收件 `not_run`，单设备 MFA 豁免 `blocked`，见[本次证据和断点](docs/PROGRESS_LOG.md#2026-12-15--生产超管凭据恢复--verified)。
- P11/P14 `verified`（代码与生产部署范围）。`acd5c26` 完成 `033-personal-export` 单次授权个人数据导出交付上线（`POST /api/v1/client/privacy/exports/:id/grant` 与 `GET /api/v1/client/privacy/exports/:id/file`），`6d1b7df` 完成本人待审批及注销冷静期撤回接口上线（`POST /api/v1/client/privacy/requests/:id/cancel`），客户端 OpenAPI 同步至 108 条路径。
- P11/P14 `verified`（新增合规到期自动匿名化）。完成 `034-deletion-anonymization` 迁移与 `DeletionAnonymizationWorker` 定时作业，满 15 天（360 小时）冷静期到期后自动擦除个人资料、登录凭证与全部会话，完整保留脱敏 `Root ID`、财务流水和不可变审计日志，并通过 001..034 往返演练与跨服务集成测试。
- 生产阻断边界明确。当前全部自主可推进的 Web 管理台（66/66 受保护路由）、用户后端、双库迁移（14 + 34）、最小权限与备份恢复演练均已收口；剩余未闭合项均为外部资质/凭据依赖（短信、抖音/Apple/Google 第三方登录、外部 AI 平台凭据、应用商店元数据）、暂停项（企业 SSO）、客户端发版开启 `RELEASE_ENFORCE_BUSINESS_REQUESTS=1`，以及产品人工终验（`accepted` 当前为 0）。

## 追加目标：App 菜单与小程序分享封面（2026-12-19）

- 状态：Admin/Web/API 生产发布 `verified`；小程序源码消费逻辑本机 `verified`；微信体验版发布 `blocked` 于旧 0.1.8 上传任务 `confirmation_upload_9538be3c-d2bd-44e1-bf7f-5c41f126fefa` 状态确认。该任务记录早于本次分享源码和 dist 构建，不能认定包含本功能；产品签收 `accepted` 待业务负责人。
- 菜单最多三级：App管理 → App统一管理 / 小程序管理 / iOS管理 / 安卓管理；小程序管理 → 分享封面管理。
- 生产 Admin 迁移 16、最小列权限与双库备份已完成。R3 发布基于当前 `admin-password8` 版本，三个容器正常，Admin API、User API 与 Web 路由已线上验证；匿名 Admin 路由返回 401，用户封面 API 返回 200（默认空配置）。
- 验收记录见 [PROGRESS_LOG.md](../PROGRESS_LOG.md#2026-12-19--app-管理菜单与微信分享封面配置--verified本机) 与 [生产部署](../PROGRESS_LOG.md#2026-12-19--app-管理与分享封面生产部署--verifiedadminapi)。当前 dist 已包含 endpoint，但旧 0.1.8 上传快照是否含本次修改未知；先在开发者工具确认/取消该 task，之后才能上传新候选。确认新版本上线前，线上微信用户仍使用内置封面，真实好友转发和朋友圈分享 `not_run`。封面地址需由管理员设置为微信合法域名的公开 HTTPS URL；正式提审/发布未执行。
