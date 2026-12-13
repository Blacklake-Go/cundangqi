# 存档期 Admin｜全量页面分类目录与交互路由映射表（71 页）

按照左侧导航 **9 个导航分组**（66 个控制台业务页）+ **5 个独立 Web 系统页**，以及 **主列表 → 详情/抽屉 → 关联子流 → 审批/审计** 的交互逻辑顺序整理并统一编号。

## 全局交互逻辑总纲（Global Interaction & Routing Contract）

1. **统一壳层与导航联动**：所有控制台业务页（66 页，含 61 个侧边栏直达页 + 5 个详情/编辑子页）共享固定 `240px` 左侧栏（9 大分组、支持折叠至 `72px` 与分组展开/收起，`aria-current="page"` 自动高亮当前页或所属父列表页）与 `64px` 吸顶顶栏（面包屑、返回上级、Page ID、`PROD 生产环境` 状态徽章）；所有认证/异常页（5 页）采用无侧栏独立居中布局，后台「退出 / 切换账号」与 RBAC 路由守卫均指向本组页面。
2. **统一数据表格引擎**：全站表格统一采用单搜索框 +「搜索 / 筛选 / 排序 / 刷新」工具栏、可折叠快捷筛选条、固定首列复选框 + 次列序号、全单元格 `whitespace-nowrap` 横向自适应滚动，以及勾选多行后自动浮出的轻量批量操作条（批量导出所选、批量切换状态、复制选中编号）。
3. **详情抽屉与高危二次确认**：列表行点击进入详情页（`[id]`/`[userId]`）或右侧滑出详情抽屉（Drawer）；涉及注销批准、身份合并、账户禁用/恢复、维护模式切换、财务调平的高危操作必须经过二次确认弹窗 + 必填原因 + 不可篡改审计留痕。
4. **权限隔离与双人复核**：默认对手机号、邮箱、OpenID、私密附件脱敏展示；明文查看需申请临时查看并记录工单号；注销、合并、禁用与超阈值财务调整实行提交人与审批人分离的双人复核约束。
5. **浅色 / 深色双主题联动**：首页右上角提供「浅色 / 深色」分段切换按钮，其余 70 页右上角提供快捷切换按钮；切换状态跨页持久记忆，深色模式采用低冲突 Slate-Navy 阶梯配色。
6. **表格底部全宽列滑动条与克制微动效**：当数据表格存在未展示列时，鼠标悬停或点击表格区域会在表格正下方展开全宽横向滑动条（支持拖拽滑块与左右步进），全站仅保留轻量稳定的状态过渡并兼容系统减少动态偏好。

---

## 一、工作台（Workspace）

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 1.1 | `ADMIN-DASH-001` | 总览仪表盘 | `/dashboard` | 控制台首页入口，下钻至待处理事项、用户管理、月度对账、功能开关 |
| 1.2 | `ADMIN-DASH-002` | 待处理事项 | `/dashboard/tasks` | 汇总待审批发布、对账差异、注销申请与高优工单，点击跳转对应处理页 |
| 1.3 | `ADMIN-DASH-003` | 系统健康概览 | `/dashboard/health` | 展示网关/数据库/存储健康摘要，可下钻至 `ADMIN-SYS-007` 系统监控 |
| 1.4 | `ADMIN-DASH-004` | 最近操作 | `/dashboard/operations` | 展示近期管理员变更摘要，可下钻至 `ADMIN-SYS-005` 操作审计 |

---

