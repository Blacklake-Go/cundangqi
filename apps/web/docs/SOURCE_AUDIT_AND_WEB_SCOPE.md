# 存档期 Web 用户端｜源资料审计与实现说明

审计日期：2026-12-13  
依据：用户提供的 5 份资料（其中 App UI 第三稿 ZIP 与副本完全一致）。

## 1. 输入资料完整性

| 输入 | 实际检查 | 结论 |
|---|---:|---|
| `stitch_cundangqi_app-ui第三稿.zip` | 64 个 HTML 页面，159 个 ZIP 条目 | 有效 |
| `stitch_cundangqi_app-ui第三稿_副本.zip` | 64 个 HTML 页面 | 与第三稿逐文件 SHA-256 一致，重复副本，不应重复开发 |
| `stitch_cundangqi_admin_console.zip` | 57 个 HTML 页面，70 个文件 | 有效 |
| `存档期_全端统一开发总控提示词_V3.0.zip` | 23 个文件，含总控提示词、Domain/API、路由、RBAC、验收及嵌套原型归档 | 有效 |
| `cundangqi_design_systems.md` | 250 行设计规范 | 有效 |

## 2. 关键审计结论

### 用户端 UI
- 第三稿为 64 个 HTML：55 个小程序页面 + 9 个 App 专用页面。
- UI HTML 是视觉与交互原型，不是生产业务实现。
- 原型静态检查在 V3 审计中记录：约 400 处 `addEventListener`、355 处 `localStorage`、4 处 `sessionStorage`、28 处 `innerHTML`、0 处 `fetch(`。
- 因此原型中的本地状态、相对 HTML 链接不能直接视为生产 API、路由或持久化方案。
- ZIP 缺少 `routes.js`、`app-routes.js`、`DESIGN.md`、`tailwind.config.js` 和 `components/`。V3 已明确要求从页面注释、HTML 与设计 Token 重建，不能伪称原始文件存在。

### 管理后台
- 管理后台 ZIP 实际包含 57 个 HTML 页面。
- V3 Admin Sitemap / Route Registry 定义 71 个管理后台路由；其中 57 个有 HTML、14 个没有 HTML。缺失项为 `ADMIN-SYS-001~009`（9 页）及 `ADMIN-AUTH-001~005`（5 页）。
- Admin 与用户 Web 是不同产品端：Admin 的 RBAC、权限包、后台 API 不得被用户 Web 引入。
- 管理后台资料是业务域与运营边界的参考，不是用户 Web 的页面模板。

### 业务与工程边界
- 统一业务核心包括 Identity、Profile、Schedule、Availability/Vacation、Calendar、Todo、Business Follow-up、Client、Accounting、Payment/Settlement、Reconciliation、Reminder/Notification、Privacy、File/Export、Audit。
- 用户端推荐共享 `domain`、`contracts`、`api-client/client`、`design-tokens`、`money`；禁止依赖 Admin UI 或 `admin-permissions`。
- 既有 V3 架构中 Web 作为独立用户端应用边界，后端统一 API 与 PostgreSQL；App/Web 是主要产品端，小程序作为生态端。
- 财务金额需 Decimal/NUMERIC；API 金额使用 decimal string；时间用 ISO-8601 与 `timestamptz`，按用户 timezone 显示。
- 档期冲突必须由服务端在事务内重新校验；前端仅提供即时预检查，不可作为最终权威。
- 报价、应收、实收、支出、净现金流必须区分；不能把报价直接当到账。
- 身份 ID、手机号、Root Code、跨端账号绑定均按 V3 身份规范处理；Web 不能凭邮箱、昵称、IP 或设备猜测合并账户。

## 3. 本次 Web 产品范围

### Web 快捷工作台页面
1. 工作概览：档期、待确认、待办、收入摘要。
2. 档期管理：快速录入、编辑、列表、状态、时间冲突前端提示。
3. 日历视图：月历、日期档期速览。
4. 待办事项：创建、完成、删除、截止日与优先级。
5. 商务跟进：线索录入、阶段维护、转档期预填。
6. 客户与合作方：客户资料、联系人、合作汇总。
7. 财务记账：收入/支出录入、流水和收支摘要。
8. 个人资料：基础职业信息编辑。

