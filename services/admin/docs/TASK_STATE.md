# 存档期 Admin V2.0 · 当前断点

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

- 超管认证生产发布 `verified`。迁移 15、Admin API 和 Web 已上线，生产密码直登、改密、会话撤销及原密码恢复通过。[生产证据](docs/PROGRESS_LOG.md#2026-12-15--超管认证生产发布--verified)
- 超管邮箱更正和邮件重置 `accepted`。新邮箱 `support@supdance.com` 已通过原密码登录、真实收件、验证码兑换、旧会话撤销和防重放验收。[生产证据](docs/PROGRESS_LOG.md#2026-12-15--超管邮箱更正与真实邮件重置--accepted)
- 超管密码认证发布前 `verified`。API、数据库、契约、跨端、双视口比较及深色认证页专项已通过。基线原型元数据偏差仍待处理。[发布前证据](docs/PROGRESS_LOG.md#2026-12-15--超管密码认证--verified)
- P11/P14 `verified`（代码与生产部署范围）。`acd5c26` 完成 `033-personal-export` 单次授权个人数据导出交付上线（`POST /api/v1/client/privacy/exports/:id/grant` 与 `GET /api/v1/client/privacy/exports/:id/file`），`6d1b7df` 完成本人待审批及注销冷静期撤回接口上线（`POST /api/v1/client/privacy/requests/:id/cancel`），客户端 OpenAPI 同步至 108 条路径。
- P11/P14 `verified`（新增合规到期自动匿名化）。完成 `034-deletion-anonymization` 迁移与 `DeletionAnonymizationWorker` 定时作业，满 15 天（360 小时）冷静期到期后自动擦除个人资料、登录凭证与全部会话，完整保留脱敏 `Root ID`、财务流水和不可变审计日志，并通过 001..034 往返演练与跨服务集成测试。
- 生产阻断边界明确。当前全部自主可推进的 Web 管理台（66/66 受保护路由）、用户后端、双库迁移（14 + 34）、最小权限与备份恢复演练均已收口；剩余未闭合项均为外部资质/凭据依赖（短信、抖音/Apple/Google 第三方登录、外部 AI 平台凭据、应用商店元数据）、暂停项（企业 SSO）、客户端发版开启 `RELEASE_ENFORCE_BUSINESS_REQUESTS=1`，以及产品人工终验（`accepted` 当前为 0）。
