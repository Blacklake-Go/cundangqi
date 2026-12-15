# 工程记录

## 2026-12-15 · 超管邮箱更正与真实邮件重置 · accepted

- 经账号持有人明确授权，生产超管的登录和找回邮箱从 `supprot@supdance.com` 更正为 `support@supdance.com`。保留同一账号、角色和原密码，撤销该账号的旧会话与未用的找回请求。审计编号 `admin-auth-20261215T031701Z-email-correction`，状态 `success`。
- 使用原密码和新邮箱通过生产登录，`login` 与 `me` 均返回 HTTP 200。真实邮件请求 `9861876f-a4c8-4607-855c-d734b45575e8` 返回 200，目标收件箱确认收到本次邮件，账号持有人也确认收件。验证码兑换 `50965cd7-2db1-4da5-b9bb-1cf2e435784d` 返回 200，使用原密码作为重置后的密码，原会话返回 401，同一验证码再提交返回 401。最终重新登录和进入工作台均返回 200，库内有效重置码为 0，活跃超管仍为 2 名。
- 本机权限为 `0600` 的登录文件使用正确邮箱。本次验收覆盖生产账号更正、原密码登录、真实邮件投递、密码重置、会话撤销和验证码防重放。本轮无应用代码变更。

## 2026-12-15 · 超管认证生产发布 · verified

- 用户已授权生产迁移及发布。候选 `admin-auth-20261215T031701Z` 基于 `c915c89d39fe`，仅包含 Admin 构建上下文。发布前现网预检 0 失败 0 警告，15 份 Admin 迁移校验和与运行源一致，用户 API 健康。
- 已封存生产 Admin 备份并校验 SHA-256，归档包含 99 个表数据项。用恢复的隔离库应用迁移 15 后已有 16 份迁移，2 名超管可用，运行角色具备新会话字段的写入权限。备份、镜像构建日志和回滚脚本在生产 `stack/backups/admin-auth-20261215T031701Z`。
- 生产已应用 `15-admin-password-sessions.up.sql`。Admin API 镜像 `d9a728640f3e`、Web 镜像 `c41ae4dced70`，原用户 API 镜像保持运行。预检确认 16 份迁移校验和、5 条公网探活和运行权限边界通过，0 失败，磁盘占用 76% 触发 1 条警告。宿主机保护验证、保留和清理 dry-run 均通过。
- 生产超管密码登录、会话回读及工作台均返回 200，登录结果 `mfaRequired=false`。自助改密 HTTP 200，两个原会话均变为 401，旧密码返回 401，新密码登录成功。测试结束恢复并验证原密码，退出后会话 401。两次改密审计请求为 `51a10c09-d9f3-4abf-9038-cbb7c9fea098`、`2d1d3e4b-19d4-4a28-82ae-cc114221e0b3`。
- 切换当时生产邮件请求 `19bf2d9d-686b-41c4-9fca-c6a14f028f66` 返回 HTTP 503，未留下有效验证码。企业邮箱的 TLS、SMTP AUTH 和发件地址均通过，SMTP 拒收 `supprot@supdance.com`（550），接受 `support@supdance.com`（250）。随后已更正，并通过真实邮件重置，见上方验收记录。

## 2026-12-15 · 超管密码认证 · verified