以上是 Web 用户端的信息架构，不新增到小程序冻结的 55 路由，不改变 App 路由清单。

### 适合桌面端的交互原则
- 左侧工作区导航 + 顶部工具栏 + 内容工作区。
- 档期与商务数据采用可搜索表格；新建入口使用快捷弹窗。
- 日历使用桌面月视图；表单采用双列布局，窄屏自动收缩。
- 关键字段在一屏内录入；保留键盘可访问性、焦点状态与错误提示。
- 视觉延续 `#5146D8`、`#F6F7FB`、白色卡片、柔和阴影、12/16px 圆角、等宽金额与时间。
- V3 UI 治理将小程序浅色 UI 设为严格基准，虽然 Design System 描述 Dark Mode，但本次 Web 不自行启用深色切换，避免擅自扩展。

## 4. 当前交付运行状态与限制

本 ZIP 内的 Web 程序是**可运行的前端工作台原型**：
- 支持浏览器本地数据的新增、编辑、筛选、完成、日历查看、JSON 备份。
- 档期有前端时间重叠预检查。
- 本地数据写入浏览器 `localStorage`，适合 UI/流程验收和录入体验试用。

**尚未接入真实后端**：用户没有提供可调用的 API 服务地址、已部署的 API、Web 登录 OAuth/OTP 配置或后端运行仓库。因此当前版本不能宣称已具备跨设备同步、真实账号鉴权、并发锁档、服务器财务账本、文件上传、消息提醒、服务端审计或生产安全。示例数据仅为演示数据，不是真实用户数据。

## 5. 生产接入必须完成的工作

1. Web 登录：接入 V3 `/api/v1/client/auth/*`；Web channel identity 与 user session 必须由服务端签发。
2. 统一 API：按 `DOMAIN_DATABASE_API_SPEC_V3.md` 接入 profile、schedules、todos、clients、followups、accounting、payments、calendar、privacy、uploads。
3. 后端业务：冲突事务、幂等、Decimal 金额、user_id 数据隔离、审计事件均在服务端实现。
4. 权限：只使用用户端 client API 与用户会话；不得调用 Admin API。
5. 数据迁移：本地演示数据不得自动导入生产；需用户确认的迁移流程。
6. 自动化验收：Playwright 桌面 1440×900、1280×800、移动 390×844；页面功能 E2E、冲突边界、财务金额精度、权限隔离。
7. 发布门禁：typecheck/lint/build、API contract tests、E2E、视觉回归、依赖边界、安全扫描全部通过后才允许部署。

## 6. 源文件清单索引