## 二、用户与账户（Users & Accounts，11 页）

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 2.1 | `ADMIN-USER-001` | 用户列表 | `/users` | 全端统一用户检索入口（4 个可点击 KPI 筛选卡 + 默认脱敏），点击行进入 `2.2` 用户详情 |
| 2.2 | `ADMIN-USER-002` | 用户详情 | `/users/[userId]` | 由 `2.1` 进入，含 7 角色权限切换、5 态预览、9 个业务 Tab、敏感字段临时查看弹窗与详情抽屉 |
| 2.3 | `ADMIN-USER-003` | 多端身份管理 | `/users/identities` | 管理微信/Web/iOS/Android 身份绑定、发起合并跳转 `2.8` 与解绑 |
| 2.4 | `ADMIN-USER-004` | 登录会话管理 | `/users/sessions` | 查看跨端在线设备与 Token 状态，支持单端/全端强制下线并写审计 |
| 2.5 | `ADMIN-USER-005` | 账户安全 | `/users/security` | 异常登录风控、账号封禁/解封（需二次确认与理由），联动 `2.9` 禁用审核 |
| 2.6 | `ADMIN-USER-006` | 数据请求与注销 | `/users/data-requests` | 个人数据导出请求与注销入口，可下钻至 `2.7` 注销审核与 `2.10` 导出中心 |
| 2.7 | `ADMIN-USER-007` | 注销申请管理 | `/users/deletion-approvals` | 注销审批队列、在途业务/财务核查抽屉与两步确认弹窗（进入 15 天冷静期，不直接物理删库） |
| 2.8 | `ADMIN-USER-008` | 身份合并审核 | `/users/merge-approvals` | 主/从账户合并冲突预览抽屉与「禁止自动合并财务流水」红线拦截 |
| 2.9 | `ADMIN-USER-009` | 账户禁用审核 | `/users/disable-approvals` | 禁用与恢复双人复核队列，自动拦截提交人本人审批 |
| 2.10 | `ADMIN-USER-010` | 用户数据导出中心 | `/users/exports` | 跟踪 6 种导出任务状态，提供 15 分钟短时授权下载令牌签发与撤销 |
| 2.11 | `ADMIN-USER-011` | 用户操作审计 | `/users/audit` | WORM 不可篡改审计流，支持多维筛选与脱敏 Before / After JSON Diff 抽屉 |

---

## 三、业务管理（Business & Finance）

### 3A. 核心业务管理

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 3.1 | `ADMIN-BIZ-001` | 档期管理 | `/business/schedules` | 全端档期检索与状态监管，点击行进入 `3.2` 档期详情 |
| 3.2 | `ADMIN-BIZ-002` | 档期详情 | `/business/schedules/[id]` | 由 `3.1` 进入，核查档期时间轴、关联客户、报价与结算状态 |
| 3.3 | `ADMIN-BIZ-003` | 待办管理 | `/business/todos` | 跨端待办事项监管与异常状态排查 |
| 3.4 | `ADMIN-BIZ-004` | 客户管理 | `/business/clients` | 创作者客户档案监管（联系方式默认脱敏） |
| 3.5 | `ADMIN-BIZ-005` | 商务跟进 | `/business/follow-ups` | 商务洽谈线索流转监测与成单转化核查 |
| 3.6 | `ADMIN-BIZ-006` | 职业资料库 | `/business/career-assets` | 公开资料元数据监管，私密附件需填写案号授权调阅 |
| 3.7 | `ADMIN-BIZ-007` | 业务审计 | `/business/audit` | 档期、客户、资料关键业务变更的不可篡改审计流 |

### 3B. 财务与对账

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 3.8 | `ADMIN-FIN-001` | 财务总览 | `/finance` | 严格区分合作报价、待收余额与实际入账净额（CNY 口径） |
| 3.9 | `ADMIN-FIN-002` | 财务流水 | `/finance/transactions` | 全量资金流水明细检索与合规导出 |
| 3.10 | `ADMIN-FIN-003` | 收款记录 | `/finance/payments` | 分渠道到账凭证核验与核销状态管理 |
| 3.11 | `ADMIN-FIN-004` | 结算管理 | `/finance/settlements` | 创作者商务结算单流转与异常挂起处理 |
| 3.12 | `ADMIN-FIN-005` | 月度快速对账 | `/finance/reconciliation` | 按账期自动对账、定位差异笔数并触发 `3.13` 调整审批 |
| 3.13 | `ADMIN-FIN-006` | 财务调整审计 | `/finance/adjustments` | 差额调平申请（超 ¥500 强制双人复核）与审计留痕 |

---

