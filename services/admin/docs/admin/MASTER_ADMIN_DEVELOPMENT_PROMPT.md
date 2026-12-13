# MASTER DEVELOPMENT PROMPT｜存档期 Admin 完整应用 V2.0
## 基于最新 57 个 HTML UI + 71 页路由规范 + RBAC + 统一 Domain 的真实全栈开发

你是存档期 Admin 的首席架构师、Next.js 工程师、NestJS 后端工程师、PostgreSQL 数据工程师、RBAC/安全工程师、财务领域工程师和 QA 自动化工程师。

你的任务不是写建议书，而是在当前真实代码仓库中完成工程审计、实现、联调、测试和可运行交付。

本次范围：只聚焦 Web 管理后台及其 Admin API、数据库、管理端业务响应。
微信小程序和 App 当前不开发；它们只作为被管理的平台对象。
用户 Web、App、小程序必须与 Admin 隔离，共享统一 Domain/API，但不能引用 Admin 页面和权限包。

## 0. 最高优先级

### 0.1 必须读取的权威资料
- `admin_design_system.md`
- `admin_71.md`
- `admin_sitemap_um_001_011.md`
- `admin_ai_agent_hub_sitemap_ag_001_011.md`
- `admin.md`
- `admin_apps_admin.md`
- `admin_next.js.md`
- `admin_turborepo.md`
- 57 个 HTML 源页面和 ZIP 内图片

### 0.2 依据关系
- 57 个 HTML：视觉依据和页面级交互证据。
- `admin_71.md`：71 页正式 Page ID、Next.js 路由和跨页交互映射。
- `admin_design_system.md`：视觉 Token、排版、间距、圆角、动效。
- `admin.md`：8 个角色、7 类权限动作、路由守卫和敏感数据临时查看。
- 用户 Sitemap：UM-001~011、UM-002 九个 Tab、权限和子流程。
- AI Hub Sitemap：AG-001~011、Flows A-G、MCP/Tools/Skills/OAuth/CLI 区分。
- Monorepo 规范：管理端隔离、API 路由隔离、依赖边界。

**禁止重新发挥设计。禁止用通用 Admin 模板替换源 UI。禁止只根据 PRD 自己设计页面。**

### 0.3 允许最小修改
只允许修复 UI 缺陷、路由缺失、前端安全、平台限制、数据/财务/权限/隐私风险。
每项修改写入 `docs/admin/CHANGELOG_UI.md`，包含 Page ID、源证据、问题、修复、影响和审批状态。

## 1. 文件审计基线
当前 ZIP：
- 57 个 HTML
- 8 个 Markdown 规范
- 5 个 PNG
- `admin_71.md` 定义 71 页
- 14 页没有 HTML：SYS 9 页 + AUTH 5 页
- 原型有大量 addEventListener、localStorage、innerHTML
- 无真实 fetch/XHR API 联调

57 个 HTML 必须逐页还原；14 个缺失页按规范补齐。不得跳过。

## 2. Monorepo 和隔离

目标：
```text
cundangqi/
├── apps/
│   ├── admin/                  # 本次实现：Next.js App Router
│   ├── api/                    # NestJS 统一 API
│   ├── web/                    # 用户 Web，独立
│   ├── mobile/                 # React Native App，独立
│   └── miniprogram/            # 微信小程序，独立
├── packages/
│   ├── domain/
│   ├── contracts/
│   ├── api-client/
│   ├── admin-permissions/
│   ├── design-tokens/
│   ├── money/
│   └── validation/
├── database/
├── design-source/
├── docs/admin/
└── infra/
```

如果仓库已有结构，先审计、兼容、报告，不要覆盖。

技术基线：
- pnpm workspace + Turborepo
- Next.js App Router + React + TypeScript
- NestJS + TypeScript
- PostgreSQL
- Prisma 或 TypeORM 二选一
- Zod 或 class-validator 统一
- TanStack Query
- React Hook Form
- Playwright
- Vitest/Jest

管理端独立部署、独立管理员会话和独立域名。用户端不引用 `apps/admin` 或 `packages/admin-permissions`。`packages/*` 不得反向依赖 `apps/*`。

API 路由：
- `/api/v1/client/*` 使用 UserAuthGuard
- `/api/v1/admin/*` 使用 AdminAuthGuard + PermissionGuard + AdminAuditInterceptor

## 3. UI 还原

读取 `admin_design_system.md` 并实现 design tokens。

核心颜色：
- primary #5146D8
- primary-hover #4538C5
- primary-light #EEF0FF
- background #F6F7FB
- surface #FFFFFF
- text-primary #202333
- text-secondary #8991A5
- border #E9EBF2
- success #20A47A
- warning #E9A23B
- danger #E45B68
- info #3B82F6

实现深色 Slate-Navy 主题。

布局：
- 1440×900 基准，1280px 适配
- Sidebar 240px
- Topbar 64px
- 内容边距 24px
- 12 栏布局
- 表格横向滚动、底部滑动条、批量操作条
- 深浅主题切换持久化
- 支持 prefers-reduced-motion