### App / 小程序 HTML
```json
[
  {
    "file": "01_1_todo",
    "page_id": "01-1",
    "title": "01-1 待办工作台 — 存档期"
  },
  {
    "file": "02_1_schedule",
    "page_id": "02-1",
    "title": "02-1 排期管理 — 存档期"
  },
  {
    "file": "02_4_schedule_edit",
    "page_id": "02-4",
    "title": "02-4 编辑排期 — 存档期"
  },
  {
    "file": "02_3_schedule_detail",
    "page_id": "02-3",
    "title": "02-3 档期详情 — 存档期"
  },
  {
    "file": "01_2_all_todos",
    "page_id": "01-2",
    "title": "01-2 全部待办 — 存档期"
  },
  {
    "file": "02_2_create_schedule",
    "page_id": "02-2",
    "title": "02-2 新增档期 — 存档期"
  },
  {
    "file": "02_5_conflict",
    "page_id": "02-5",
    "title": "02-5 档期冲突提示 — 存档期"
  },
  {
    "file": "03_1_calendar",
    "page_id": "03-1",
    "title": "03-1 档期日历 — 存档期"
  },
  {
    "file": "04_1_accounting",
    "page_id": "04-1",
    "title": "04-1 商务记账 — 存档期"
  },
  {
    "file": "04_3_add_transaction",
    "page_id": "04-3",
    "title": "04-3 记一笔 — 存档期"
  },
  {
    "file": "01_3_create_todo",
    "page_id": "01-3",
    "title": "01-3 新增待办 — 存档期"
  },
  {
    "file": "01_4_todo_detail",
    "page_id": "01-4",
    "title": "01-4 待办详情 — 存档期"
  },
  {
    "file": "01_5_edit_todo",
    "page_id": "01-5",
    "title": "01-5 编辑待办 — 存档期"
  },
  {
    "file": "01_6_business_follow_up",
    "page_id": "01-6",
    "title": "01-6 商务跟进 — 存档期"
  },
  {
    "file": "01_7_reminders",
    "page_id": "01-7",
    "title": "01-7 提醒中心 — 存档期"
  },
  {
    "file": "02_6_select_client",
    "page_id": "02-6",
    "title": "02-6 客户选择 — 存档期"
  },
  {
    "file": "02_7_client_detail",
    "page_id": "02-7",
    "title": "02-7 客户详情 — 存档期"
  },
  {
    "file": "02_8_history",
    "page_id": "02-8",
    "title": "02-8 档期历史 — 存档期"
  },
  {
    "file": "02_9_availability",
    "page_id": "02-9",
    "title": "02-9 空闲管理 — 存档期"
  },
  {
    "file": "02_10_vacation",
    "page_id": "02-10",
    "title": "02-10 休假管理 — 存档期"
  },
  {
    "file": "03_2_week_view",
    "page_id": "03-2",
    "title": "03-2 周视图 — 存档期"
  },
  {
    "file": "03_3_day_view",
    "page_id": "03-3",
    "title": "03-3 日视图 — 存档期"
  },
  {
    "file": "03_4_date_detail",
    "page_id": "03-4",
    "title": "03-4 日期详情 — 存档期"
  },
  {
    "file": "03_5_day_schedules",
    "page_id": "03-5",
    "title": "03-5 当日档期列表 — 存档期"
  },
  {
    "file": "03_6_day_todos",
    "page_id": "03-6",
    "title": "03-6 当日待办列表 — 存档期"
  },
  {
    "file": "03_7_quick_add",
    "page_id": "03-7",
    "title": "03-7 快速新增排期 — 存档期"
  },
  {
    "file": "04_2_ledger",
    "page_id": "04-2",
    "title": "04-2 全部收支流水 — 存档期"
  },
  {
    "file": "04_4_add_expense",
    "page_id": "04-4",
    "title": "04-4 新增支出 — 存档期"
  },
  {
    "file": "04_5_collect_payment",
    "page_id": "04-5",
    "title": "04-5 档期收款 — 存档期"
  },
  {
    "file": "04_6_receipt_detail",
    "page_id": "04-6",
    "title": "04-6 收款详情 — 存档期"
  },
  {
    "file": "04_7_settlement",
    "page_id": "04-7",
    "title": "04-7 结算详情 — 存档期"
  },
  {
    "file": "04_8_monthly_report",
    "page_id": "04-8",
    "title": "04-8 月度财务报表 — 存档期"
  },
  {
    "file": "04_9_category_stats",
    "page_id": "04-9",
    "title": "04-9 分类统计 — 存档期"
  },
  {
    "file": "04_10_export_bills",
    "page_id": "04-10",
    "title": "04-10 账单导出 — 存档期"
  },
  {
    "file": "04_11_reconcile",
    "page_id": "04-11",
    "title": "04-11 快速对账 — 存档期"
  },
  {
    "file": "05_1_profile",
    "page_id": "05-1",
    "title": "05-1 个人中心 — 存档期"
  },
  {
    "file": "05_4_clients",
    "page_id": "05-4",
    "title": "05-4 客户通讯录 — 存档期"
  },
  {
    "file": "05_2_profile_info",
    "page_id": "05-2",
    "title": "05-2 个人资料 — 存档期"
  },
  {
    "file": "05_3_edit_profile",
    "page_id": "05-3",
    "title": "05-3 编辑个人资料 — 存档期"
  },
  {
    "file": "05_5_client_form",
    "page_id": "05-5",
    "title": "05-5 新增/编辑客户 — 存档期"
  },
  {
    "file": "05_7_categories",
    "page_id": "05-7",
    "title": "05-7 收支分类管理 — 存档期"
  },
  {
    "file": "05_8_reminder_settings",
    "page_id": "05-8",
    "title": "05-8 提醒设置 — 存档期"
  },
  {
    "file": "05_9_default_settings",
    "page_id": "05-9",
    "title": "05-9 默认设置 — 存档期"
  },
  {
    "file": "05_10_privacy_security",
    "page_id": "05-10",
    "title": "05-10 隐私与安全 — 存档期"
  },
  {
    "file": "06_1_auth_login",
    "page_id": "06-1",
    "title": "06-1 微信授权登录与协议 — 存档期"
  },
  {
    "file": "05_11_terms_of_service",
    "page_id": "05-11",
    "title": "05-11 用户服务协议 — 存档期"
  },
  {
    "file": "05_12_privacy_policy",
    "page_id": "05-12",
    "title": "05-12 隐私保护说明 — 存档期"
  },
  {
    "file": "05_13_about",
    "page_id": "05-13",
    "title": "05-13 关于存档期 — 存档期"
  },
  {
    "file": "06_8_system_states",
    "page_id": "06-8",
    "title": "06-8 系统状态 — 存档期"
  },
  {
    "file": "06_2_onboarding",
    "page_id": "06-2",
    "title": "06-2 首次进入资料设置 — 存档期"
  },
  {
    "file": "06_3_global_modals",
    "page_id": "06-3",
    "title": "06-3 全局弹窗与提示 — 存档期"
  },
  {
    "file": "06_4_date_time_pickers",
    "page_id": "06-4",
    "title": "06-4 日期与时间选择器 — 存档期"
  },
  {
    "file": "06_5_amount_input",
    "page_id": "06-5",
    "title": "06-5 金额输入组件 — 存档期"
  },
  {
    "file": "06_6_empty_states",
    "page_id": "06-6",
    "title": "06-6 通用空状态 — 存档期"
  },
  {
    "file": "06_7_loading_states",
    "page_id": "06-7",
    "title": "06-7 通用加载状态 — 存档期"
  },
  {
    "file": "app_auth_001_ios_android",
    "page_id": "APP-AUTH-001",
    "title": "APP-AUTH-001 登录首页 — 存档期"
  },
  {
    "file": "app_auth_002",
    "page_id": "APP-AUTH-002",
    "title": "APP-AUTH-002 手机号验证码登录 — 存档期"
  },
  {
    "file": "app_auth_003",
    "page_id": "APP-AUTH-003",
    "title": "APP-AUTH-003 第三方授权过程 — 存档期"
  },
  {
    "file": "app_auth_004",
    "page_id": "APP-AUTH-004",
    "title": "APP-AUTH-004 首次登录账户确认 — 存档期"
  },
  {
    "file": "app_profile_001_app",
    "page_id": "APP-PROFILE-001",
    "title": "APP-PROFILE-001 个人中心 — 存档期"
  },
  {
    "file": "app_account_001",
    "page_id": "APP-ACCOUNT-001",
    "title": "APP-ACCOUNT-001 账号绑定管理 — 存档期"
  },
  {
    "file": "app_account_002_008_010_012",
    "page_id": "APP-ACCOUNT-002~008/010/012",
    "title": "APP-ACCOUNT-002~008 渠道绑定详情 — 存档期"
  },
  {
    "file": "app_account_009",
    "page_id": "APP-ACCOUNT-009",
    "title": "APP-ACCOUNT-009 手机号绑定与更换 — 存档期"
  },
  {
    "file": "app_account_011",
    "page_id": "APP-ACCOUNT-011",
    "title": "APP-ACCOUNT-011 身份冲突与账户合并 — 存档期"
  }
]
```