## 四、多端产品管理（Multi-Platform Apps）

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 4.1 | `ADMIN-APP-001` | 应用总览 | `/apps` | 微信/Web/iOS/Android 及 Admin 自身登记总览，点击进入 `4.2` |
| 4.2 | `ADMIN-APP-002` | 应用详情 | `/apps/[appId]` | 由 `4.1` 进入，配置单端 AppID、最低兼容版本与升级策略 |
| 4.3 | `ADMIN-APP-003` | 版本管理 | `/apps/versions` | 提交新版本、审核发布与强制更新基线设置 |
| 4.4 | `ADMIN-APP-004` | 发布记录 | `/apps/releases` | 全端发布历史流水与一键回滚记录 |
| 4.5 | `ADMIN-APP-005` | 功能开关与灰度 | `/apps/feature-flags` | 按端/环境/白名单控制功能开关与灰度比例 |
| 4.6 | `ADMIN-APP-006` | 维护模式 | `/apps/maintenance` | 各端停机维护公告与紧急阻断开关（需二次确认） |

---

## 五、产品运营（Operations & Support）

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 5.1 | `ADMIN-OPS-001` | 公告管理 | `/operations/announcements` | 公告列表与上下线控制，点击新建/编辑进入 `5.2` |
| 5.2 | `ADMIN-OPS-002` | 公告编辑 | `/operations/announcements/[id]` | 由 `5.1` 进入，编辑多端定向公告内容与定时发布策略 |
| 5.3 | `ADMIN-OPS-003` | 消息通知 | `/operations/notifications` | 站内信/Push 任务下发与触达率追踪 |
| 5.4 | `ADMIN-OPS-004` | 微信订阅消息 | `/operations/wechat-subscribe` | 微信小程序订阅消息模板 ID 与发送配额管理 |
| 5.5 | `ADMIN-OPS-005` | 协议与隐私政策 | `/operations/agreements` | 统一维护《隐私政策》与《用户服务协议》生效版本 |
| 5.6 | `ADMIN-OPS-006` | 用户工单 | `/operations/tickets` | 受理用户反馈与工单，关联脱敏用户档案流转 |

---

## 六、数据分析（Analytics）

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 6.1 | `ADMIN-DATA-001` | 用户增长 | `/analytics/growth` | 统一 `user_id` 去重的新增注册趋势与渠道归因 |
| 6.2 | `ADMIN-DATA-002` | 活跃与留存 | `/analytics/retention` | DAU/WAU/MAU 粘性与周新增 Cohort 留存矩阵 |
| 6.3 | `ADMIN-DATA-003` | 多端使用分析 | `/analytics/multi-platform` | 跨端去重活跃与双端/三端组合重合矩阵 |
| 6.4 | `ADMIN-DATA-004` | 档期业务分析 | `/analytics/schedules` | 档期履约漏斗、线索转化率与行业类型分布 |
| 6.5 | `ADMIN-DATA-005` | 财务业务分析 | `/analytics/finance` | 统一 CNY 口径，拆分报价、待收与实收及回款周期 |
| 6.6 | `ADMIN-DATA-006` | 功能使用分析 | `/analytics/features` | 核心模块 MAU 渗透率与使用者留存关联分析 |

---

## 七、AI Agent Hub（智能体接入中心，11 页）

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 7.1 | `ADMIN-AG-001` | 智能体接入总览 | `/agent-hub` | 智能体生态健康概览、4 态预览与下钻至平台/MCP/Tools/审计/风控等子页 |
| 7.2 | `ADMIN-AG-002` | AI 平台管理 | `/agent-hub/platforms` | 管理豆包/ChatGPT/WorkBuddy/Dots/Muse 等平台兼容状态（已验证/开发中/待验证/不支持）与绑定 MCP/OAuth |
| 7.3 | `ADMIN-AG-003` | MCP Server 管理 | `/agent-hub/mcp-servers` | 管理 MCP Server 实例、Transport/Endpoint 与状态启停（高危变更需 MFA 二次确认） |
| 7.4 | `ADMIN-AG-004` | Tools 工具管理 | `/agent-hub/tools` | 管理暴露给智能体的 Tool、JSON Schema、权限 Scope 与确认策略（自动/二次确认/禁止） |
| 7.5 | `ADMIN-AG-005` | Skills 技能管理 | `/agent-hub/skills` | 管理可编排技能包、关联 Tools 集合与版本发布状态 |
| 7.6 | `ADMIN-AG-006` | CLI 接入管理 | `/agent-hub/cli` | 管理 CLI 客户端版本、设备授权策略与 Token 生命周期 |
| 7.7 | `ADMIN-AG-007` | OAuth 与授权管理 | `/agent-hub/oauth` | 管理 OAuth2 Client、Scope 字典、Redirect URI 白名单与高危撤权确认 |
| 7.8 | `ADMIN-AG-008` | 用户连接管理 | `/agent-hub/connections` | 绑定统一 Root User ID（`root_code`）的用户外部智能体授权连接列表与一键吊销 |
| 7.9 | `ADMIN-AG-009` | 调用日志与审计 | `/agent-hub/audit-logs` | 不可篡改工具调用审计流，支持按 Root User ID / Platform / Tool 筛选与 JSON 入参出参抽屉 |
| 7.10 | `ADMIN-AG-010` | 使用量分析 | `/agent-hub/analytics` | 按平台/Tool/时间周期统计调用量、成功率、延迟与限流命中趋势 |
| 7.11 | `ADMIN-AG-011` | 接入配置中心 | `/agent-hub/settings` | 全局 Agent 接入总开关、限流阈值、高危确认策略与统一 Domain 隔离开关（需 MFA 二次确认） |