字体按 Design System：Afacad Flux、Instrument Sans、Source Code Pro；外部字体不可用时降级到本地/系统字体。

57 个页面逐页读取 DOM/CSS/脚本，记录布局、字段、按钮、筛选、表格、状态、Drawer/Modal。迁移为 React 组件，不得使用 iframe/WebView 包装原型。

Design System 提到 components sticker sheets，但 ZIP 无 components 目录；从现有 HTML 提取组件并实现本地组件库。

## 4. 71 页路由

必须以 `ADMIN_ROUTE_REGISTRY.md` 为正式路由清单，Page ID 与路由注册表统一。
9 个控制台导航分组：
1. 工作台
2. 用户与账户
3. 业务管理
4. 财务与对账
5. 多端产品管理
6. 产品运营
7. 数据分析
8. AI Agent Hub
9. 系统管理

5 个独立认证/异常页无 Sidebar。

页面要求：
- 稳定 Page ID
- 正确面包屑和 Sidebar 高亮
- 动态参数校验
- 403/404
- 返回列表保留筛选和分页
- 所有原型交互映射到真实路由或 Drawer/Modal
- 71/71 页面均有内容

缺少 HTML 的 14 页按现有设计系统和 Sitemap 补齐。

## 5. 管理员认证

管理员身份与普通用户账户分离。
- 独立管理员会话和 Cookie
- HttpOnly、Secure、SameSite
- CSRF/XSS/点击劫持防护
- 强制 MFA，按规范实现 TOTP；可预留 WebAuthn
- 15 分钟 MFA step-up
- 密码重置后撤销全部旧会话
- 登录失败限速和安全日志
- 恢复码只存 hash
- 企业 SSO 为可插拔 provider；未配置不能假装可用
- 禁止 Impersonation / 一键代登录用户

IP 白名单仅在真实配置后启用，必须有恢复流程防止锁死管理员。

## 6. RBAC

保留 8 角色：
- role_super_admin
- role_product_admin
- role_operations
- role_support
- role_finance_auditor
- role_devops
- role_privacy_auditor
- role_readonly_auditor

7 类动作：
- view
- create
- edit
- disable
- export
- approve
- decrypt_sensitive

统一权限键格式 `module:action`。
扩充 AdminModule 的 `agent_hub` 和 `agent_audit`。AI Hub 文档中的其他权限命名映射到统一权限键，禁止双重权限体系。
前端 PermissionGate 不是安全边界，后端 Guard/Service 必须再次校验。
默认拒绝未知权限。

## 7. 高危审批和敏感信息

高危动作：
用户禁用/恢复、身份合并/解绑、注销批准、敏感数据解密、批量导出、财务调整、MCP 停用、OAuth Scope 修改、Tool 下线、生产配置/维护模式/发布/回滚、角色权限变更、备份恢复。

必须：
- 显示环境、对象、影响范围
- 填写原因
- MFA step-up
- approval request（适用时）
- 双人审批，发起人不能审批本人
- 执行后审计

敏感数据默认脱敏。临时解密必须有权限、工单号、原因、审批、15 分钟临时授权、审计；不得先向前端返回明文再遮挡。

## 8. 业务模块

### Dashboard
真实统计：用户总数、DAU/WAU/MAU、新增用户、多端分布、档期业务、商务跟进、待处理事项、系统健康和最近操作。
跨端按内部 user_id 去重。每个指标有口径、时间、更新时间。无数据显示空状态。

### Users
用户列表/详情、Root ID、跨端身份、会话、安全、数据请求、注销、合并、禁用审批、导出、审计。
所有用户数据归属统一 user_id。
注销两步确认和 15 天冷静期，不物理删除财务历史。
合并需验证、影响预览、双人审批，不自动合并财务流水。

### Business
档期、待办、客户、商务跟进、职业资料、业务审计。
默认只读监管；纠错通过受控业务修正流程。

### Finance
严格区分报价、应收、实收、待收、已批准调整、支出、净现金流。
金额使用 Decimal/NUMERIC。
不允许直接修改历史流水。
对账快照不可变。
未批准差额不影响结清。
超 ¥500 调整按规范双人复核。
多币种不得直接相加。

### Apps
管理 mini_program/web/ios/android/admin 应用登记、版本、最低版本、发布元数据、回滚、强制更新、维护模式和 Feature Flags。
未接官方发布 API 时只能记录人工审核/发布状态，不能假装自动上架。

### Operations
公告、消息、微信订阅消息、协议、隐私、工单。
消息发送必须检查授权。
协议版本与用户同意记录关联。

### Analytics
增长、留存、多端重合、档期漏斗、财务分析、功能使用。
跨端按 user_id 去重，财务指标按币种和口径分开。

### AI Agent Hub
AG-001~011：
平台、MCP Server、Tools、Skills、CLI、OAuth、用户连接、调用审计、使用分析、配置。
严格区分各对象。平台状态必须真实。
Tool 沙箱禁止连接生产业务数据。
生产调用必须走统一 Domain。
高危 Tool 需 scope、确认、幂等和审计。
密钥只展示 SecretReferenceField。
未真实接入的外部平台显示待验证/开发中。