### Admin HTML
```json
[
  {
    "file": "admin_dash_001",
    "page_id": null,
    "title": "ADMIN-DASH-001｜总览仪表盘 — 存档期 Admin"
  },
  {
    "file": "admin_user_001",
    "page_id": null,
    "title": "ADMIN-USER-001｜用户列表 — 存档期 Admin"
  },
  {
    "file": "admin_dash_002",
    "page_id": null,
    "title": "ADMIN-DASH-002｜待处理事项 — 存档期 Admin"
  },
  {
    "file": "admin_dash_003",
    "page_id": null,
    "title": "ADMIN-DASH-003｜系统健康概览 — 存档期 Admin"
  },
  {
    "file": "admin_user_002",
    "page_id": null,
    "title": "ADMIN-USER-002｜用户详情 — 存档期 Admin"
  },
  {
    "file": "admin_user_003",
    "page_id": null,
    "title": "ADMIN-USER-003｜多端身份管理 — 存档期 Admin"
  },
  {
    "file": "admin_biz_001",
    "page_id": null,
    "title": "ADMIN-BIZ-001｜档期管理 — 存档期 Admin"
  },
  {
    "file": "admin_biz_002",
    "page_id": null,
    "title": "ADMIN-BIZ-002｜档期详情 — 存档期 Admin"
  },
  {
    "file": "admin_biz_003",
    "page_id": null,
    "title": "ADMIN-BIZ-003｜待办管理 — 存档期 Admin"
  },
  {
    "file": "admin_dash_004",
    "page_id": null,
    "title": "ADMIN-DASH-004｜最近操作 — 存档期 Admin"
  },
  {
    "file": "admin_user_004",
    "page_id": null,
    "title": "ADMIN-USER-004｜登录会话管理 — 存档期 Admin"
  },
  {
    "file": "admin_user_005",
    "page_id": null,
    "title": "ADMIN-USER-005｜账户安全 — 存档期 Admin"
  },
  {
    "file": "admin_user_006",
    "page_id": null,
    "title": "ADMIN-USER-006｜数据请求与注销 — 存档期 Admin"
  },
  {
    "file": "admin_biz_004",
    "page_id": null,
    "title": "ADMIN-BIZ-004｜客户管理 — 存档期 Admin"
  },
  {
    "file": "admin_biz_005",
    "page_id": null,
    "title": "ADMIN-BIZ-005｜商务跟进管理 — 存档期 Admin"
  },
  {
    "file": "admin_biz_006",
    "page_id": null,
    "title": "ADMIN-BIZ-006｜职业资料库 — 存档期 Admin"
  },
  {
    "file": "admin_fin_001",
    "page_id": null,
    "title": "ADMIN-FIN-001｜财务总览 — 存档期 Admin"
  },
  {
    "file": "admin_fin_002",
    "page_id": null,
    "title": "ADMIN-FIN-002｜财务流水 — 存档期 Admin"
  },
  {
    "file": "admin_fin_003",
    "page_id": null,
    "title": "ADMIN-FIN-003｜收款记录 — 存档期 Admin"
  },
  {
    "file": "admin_fin_004",
    "page_id": null,
    "title": "ADMIN-FIN-004｜结算管理 — 存档期 Admin"
  },
  {
    "file": "admin_fin_005",
    "page_id": null,
    "title": "ADMIN-FIN-005｜月度快速对账 — 存档期 Admin"
  },
  {
    "file": "admin_fin_006",
    "page_id": null,
    "title": "ADMIN-FIN-006｜财务调整审计 — 存档期 Admin"
  },
  {
    "file": "admin_biz_007",
    "page_id": null,
    "title": "ADMIN-BIZ-007｜业务审计 — 存档期 Admin"
  },
  {
    "file": "admin_app_001",
    "page_id": null,
    "title": "ADMIN-APP-001｜应用总览 — 存档期 Admin"
  },
  {
    "file": "admin_app_002",
    "page_id": null,
    "title": "ADMIN-APP-002｜应用详情 — 存档期 Admin"
  },
  {
    "file": "admin_app_003",
    "page_id": null,
    "title": "ADMIN-APP-003｜版本管理 — 存档期 Admin"
  },
  {
    "file": "admin_app_004",
    "page_id": null,
    "title": "ADMIN-APP-004｜发布记录 — 存档期 Admin"
  },
  {
    "file": "admin_app_005",
    "page_id": null,
    "title": "ADMIN-APP-005｜功能开关 — 存档期 Admin"
  },
  {
    "file": "admin_app_006",
    "page_id": null,
    "title": "ADMIN-APP-006｜维护模式 — 存档期 Admin"
  },
  {
    "file": "admin_ops_001",
    "page_id": null,
    "title": "ADMIN-OPS-001｜公告管理 — 存档期 Admin"
  },
  {
    "file": "admin_ops_002",
    "page_id": null,
    "title": "ADMIN-OPS-002｜公告编辑 — 存档期 Admin"
  },
  {
    "file": "admin_ops_003",
    "page_id": null,
    "title": "ADMIN-OPS-003｜消息通知管理 — 存档期 Admin"
  },
  {
    "file": "admin_ops_004",
    "page_id": null,
    "title": "ADMIN-OPS-004｜微信订阅消息 — 存档期 Admin"
  },
  {
    "file": "admin_ops_005",
    "page_id": null,
    "title": "ADMIN-OPS-005｜协议管理 — 存档期 Admin"
  },
  {
    "file": "admin_ops_006",
    "page_id": null,
    "title": "ADMIN-OPS-006｜用户工单 — 存档期 Admin"
  },
  {
    "file": "admin_data_001",
    "page_id": null,
    "title": "ADMIN-DATA-001｜用户增长 — 存档期 Admin"
  },
  {
    "file": "admin_data_002",
    "page_id": null,
    "title": "ADMIN-DATA-002｜活跃与留存 — 存档期 Admin"
  },
  {
    "file": "admin_data_003",
    "page_id": null,
    "title": "ADMIN-DATA-003｜多端使用分析 — 存档期 Admin"
  },
  {
    "file": "admin_data_004",
    "page_id": null,
    "title": "ADMIN-DATA-004｜档期业务分析 — 存档期 Admin"
  },
  {
    "file": "admin_data_005",
    "page_id": null,
    "title": "ADMIN-DATA-005｜财务业务分析 — 存档期 Admin"
  },
  {
    "file": "admin_data_006",
    "page_id": null,
    "title": "ADMIN-DATA-006｜功能使用分析 — 存档期 Admin"
  },
  {
    "file": "admin_user_007",
    "page_id": null,
    "title": "ADMIN-USER-007｜注销申请管理 — 存档期 Admin"
  },
  {
    "file": "admin_user_008",
    "page_id": null,
    "title": "ADMIN-USER-008｜身份合并审核 — 存档期 Admin"
  },
  {
    "file": "admin_user_009",
    "page_id": null,
    "title": "ADMIN-USER-009｜账户禁用审核 — 存档期 Admin"
  },
  {
    "file": "admin_user_010",
    "page_id": null,
    "title": "ADMIN-USER-010｜用户数据导出中心 — 存档期 Admin"
  },
  {
    "file": "admin_user_011",
    "page_id": null,
    "title": "ADMIN-USER-011｜用户操作审计 — 存档期 Admin"
  },
  {
    "file": "admin_ag_001",
    "page_id": null,
    "title": "ADMIN-AG-001｜智能体接入总览 — 存档期 Admin"
  },
  {
    "file": "admin_ag_002_ai",
    "page_id": null,
    "title": "ADMIN-AG-002｜AI 平台管理 — 存档期 Admin"
  },
  {
    "file": "admin_ag_003_mcp_server",
    "page_id": null,
    "title": "ADMIN-AG-003｜MCP Server 管理 — 存档期 Admin"
  },
  {
    "file": "admin_ag_004_tools",
    "page_id": null,
    "title": "ADMIN-AG-004｜Tools 工具管理 — 存档期 Admin"
  },
  {
    "file": "admin_ag_005_skills",
    "page_id": null,
    "title": "ADMIN-AG-005｜Skills 技能管理 — 存档期 Admin"
  },
  {
    "file": "admin_ag_006_cli",
    "page_id": null,
    "title": "ADMIN-AG-006｜CLI 接入管理 — 存档期 Admin"
  },
  {
    "file": "admin_ag_007_oauth",
    "page_id": null,
    "title": "ADMIN-AG-007｜OAuth 与授权管理 — 存档期 Admin"
  },
  {
    "file": "admin_ag_008",
    "page_id": null,
    "title": "ADMIN-AG-008｜用户连接管理 — 存档期 Admin"
  },
  {
    "file": "admin_ag_009",
    "page_id": null,
    "title": "ADMIN-AG-009｜调用日志与审计 — 存档期 Admin"
  },
  {
    "file": "admin_ag_010",
    "page_id": null,
    "title": "ADMIN-AG-010｜使用量分析 — 存档期 Admin"
  },
  {
    "file": "admin_ag_011",
    "page_id": null,
    "title": "ADMIN-AG-011｜接入配置中心 — 存档期 Admin"
  }
]
```