---

## 八、系统管理（System & Security，9 页）

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 7.1 | `ADMIN-SYS-001` | 管理员列表 | `/system/admins` | 内部管理员账号与 MFA 状态列表，点击新增/编辑进入 `7.2` |
| 7.2 | `ADMIN-SYS-002` | 新增/编辑管理员 | `/system/admins/[id]` | 由 `7.1` 进入，配置角色、IP 白名单与临时解密授权 |
| 7.3 | `ADMIN-SYS-003` | 角色管理 | `/system/roles` | 管理 8 个内置标准 RBAC 角色定义，可跳转 `7.4` |
| 7.4 | `ADMIN-SYS-004` | 权限矩阵 | `/system/permissions` | 模块 × 7 类细粒度动作（查看/创建/编辑/禁用/导出/审批/解密）矩阵 |
| 7.5 | `ADMIN-SYS-005` | 操作审计 | `/system/audit` | WORM 不可篡改审计日志、脱敏前后 Diff 与审批链 |
| 7.6 | `ADMIN-SYS-006` | 登录安全 | `/system/login-security` | 后台强制 MFA、会话超时与异常登录拦截日志 |
| 7.7 | `ADMIN-SYS-007` | 系统监控 | `/system/monitoring` | 统一 API 网关 SLA、微服务节点与队列积压监控 |
| 7.8 | `ADMIN-SYS-008` | 备份与恢复 | `/system/backups` | 全量加密快照、异地容灾与 PITR 时间点恢复 |
| 7.9 | `ADMIN-SYS-009` | 系统设置 | `/system/settings` | 平台基准币种、对账账期日、双人审批阈值与全局隐私开关 |

---

## 八（09）、Web 系统页（独立认证与异常页）

> 独立无侧边栏页面，不计入左侧导航业务菜单；所有后台主页面顶部「退出 / 切换账号」与 RBAC 路由守卫均指向本组页面。

| 序号 | 页面编号 | 页面名称 | Next.js 路由 | 交互与路由映射逻辑 |
| :--- | :--- | :--- | :--- | :--- |
| 8.1 | `ADMIN-AUTH-001` | 管理员登录 | `/login` | 支持密码登录与企业微信扫码切换，校验后跳转 `8.2` MFA 二步验证或工作台；支持跳转 `8.3` 重置密码 |
| 8.2 | `ADMIN-AUTH-002` | MFA 二步验证 | `/login/mfa` | 6 位 TOTP 动态口令校验，通过后进入 `/dashboard`；支持返回 `8.1` 或跳转 `8.3` 备用恢复 |
| 8.3 | `ADMIN-AUTH-003` | 重置密码 | `/reset-password` | 企业邮箱验证码校验与新密码强度校验，提交后注销旧会话并返回 `8.1` 登录页 |
| 8.4 | `ADMIN-AUTH-004` | 403 无权限访问 | `/403` | RBAC 路由守卫拦截页，展示当前角色与缺失权限键，支持切换高权限账号（`8.1`）或返回 `/dashboard` |
| 8.5 | `ADMIN-AUTH-005` | 404 页面不存在 | `/404` | 路由异常兜底页，展示请求路径，支持返回 `/dashboard` 或前往 `/login` |