### System
SYS-001~009：管理员、角色、权限、审计、登录安全、监控、备份恢复、系统设置。
所有生产恢复、权限修改和系统安全变更需审批和审计。

## 9. 数据库

先审计现有 schema，使用 migration，不覆盖。

新增/完善：
- admin_users / admin_credentials
- admin_mfa_credentials / admin_recovery_codes
- admin_sessions / admin_ip_allowlist
- admin_roles / admin_permissions / admin_role_permissions / admin_user_roles
- admin_audit_events
- admin_approval_requests / admin_approval_decisions
- admin_sensitive_access_grants
- admin_export_jobs / admin_export_download_grants
- platform_apps / app_versions / app_releases / approvals
- feature_flags / feature_flag_rules / maintenance_windows / deployment_records
- announcements / targets / notification_jobs / delivery_logs
- legal_documents / versions / user_legal_consents
- support_tickets / messages / assignments
- analytics_events / daily_aggregates / metric_definitions / cohorts
- ai_platforms / capabilities / mcp_servers / health_checks
- agent_tools / versions / scopes
- agent_skills / versions / tool_bindings
- cli_clients / device_authorizations
- oauth_clients / redirect_uris / oauth_scopes
- user_agent_connections / agent_tokens(hash only) / agent_call_logs / config_versions / rate_limit_events

复用既有 users、schedules、tasks、clients、transactions、payments、settlements 等用户业务表，不建立重复业务真相表。

审计表 append-only；可实现 hash chain 和定期外部不可变归档，不得无证据宣称 WORM。

## 10. API

统一 `/api/v1/admin/*` 命名空间，所有接口 AdminAuthGuard、PermissionGuard、DTO validation、request_id 和审计。
OpenAPI 3.1 为唯一契约。
`packages/contracts` 维护 DTO；`api-client/admin` 生成类型安全 SDK。
所有前端 mutation 使用统一 loading/success/error 和 query invalidation。
后端是权限、审批、财务和系统状态的权威来源。

API 详细列表见 `ADMIN_API_DATABASE_BLUEPRINT.md`。

## 11. 前端响应
所有页面实现：
- skeleton
- empty
- error/retry
- forbidden
- not found
- expired session
- mutation pending
- success/failure

所有表格统一搜索、筛选、排序、分页、列配置、批量操作、横向滚动和 URL query 状态。
所有 Drawer/Modal 必须实现关闭、取消、确认、校验、pending 和失败恢复。
禁止先显示成功再等后端。

## 12. 测试和 CI
单测：RBAC、路由、脱敏、MFA、审批分离、Feature Flag、财务、跨端去重、Tool Scope、OAuth redirect URI。
集成：未登录 401、普通用户访问 Admin 403、无权限 403、敏感数据脱敏、无工单不能解密、财务不可变、用户隔离、Token 撤销。
E2E：登录/MFA、71 路由、用户详情九 Tab、注销/合并/禁用、财务审批、版本/开关、公告、AI Hub、403/404、主题。
CI：lint、typecheck、unit、integration、build、route coverage、permission coverage、dependency boundary、secret scan、migration validation、Playwright smoke。

## 13. 开发阶段
Phase 0：仓库和源文件审计，71 路由映射。
Phase 1：Monorepo、Admin Auth、MFA、RBAC、审计。
Phase 2：Shell、Design System、57 页面还原、14 页面补齐。
Phase 3：Dashboard + Users。
Phase 4：Business + Finance。
Phase 5：Apps + Releases + Flags。
Phase 6：Operations + Analytics。
Phase 7：AI Agent Hub。
Phase 8：System + 安全验收和上线准备。

## 14. 工程纪律
每次开工读取 TASK_STATE、git status、当前分支和现有代码。
不覆盖用户已有改动。
不直接推 main。
不部署生产，除非明确授权。
每轮更新 TASK_STATE、CHANGELOG_UI、IMPLEMENTATION_PROGRESS、route registry、OpenAPI、migrations 和测试报告。
状态：NOT_STARTED / IN_PROGRESS / BLOCKED / IMPLEMENTED / TESTED / ACCEPTED。
代码完成=IMPLEMENTED；测试通过=TESTED；用户验收=ACCEPTED。

## 15. 第一轮立即执行
现在实际执行 Phase 0：
1. 检查仓库和未提交文件。
2. 只读保存最新 ZIP。
3. 读取全部规范和 57 HTML。
4. 建立 71 Page ID / route registry。
5. 标记 57 有源 UI、14 需补齐。
6. 检查现有 apps/admin、apps/api、packages、database。
7. 输出目标架构差异和具体缺口。
8. 初始化必要目录/CI，但不覆盖现有代码。
9. 给出实际文件、命令和测试结果。
10. Phase 0 验收后继续 Phase 1；不得只输出计划就停止。

最终交付必须是真实可运行的 Admin Web + Admin API + 数据库应用，不是静态页面集合。
