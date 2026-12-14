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
| P12 | in_progress | 统一用户 API 已独立挂载 `GET /api/v1/client/release-config` 及可选业务请求强制守卫（`RELEASE_ENFORCE_BUSINESS_REQUESTS=1`，涵盖 `400`/`426`/`503` 与 `session_family` 边界）并通过跨服务测试。客户端消费、商店元数据及外部 AI 认证待验 |
| P13 | in_progress | 统一仓库根目录 CI（`ubuntu-24.04`）全绿通过，线上 `preflight-prod.sh` 只读核验通过容器健康、回环端口、定时备份、TLS、11 份迁移校验和、`cdq_admin_app` 最小权限与 HTTPS 探活。待补录第 2 名 MFA 复核管理员、批准清理旧回滚镜像及配置外部凭据 |
| P14 | in_progress | 生产库已建立隔离恢复脚本 `verify-backup-restore.sh` 并实测检出两处历史冒烟孤儿外键记录（待用户批准清理后复跑零错误恢复），正式签收与外部服务联调待完成 |

09–14 继续沿用 06dc96d 的验证证据及版本链。小程序预览库与 Admin 开发库仅做只读目录和聚合核查。

### 统一云端续作（2026-12-14）

- P11 `in_progress`。活跃与留存、多端使用、档期业务与财务分析接入 V3 只读查询。联合验收覆盖原生会话去重、未成熟留存、查询过滤独立于汇总及实际结算。功能使用分析缺少事件源，保持 503。
- P11 `in_progress`。`ADMIN-USER-008`（身份合并审核）接入 V3 原生 `user_merge_records` 只读队列及源账户实时业务计数，写操作按只读边界返回 409，17 项 V3 浏览器场景（含 `ADMIN-DATA-002..005` 与 `ADMIN-USER-008` 双视口）通过。
- P12 `in_progress`。统一用户 API 挂载 `GET /api/v1/client/release-config`（客户端 OpenAPI 90 路径）及可选业务请求强制守卫（`RELEASE_ENFORCE_BUSINESS_REQUESTS=1`），以 `cdq_v3_client_release` 只读角色执行 `400` 缺头校验、`426 UPGRADE_REQUIRED`、`503 MAINTENANCE`（含 `session_family` 刷新延续与维护重开边界）及失权 `503`，跨服务集成测试全绿。
- P13/P14 `in_progress`。根目录 CI 在 `ubuntu-24.04` 连续通过，修复 `.gitignore`/`.dockerignore` 漏打 `/system/backups` 页面并同步上线，线上 `cdq_admin_app` 应用 `runtime-grants.sql` 最小权限加固，生产恢复演练检出 3 条历史冒烟孤儿外键记录待批准清理。