- 复用既有登录页、Nest 守卫、数据库角色、scrypt 和邮件通道。按角色独立记录密码与动态口令验证，添加登录后的改密入口，向后兼容既有密码哈希。为财务、权限和其他敏感操作沿用 15 分钟确认窗口和现有审批。迁移 15 与历史迁移独立。本节记录发布前验证，生产实测见上方记录。
- 影响范围包括 Admin API、Web、认证契约、管理员登记、生产预检和隔离验收用例。相邻客户端仍使用其原有会话和认证接口。见[风险、回滚与约束](admin/SECURITY.md#2026-12-15--超管密码认证)。
- 独立 `pnpm test` 最终输出为 15 文件 64 项通过，包含密码直登、旧 MFA 会话拒绝、并发改密、重置码重放拒绝及会话吊销。另以受限数据库角色运行认证和 SMTP 专项，2 文件 7 项通过。回环 SMTP 从真实 Admin API 获取重置码，验证只能兑换一次，密码更换后旧会话返回 401。真实邮箱送达 `not_run`。
- `pnpm test:unified` 1 项通过，验证超管密码登录后仍走双人审批及端间凭据隔离。`pnpm build` 9 个任务、`pnpm typecheck` 16 个任务、lint 和 135 项 Admin OpenAPI 契约检查通过。`pnpm db` 验证 16 项迁移应用、重复执行、降级与重新应用。
- `CDQ_ISOLATED_E2E=1 CDQ_TEST_RUNTIME_ROLE=1 pnpm e2e` 11 项通过，覆盖两类账号、超管改密、审批业务及 132 次双视口页面捕获，其中 114 次使用原始原型对照。认证页面依据注册表中的功能清单和设计系统进行实际截图检查。`pnpm check` 的源档、路由和迁移配对通过，`pages.json` 原型元数据与基线存在三处既有差异，详细范围见 [已知限制](KNOWN_ISSUES.md)。
- 实测发现深色下认证表单标签对比度不足，已复用现有深色文本样式修复。重新构建后独立 `pnpm e2e tests/browser.spec.ts` 5 项通过，确认深色找回标签、390 像素改密布局及双桌面视口截图。

## SMTP 邮件服务管理入口与控制面板 · verified

在系统管理分组新增 `SMTP 邮件服务`（`ADMIN-SYS-011`，`/system/smtp`）入口与控制面板，补充迁移 `14-admin-smtp.{up,down}.sql`（`admin_smtp_settings` 单例表，AES-256-GCM 密文落库并支持环境变量回退）、`cdq_admin_runtime` 最小权限授权以及 `/api/v1/admin/smtp/{settings,verify,test-send}` 管理接口（强制 `settings:edit` 与 15 分钟内 MFA 二步验证并全链路写入 `admin_audit_events`）。


## 微信资料同步 · implemented

生产用户库 030 已应用，用户 API、Admin API 与 Web 工作台静态入口已切换。发布前备份 `profile-030-20261214T083639Z` 已完成并验证归档索引。发布后两个 API 健康，匿名资料读取返回 401，扫码渠道保持启用，四个 Web 资产的线上 SHA-256 与候选源一致。Admin 只读角色可读头像和脱敏电话，仍不可读加密身份原文。真实手机号授权需微信体验版复测。

存档期 V3 用户库是资料来源。新增迁移 030，Admin 用户详情沿用原访问权限，只读头像及当前有效手机号凭证的脱敏值。旧版客户端继续读取原响应。已开启的扫码登录通道保持原样。部署顺序为备份、用户 API 迁移、续授现有只读角色的列权限、发布用户与 Admin 服务，随后发布小程序体验版。必要时回滚应用版本并保留追加迁移，避免删除新资料。
2026-12-12 P0 建立 pnpm + Turbo 工作区、apps 和 packages 边界、只读 ZIP、15 份规范及身份增量、SQL 空库基线、路由和稽核脚本。见 evidence/phase0.txt。未运行浏览器和 DB。后续 P1 安全、P2 画面。

P1 管理端身份、会话和权限。apps/api/src/security、contracts/auth、database/01 与 tests/security.test.ts。独立进程测试临时 PG 19.0，登录、二次因子、会话、双人审批和权限专项加路由共 6 项通过。迁移演练包含并行开发的 02–07 草案，后续按最终文件重验。远程 CI 未运行，邮件和企业 SSO 未接通。下一步接通 React 页面和真实接口。

P2 在 apps/admin/src 生成 71 个真实 page.tsx，API client、表格、抽屉和操作表单共享，设计细节见 admin/DESIGN_PORT.md。9 个构建任务通过，pnpm lint、类型检查和 57 个原型源提取核对通过。Playwright 登录、MFA、用户详情九个 Tab、深色主题、403 与 404 已通过。原型对照单独记录，暂不标视觉通过。下一步接入用户数据与审批。

P3 users、dashboard、身份、会话和数据请求。database/02-core 与 03 幂等写入，packages/domain/src/core 与测试，包含 P4 共用的财务查询、保护和调整代码，避免拆断调用。验证见 phase3-core.txt、QA.md、CORE.md。下一步对账和导出。

P4 追加 database/04-finance、core/statements、操作 DTO 和用户资料分栏。按用户时区的档期月份、指定发款方、单币种结算生成不可变快照，覆盖导出授权、批复版本检查与一次性消费。证据见 domain-tests.txt 之 finance.test.ts 六项、business-browser.txt 之用户和 501.25 调整场景。未自动向客户发单或结清。下步发布记录。

P5 database/05-apps、domain/products。五端登记、最低版本、发布与回滚记录、灰度与白名单、维护配置。QA.md、domain-tests.txt 和 business-browser.txt 覆盖审核冲突、白名单重检、回滚和人工登记回读。未对接应用商店或让真实终端应用配置。下步公告工单和指标。

P6 database/06-ops 和 domain/operations。公告草稿和审核版本绑定，授权与渠道配额同事务校验，协议版本、工单归属、六类真实聚合。注册周按上海时区，D1/3/7/14/30 留存按每位用户注册日与登录日的日历差，在整组观察期结束前留空。feature 渗透率分母为近 30 天产生事件的独立根用户。专项 12 项通过，见 phase6-analytics.txt 和 QA.md。未接外部推送和微信网关。下步 AI 治理。

P7 database/07-agent、domain/agent、index 和 API 审批范围校验。平台和工具等 11 类页面各有真实查询，工具沙箱只校验声明和 Scope，工具定义登记不发起生产调用。OAuth 修改撤销令牌。真实越权与过期审批回归见 security-review.test.ts、domain-tests.txt。下步系统安全和回归。

P8 新增 database/08-system、domain/system、管理员线下激活、七动作权限矩阵、系统设置和恢复请求。补充真实浏览器、双视口、跨角色回归及 pnpm verify 门禁。安全问题修复和备份演练见 admin/SECURITY.md。独立 QA 确认 528 个 GET 访问组合。测试截图使用临时账户。下一个断点为完整门禁和本地运行验证。未获产品验收、远程 CI 或部署授权。

2026-12-12 P8 复测。[完整门禁输出](evidence/verify.txt) 确认 pnpm verify 退出 0。9 个构建任务、16 个类型及依赖任务、lint、OpenAPI 132 项、迁移 00–08 往返、Vitest 8 文件 46 项、首批 Playwright 6 个用例通过。随后补测已验证的合并、注销二人复核和 15 天冷静期，[第 7 个 E2E](evidence/privacy-browser.txt) 单独通过。补足分析及 AI 汇总后再跑 2 文件 12 项（属于上述测试的复测，不重复累计）、类型、专项 lint、构建、[7 个页面双宽度实测](evidence/metrics-browser.txt) 通过。没有把分开运行的结果当成单次全量执行。测试关闭时存在 exit-hook 提示，测试服务已结束。

本机开发环境独立启动，真实浏览器实测 /dashboard 转 /login、企业 SSO 未接入提示和 API 匿名访问 401，见 [local-smoke.txt](evidence/local-smoke.txt)。开发库不带入测试账号，管理员由持有人使用 pnpm provision 配置 MFA。CLI 在独立目录验证初次登记、配置权限、重启、拒绝重复登记和第二管理员。没有操作相邻数据库、生产、Git 远端及真实发布。

最近提交定位用 git log --oneline。阶段主提交依次为 P0 8331393、P1 f129e12、P2 32f2315、P3 d911c19、P4 bedcf78、P5 ad30238、P6 2dfd1b3、P7 5491a44、P8 ea43287。阶段之间共享实现，运行和回归以集成后的当前 HEAD 为准。

## 2026-12-12 · Phase 9–10

- 沿用 feat/admin-v2 及 06dc96d，开工时工作树干净。只读核验本机 Admin PostgreSQL 19.0 的版本与 9 个迁移 SHA-256。现有开发项目和两套数据库均保留。
- Phase 9 补上专属筛选、上一级返回状态、财务原币种展示及受限 URL 参数。回归发现登录页脚本未就绪时可能走默认 GET，修复表单 HTML 和就绪状态。完整门禁通过 48 项 Vitest 和 8 个浏览器场景，含 JavaScript 关闭时的表单以及 66 个控制台路由的 132 个视口。证据见 [全量运行](evidence/phase9-verify-before-focused.txt)。期间补足 AI 调用三个窗口、生产日志分布和 TOP 5，临时真实库上的 13 项专项复测通过。[专项输出](evidence/phase9-agent-analytics.txt)
- Phase 10 在本机查到旧 Prisma 预览库并逐字段审计。另用独立 PostgreSQL 16.16 演练 9 份迁移往返及已有用户业务表的基线拦截。主外键、Root ID、缺失来源和回退方案见 [数据库差异](admin/PHASE10_DATABASE_COMPATIBILITY.md)。本阶段代码和证据提交 d6f98db。
- 最新筛选、结算显示及 AI 周期切换浏览器专项 4 项通过，USER-006、AG-010、FIN-004 两档宽度共六组对照已保存。下一轮继续核准其他页面的控件和真实业务数据条件。[专项记录](evidence/phase9-focused-e2e.txt)

## 2026-12-12 · Phase 9 和 Phase 11

- USER-005 按原型还原风控双栏，按真实安全事件和成功执行的禁用审计展示。修正客服能力清单与既有后端角色限制不一致，保留客服的事件查看能力。隔离 Chromium 通过 8 个浏览器场景及已执行审计的双视口再测。逐页产品验收仍在进行。[本轮验收](admin/PHASE9_ACCEPTANCE.md)
- 新版小程序 Nest API 与 Admin 共用一套临时 PostgreSQL，验证档期和跟进跨端回读、跨账户隔离、角色与令牌边界、禁用后刷新和访问受限、财务月结快照、导出与注销冷静期。待办、客户、收款及注销同意由临时库夹具提供，微信上游仅用进程内替身。[演练范围和输出](admin/PHASE11_SHARED_API.md)

## 2026-12-12 · Phase 12–14

- Phase 12 本地权限版本复验通过。应用登记、版本审批、灰度与回滚，多端及 AI 模块的管理用例继续通过受限数据库角色回归。终端分发、外部 OAuth 和实际平台连接仍待现场证明。[验收分层](admin/PHASE14_RELEASE_ACCEPTANCE.md)
- Phase 13 添加独立运行角色授权、HTTPS 入口与环境样例、只读配置/角色/迁移预检及备份恢复和回退流程。隔离 PostgreSQL 16.16 验证迁移与 ACL，临时 TLS 代理实际验证认证。代码提交 6ad454c。[发布准备](admin/PHASE13_RELEASE_READINESS.md)
- Phase 14 保存受限账号的本地预演。最终 Vitest 54 项通过，生产构建 9 项、Playwright 8 个场景通过。66 个控制台路由共 132 个视口和 114 组原型对照未见横向溢出。目标服务器、真实证书、生产备份验证、权威业务数据库和逐页验收仍待处理。[证据与待验项](admin/PHASE14_RELEASE_ACCEPTANCE.md)

## 2026-12-12 · Phase 12 用户侧发布配置

- 新增独立的用户侧配置接口与 OpenAPI，将管理端已审批的版本、维护窗口和灰度决定交给用户认证后的网关。实例以应用和环境绑定，配置在单个数据库快照下计算。独立只读连接不读取管理员身份或写入规则。
- 复用相邻小程序的已构建 Nest API 和实际 UserAuthGuard，在隔离共库演练 pending 隔离、最低版本、已登记版本回退、灰度定向与回滚、维护撤回和会话失效。正式客户端未部署。54 项受限角色自动化测试与 Admin 版本灰度浏览器专项通过。[接口和验收记录](admin/PHASE12_CLIENT_RELEASE.md)

## 2026-12-12 · Phase 9 应用详情

- APP-001 显示最新登记版本。APP-002 六标签保留原型结构，版本、发布、维护和开关使用真实记录，附精确应用筛选和原列表角色权限。页眉沿用原型的当前应用名表达。两档原型对照、Web 发布历史实物截图、55 项自动化、原有共库演练及浏览器业务专项已留证。[复测结果](admin/PHASE9_ACCEPTANCE.md)

## 2026-12-12 · Phase 9 环境筛选与灰度申请

- APP-005 环境选择与 APP-002 的应用和环境范围联动。可在卡片预览比例并发起审批，审批通过后沿用原规则的白名单；拒绝旧版本和发起人自审。回滚直接联动原审批链。[灰度交互证据](admin/PHASE9_ACCEPTANCE.md)
- 受限角色 Vitest 56 项、生产构建 9 项、两个浏览器专项，以及隔离小程序的配置消费均通过。当前 Admin OpenAPI 133 项，用户侧配置操作 1 项。数据库迁移与原有认证流程保持不变。

## 2026-12-12 · Phase 9 与 Phase 12 维护模式

- APP-006 恢复按应用和环境的维护卡片申请、公告、预计恢复时间和已有会话策略。APP-002 维护标签链接到同一应用和环境。批准后向维护历史追加版本，拒绝过期申请与本人自审。
- 受限角色 Vitest 57 项和两个浏览器专项通过。隔离 PostgreSQL 16.16 的迁移 09 往返、旧记录保存、历史防改和小程序配置回读均通过。保留本机验收服务。下一步核验逐页交互与权威用户网关消费。[维护验收证据](admin/PHASE9_ACCEPTANCE.md)

## 2026-12-12 · Phase 10 V3 业务源候选

- 增补 V3 小程序仓库审计。隔离 PostgreSQL 中分别应用仓库原生迁移、重复应用 V3、双向验证跨谱系基线拦截。保存两端字段、主外键、索引、触发器、结算视图及兼容边界。后续按 V3 真实接口推进一份业务数据双端联调，权威服务及备份仍待核验。[V3 审计](admin/PHASE10_DATABASE_COMPATIBILITY.md#v3-小程序工作树核验)

## 2026-12-12 · Phase 9 与 Phase 11 会话管理

- USER-004 补齐按根用户选择的全端会话撤销、行内撤销与审计回读。Playwright 验证平台筛选、混选阻止、权限和只影响目标用户；Vitest 58 项通过。共库实测续期拒绝并定位旧访问令牌边界。原型对照与两档有数据截图已归档，本机预览继续使用原版本。[会话专项](admin/PHASE9_ACCEPTANCE.md#登录会话与撤销)

## 2026-12-12 · Phase 11 V3 真实业务回读

- V3 原生接口创建账户、档期、待办、客户、跟进、收款及对账快照，Admin 独立 MFA 与 RBAC 下读取同一业务源。V3 只读角色使用逐列授权并拒绝过度授予；联调模式关闭业务写入及旧来源的数据回退。旧版部署入口继续使用原连接。下一断点是 V3 业务写入、已签发会话立即撤销的跨端验证和权威环境核验。[回读证据](admin/PHASE11_SHARED_API.md#v3-小程序端写入与-admin-回读)

## 2026-12-12 · Phase 11 V3 用户导出

- 使用 V3 只读身份投影、Admin 双人审批、15 分钟的一次性授权和命令审计完成管理端用户导出。双数据库同 UUID、并发消费、失败回滚、实际文件下载和原模式回归均留证。下一断点为 V3 会话撤销、注销与权威环境核验。[专项验收](admin/PHASE11_SHARED_API.md#v3-用户脱敏导出)

## 2026-12-12 · Phase 11 V3 会话撤销

- Admin 受限会话连接读取 V3 撤销回执，可撤销所选会话或同根账户的多端会话。实际 V3 网关立即拒绝目标访问和刷新令牌。跨库本地审计故障可用相同请求键补记，V3 执行回执保持单份。采用独立可停用的权限脚本，下一断点为 V3 用户注销、财务审批与权威环境核验。[验证记录](admin/PHASE11_SHARED_API.md#v3-原生会话撤销)

## 2026-12-12 · Phase 11 V3 注销预检

- USER-007 读取 V3 用户提交的注销申请和实时在途、未定价、待收、待审调整、对账差额。原型筛选与已有详情抽屉接入真实业务状态，合同核查与申请专属二次身份记录的来源缺口明确显示。打通冷静期前仍需能验证的用户核验及确认记录。[业务预检](admin/PHASE11_SHARED_API.md#v3-注销申请预检)

## 2026-12-12 · Phase 11 V3 财务调整

- 结算表的差额调整经 Admin 发起及独立复核后，写入 V3 原生审批、调整与审计。两端分别核验操作者权限，使用同一账务锁重查版本和余额。临时库验证了扣减、加班增加、旧版本拦截、失败重试以及对既有流水和快照的保护。下一断点为 Admin 发起 V3 月结、用户注销与权威环境核验。[财务联调](admin/PHASE11_SHARED_API.md#v3-财务调整复核)

## 2026-12-12 · Phase 11 Admin 发起 V3 月结

- 既有结算入口支持完整 V3 分组，经独立复核写入原生快照。两端确认复用同一账务版本和对账单。隔离联调验证了用户时区跨月边界、反向复用已有快照、部分选中和未结差额拦截及审计重试。下一断点为用户注销、用户侧数据交付和权威环境核验。[月结记录](admin/PHASE11_SHARED_API.md#admin-发起-v3-月结)

## 2026-12-12 · Phase 12 V3 用户发布网关

- V3 原生会话在独立控制库读取已审批的版本、维护和灰度结果。规则按真实用户来源隔离，V3 白名单在 V3 业务库核验，旧用户源继续使用原受众分支。迁移 10 保留已有规则，历史出现 V3 规则后阻止有损降级。正式 V3 宿主挂载与客户端消费仍待验收。[V3 网关记录](admin/PHASE12_CLIENT_RELEASE.md#v3-原生用户发布网关)

## 2026-12-12 · Phase 12 V3 版本与维护访问

- 已验证批准版本约束作用于 V3 原生业务读写。连续维护使用首次开启时刻，放行条件由原生会话族首次签发时间决定，刷新保留资格。隔离 PostgreSQL 证明被拒写入未落库，并复测控制库失去授权时的响应。执行证据包含真实 V3 接口、Admin 浏览器及旧网关回归。正式启用前需接入客户端版本头、升级和维护提示。[测试与宿主要求](admin/PHASE12_CLIENT_RELEASE.md#v3-版本门槛与维护访问)

## 2026-12-12 · Phase 13 与 Phase 14 本地恢复及全量浏览器复测

- PostgreSQL 16.16 将物理基线与归档 WAL 恢复到独立实例，原库和恢复库分别核对恢复点前后数据及审计。全量 Playwright 9 项通过，保留 66 页两档布局的对照摘要。正式环境与逐页产品验收继续保留待核对状态。[验收记录](admin/PHASE14_RELEASE_ACCEPTANCE.md#v3-版本门槛提交后的复测)

## 2026-12-12 · Phase 9 与 Phase 11 用户增长分析

- DATA-001 的周期、每日分端序列、职业分布及明细取自同一数据库快照。通过 V3 原生登录生成注册数据，在 19 份原生迁移的隔离库验证与旧库隔离。浏览器复测周期、筛选及两档布局。后续核验 V3 迁移 019 新增的账户安全事件与可用审计字段。[增长验收记录](admin/PHASE9_ACCEPTANCE.md#用户增长周期与职业分布)

## 2026-12-12 · Phase 11 V3 账户安全时间线

- USER-005 已读到 V3 原生登录阻断、禁用、恢复、单会话和全端撤销。隔离 API 验证两名管理员的原生复核和状态落库，受限角色读取、后台越权和原复核资料隔离有实测。两档浏览器验证时间线及只读详情。下一断点为用户列表的首次注册端、V3 复核投影及实际隐私证据来源。[账户安全验收](admin/PHASE11_SHARED_API.md#v3-账户安全时间线)

## 2026-12-12 · Phase 10 V3 019 数据库谱系复核

- 在独立 PostgreSQL 19.0 里以两套安装器应用 Admin 11 份、V3 19 份迁移，重跑 V3 并验证双方的基线保护。保存只读字段、摘要和约束，核对会话族、安全事件索引与隐私证据缺口。[目录审计](admin/PHASE10_DATABASE_COMPATIBILITY.md#v3-019-迁移谱系复核)

## 2026-12-12 · Phase 11 V3 用户首次注册端

- USER-001、USER-002、用户审批导出和增长页共用原生首端规则。用户列表的四张统计卡已接上分页前的首端与职业筛选结果。用原生注册、后绑定和存在歧义的隔离样本复测 API，归档筛选与详情实物。下一断点为 V3 登录设备标识及受限复核审计。[首端验收记录](admin/PHASE11_SHARED_API.md#v3-用户首次注册端)

## 2026-12-12 · Phase 11 V3 登录设备尾号

- 登录会话与用户详情读取 V3 安装记录尾号，原生刷新前后对应同一安装。核验受限数据库角色、两档页面与旧数据源会话回归。下一断点为可核验的 V3 复核审计和用户注销证据。[设备验收记录](admin/PHASE11_SHARED_API.md#v3-登录设备脱敏标识)

## 2026-12-12 · Phase 11 V3 账户复核投影

- USER-009 回读 V3 原生审批，USER-005 关联独立复核与原生执行回执。隔离验证了待复核、拒绝、真实执行、缺失执行回执及读取权限撤销。审批正文保留在原库。下一断点为 V3 020 冷静期与证据读取。[原生复核验收](admin/PHASE11_SHARED_API.md#v3-原生账户复核队列)

## 2026-12-12 · Phase 11 V3 020 候选冷静期

- USER-007 可选读取原生冷静期及有效凭据状态，原生决定、审计及身份事件共同验证执行。保留 019 预检回退和 Admin 写入限制。候选运行使用真实 native API 和隔离证据夹具，凭据原文受源库权限保护。真实证据签发与注销后续动作仍需独立联调。[候选回读记录](admin/PHASE11_SHARED_API.md#v3-020-候选冷静期回读)

## 2026-12-12 · Phase 11 V3 用户操作审计

- USER-011 与用户详情标签已能读取原生资料、身份及隐私事件。V3 禁用操作可回查审批及前后账户状态。实测用户级隔离、未经授权角色拒绝、移除资料列权限后的回退，以及两档浏览器详情。[用户审计验收](admin/PHASE11_SHARED_API.md#v3-用户操作审计)

## 2026-12-12 · Phase 11 V3 工作台待办

- DASH-002 汇总本地 Admin 审批和原生 V3 隐私、账户复核待办，保留源记录跳转、权限和稳定分页。020 候选实测原生注销进入冷静期后退出待办。下一断点为核验 V3 原生财务差异和工单的当前状态来源。[待办验收](admin/PHASE11_SHARED_API.md#v3-工作台待办)

## 2026-12-12 · Phase 11 V3 原生对账差异

- 工作台和 FIN-005 共用 V3 当前差异投影。差异详情按精确组进入 FIN-004，已替代、无在用档期的记录退出待办。原生申报、原始账务凭证和已确认快照保留。下一断点为 V3 总览的原生统计及趋势。[对账差异验收](admin/PHASE11_SHARED_API.md#v3-原生对账差异)

## 2026-12-12 · Phase 11 V3 总览数据

- DASH-001 读取原生会话签发去重、近七日趋势、用户各端绑定和业务计数。财务金额沿用 V3 结算来源及页面权限。工作台文案与实际默认时间排序一致。019、020 候选与旧来源各自保留测试证据。[总览验收](admin/PHASE11_SHARED_API.md#v3-总览指标与趋势)

## 2026-12-14 · Phase 11 V3 原生对账差异双人复核销项

- 新增 `finance.difference.resolve` 操作（OpenAPI 扩展至 134 个 Admin 操作），对接 V3 不可变 `reconciliation_difference_resolutions` 表与 `open_reconciliation_differences` 视图。隔离环境完成 59 项受限角色测试、22 项 V3 回归以及 15 项真实 Admin Web 浏览器联调，同时修正注销预检统计未剔除已销项差异的问题。

## 2026-12-14 · Phase 11 V3 四张分析页接入与 Phase 13 生产初始化及 CI

- `ADMIN-DATA-002`（活跃与留存）、`ADMIN-DATA-003`（多端使用分析）、`ADMIN-DATA-004`（档期业务分析）与 `ADMIN-DATA-005`（财务业务分析）接入 V3 只读查询并补充 `business_followups.created_at` 只读列授权，缺少事件源的 `ADMIN-DATA-006` 维持 `503`。
- 新增 `provision.ts --bootstrap-first` 空库单次首位超级管理员初始化入口，统一仓库新增根目录 `.github/workflows/admin.yml`。独立主仓通过 25 项隔离 V3 联调及 59 项受限角色单测，统一云端仓通过 9 项 Playwright 交互回归与跨服务联合测试并已同步上线至 `supdance-prod`。

## 2026-12-14 · Phase 11 V3 身份合并审核只读接入与 Phase 13 生产库运行角色权限收紧

- `ADMIN-USER-008`（身份合并审核）接入 V3 原生 `user_merge_records` 只读队列及实时源账户业务计数（档期、客户、待办、流水、对账单），`merge` 写操作在 V3 只读联调下返回 `409` 拦截。隔离环境通过 17 项真实浏览器场景（含 `ADMIN-DATA-002..005` 与 `ADMIN-USER-008` 双视口渲染）及 25 项接口回滚检查。
- `cundangqi-cloud` 部署初始化脚本 `init-db.sh` 改为对 `cdq_admin_app` 应用 `runtime-grants.sql` 最小权限边界，撤销运行角色对审计表与历史账本的修改/删除权限，并在生产库实时刷新与验证。

## 2026-12-14 · Phase 12 统一用户 API 挂载发布配置接口

- `cundangqi-cloud/services/user-api` 独立挂载 `GET /api/v1/client/release-config`（客户端 OpenAPI 扩展至 90 条路径，保持与 Admin 包零代码耦合），经专用只读角色 `cdq_v3_client_release` 读取 `cundangqi_admin` 中已审批的版本门槛、维护窗口与按 V3 数据源隔离的灰度开关，并返回 `Cache-Control: private, no-store`。
- `tests/unified-bridge.test.mjs` 完整验证未认证 `401`、额外参数 `400`、Admin 双人审批（版本发布、最低版本、白名单灰度、维护模式）后 User API 实时生效，以及撤销只读权限后返回 `503 RELEASE_CONFIG_UNAVAILABLE` 的失效关闭行为。

## 2026-12-14 · Phase 12 统一用户 API 可选版本门槛与维护拦截守卫及 CI 端口稳定性修复

- `cundangqi-cloud/services/user-api` 接入 `ReleaseEnforcementGuard`（由 `RELEASE_ENFORCE_BUSINESS_REQUESTS=1` 显式启用，默认关闭以兼容未带 `X-Client-Version` 的既有客户端），并在 CORS 放行 `X-Client-Version` 请求头，保持与 `@cundangqi/admin*` 零代码耦合。
- `tests/unified-bridge.test.mjs` 实测默认兼容模式、开启强制守卫后的生命周期路由豁免（`/legal/current`、`/auth/refresh` 等）、缺少 `X-Client-Version` 返回 `400`、低于最低版本返回 `426 UPGRADE_REQUIRED`、维护拦截写入返回 `503 MAINTENANCE`（数据库零变更）、已有会话族刷新延续、维护公告更新保持开启时间与关闭重开重置边界，以及控制库失权返回 `503 RELEASE_CONFIG_UNAVAILABLE`。
- 修复 `scripts/database.mjs`（独立仓与统一仓 Admin/User API）使用未检测随机端口且吞掉 PostgreSQL 错误日志导致的 CI 偶发失败，改为操作系统分配空闲端口、端口占用重试与日志保留。

## 2026-12-14 · Phase 13 生产只读发布预检固化与现场核验

- 新增 `infra/deploy/preflight-prod.sh` 只读预检脚本并在 `supdance-prod` 现场执行。结果确认 5 个业务容器健康且仅绑定回环端口、每日 03:00 定时备份正常、TLS 证书有效至 `2027-03-13`、`cdq_admin_app` 全部 5 项最小权限边界通过、11 份 Admin 迁移校验和与仓库一致、5 项 HTTPS 探活达标；仅余 1 项磁盘警告（81%）与 1 项复核人不足阻断（当前 1 名已登记 MFA 超级管理员，双人复核至少需 2 名）。

## 2026-12-14 · Phase 11–14 66/66 路由 V3 全量覆盖、14 份迁移与生产收口

- 完成 `ADMIN-DATA-006`（V3 功能使用分析）、`ADMIN-BIZ-006`（职业资料密文隔离元数据）、`ADMIN-DASH-003` 与 `ADMIN-SYS-007`（双库探针与活跃会话）、`ADMIN-OPS-003`（V3 站内提醒监控）、`ADMIN-OPS-005`（V3 协议与真实同意人数）、`ADMIN-OPS-006`（`12-v3-tickets` 迁移与 V3 客服工单全链路及工作台实时待处理计数）、`ADMIN-AG-001/008/009/010`（`13-v3-agent-audience` 迁移与 V3 智能体连接/撤销/审计/分析隔离），实现 V3 模式下 66/66 受保护路由零 `503`。
- 生产环境已完成 3 条历史冒烟孤儿外键清理、第 2 名 MFA 超级管理员（`reviewer@supdance.com`）登记、Phase 12 `cdq_v3_client_release` 只读桥接上线及双库零错误恢复演练。

## 2026-12-15 · 生产全量上线验收：66/66 受保护 Admin API 路由 HTTPS 实测全通

- `cundangqi-cloud`（`e39b1f2`）已通过 GitHub Actions（运行 `49330593983`）并上线至 `supdance-prod`，应用 Admin 迁移 `12-v3-tickets` 与 `13-v3-agent-audience`（14 份校验和全匹配）及 V3 迁移 `032`，修正 `init-db.sh` 迁移日志版本号提示。
- 生产环境实测全部 **66/66 条受保护 Admin API 路由**（含动态参数详情页与全部 11 条新打通 V3 路由）经真实 HTTPS + MFA 会话访问均返回 `200`（`passed=66 skipped=0 failed=0`），登出后会话立即 `401` 失效；部署后双库隔离恢复演练（`20261214T162231Z`）零错误通过，宿主机 `verify_installation.py`、`retention.py`（`dry-run`）与 `supdance-post-deploy-cleanup --dry-run` 全部通过。

## 2026-12-15 · 统一用户 API 接入单次个人数据导出交付（033-personal-export）

- 从 V3.0 主线移植 `033-personal-export.{up,down}.sql` 与 `PersonalExportController` 至 `cundangqi-cloud/services/user-api`，新增 `POST /api/v1/client/privacy/exports/:id/grant` 与 `GET /api/v1/client/privacy/exports/:id/file`（`X-Export-Token` 单次消费、`Cache-Control: no-store`、双人审批核验、ZIP 内含 `personal-data.json` 与 `schedules.csv`、`profile_audit_events` 审计留痕），客户端 OpenAPI 同步扩展至 107 条路径。
- `services/user-api` 构建（6 包）、单测（26/26）、契约校验、仓库密钥扫描（687 文件）及 `tests/unified-bridge.test.mjs`（含未审批 `409 EXPORT_NOT_READY`、双人审批后签发 `200`、ZIP 下载 `200` 与令牌重放 `409` 拦截）全部通过。

## 2026-12-15 · 统一用户 API 补齐注销冷静期与待审批隐私申请撤回接口

- `cundangqi-cloud/services/user-api` 新增 `POST /api/v1/client/privacy/requests/:id/cancel`（零新增迁移，复用 `privacy_requests.status='cancelled'` 与 `cooling_until` 约束），支持本人撤回 `pending` 隐私申请及尚在冷静期内的 `approved` 注销申请，清空 `cooling_until` 并写入 `profile_audit_events`（`privacy.<kind>.cancelled`）；已过期冷静期返回 `409 COOLING_EXPIRED`，不可撤回状态返回 `409 REQUEST_NOT_CANCELLABLE`。客户端 OpenAPI 同步更新至 108 条路径。
- `services/user-api` 单测（26/26）、契约同步校验、`tests/unified-bridge.test.mjs` 与密钥扫描（687 文件）全部通过。

## 2026-12-15 · 注销 15 天冷静期到期合规自动匿名化作业（034-deletion-anonymization）

- 新增可回滚迁移 `034-deletion-anonymization.{up,down}.sql`（在 `protect_credential()` 中仅对已转为 `deleted` 且受事务级 `cdq.anonymizing_user` 守护的账户放行凭证擦除，并新增到期注销部分索引 `privacy_requests_due_deletion_idx`）与后台定时作业 `DeletionAnonymizationWorker`（注册于 `services/user-api/apps/api/src/main.ts`，按 60 秒间隔轮询，使用 `FOR UPDATE OF r SKIP LOCKED` 与用户级 advisory lock 防止并发冲突）。
- 严格按合规标准执行：仅对通过双人独立审批且满 360 小时（15 天）冷静期到期的注销申请生效；擦除个人资料（`user_profiles` PII 清空并保留时区/币种骨架以保障历史对账视图，`user_professional_profiles`/`user_body_profiles`/偏好/提醒删除）、登录凭证（`user_identity_credentials` 删除，存在已合并冲突外键引用时做不可逆哈希与密文覆写）与全部会话及临时登录凭据（`user_sessions`、`user_installations`、`weapp_fetch_tokens`、`wechat_qr_login_sessions`、`social_oauth_tickets`、`user_phone_verifications`、`personal_export_grants`、`export_jobs.content`）；完整保留脱敏 `Root ID`（`users.status='deleted'`、`reserved_codes` 永久占位）、财务流水与财务审计日志（`transactions`、`payment_records`、`financial_audit_events`、`reconciliation_*`）及不可变审计留痕（追加 `user_identity_events.account_anonymized` 与 `profile_audit_events.privacy.deletion.anonymized`，同步更新 `v3-user-audit.ts` 白名单）。
- 已通过 `services/user-api` 001..034 迁移往返演练、26 项单测、类型与 ESLint 检查、Admin 类型与 ESLint 检查、`tests/unified-bridge.test.mjs` 跨服务全链路合规验证（含活跃账户防删凭证、未审批与未到期拦截、13 张表擦除验证、旧令牌 401、财务流水与审计保留、Admin 详情/审计/注销队列读取）及 690 文件密钥扫描。

## 2026-12-15 · Web 工作台接入 Phase 12 版本头与发布配置消费

- 更新 `apps/web/config.js`（新增默认 `CLIENT_VERSION: "1.0.0"`）、`apps/web/src/api-client.js`（所有客户端请求自动携带 `X-Client-Version` 请求头并暴露 `releaseConfig()`）、`apps/web/src/workspace-entry.js`（登录后请求 `GET /api/v1/client/release-config`，按后台审批结果渲染强制升级弹窗、阻断维护弹窗或允许既有会话的维护横幅，正常态零样式侵入）与 `apps/web/workspace/index.html`（刷新静态脚本版本号）。
- 独立 Admin 主仓同步更新 `packages/domain/src/core/v3-user-audit.ts` 审计动作白名单并通过类型检查与 ESLint。

## 2026-12-15 · 管理后台接入原生 TLS SMTP 并移植 `www.supdance.com` 邮件配置

- 新增零依赖原生 TLS/STARTTLS SMTP 发信模块 `services/admin/apps/api/src/security/mailer.ts`，接入 `POST /api/v1/admin/auth/reset/request` 管理员密码重置流程（保留 `ADMIN_MAIL_URL` + `ADMIN_MAIL_TOKEN` 兼容回退），并在 `infra/deploy/docker-compose.yml` 与 `release-preflight.mjs` 补齐 `ADMIN_SMTP_*` 配置透传与校验。
- 新增本地模拟 SMTP 测试 `services/admin/tests/mailer.test.ts`，通过依赖边界检查、单测、ESLint、类型检查与 692 文件密钥扫描；并在 `supdance-prod` 服务端原位移植 `www.supdance.com` 腾讯企业邮 SMTP（`smtp.exmail.qq.com:465`，TLS，`support@supdance.com`）至 `cundangqi` 生产 `.env`（全程不落盘明文日志），上线后通过 `verifySmtpConnection()` 真实 TLS + SMTP AUTH 握手核验。
