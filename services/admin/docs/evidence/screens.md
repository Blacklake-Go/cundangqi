# 双视口截图与视觉复核索引

本表链接到最近一次完整门禁的截图。57 个有源页面的缩略图按原型、真实渲染、差异区域从左到右排列。SYS 与 AUTH 没有源 HTML，只记录实际渲染。完整原图保存在本机 .local/visual 目录。数据均来自隔离测试库。

差异百分比指正文中至少一个 RGB 通道相差超过 24 的像素占比。真实数据、时间、滚动位置和权限都会影响差异。数值用于定位复核项，不代表验收通过率。

| 页面 | 路径 | 1440×900 | 1280×900 |
|---|---|---|---|
| ADMIN-DASH-001 总览仪表盘 | `/dashboard` | [3.94% 对照](screens/ADMIN-DASH-001-1440.webp) | [5.81% 对照](screens/ADMIN-DASH-001-1280.webp) |
| ADMIN-DASH-002 待处理事项 | `/dashboard/tasks` | [6.54% 对照](screens/ADMIN-DASH-002-1440.webp) | [7.35% 对照](screens/ADMIN-DASH-002-1280.webp) |
| ADMIN-DASH-003 系统健康概览 | `/dashboard/health` | [4.15% 对照](screens/ADMIN-DASH-003-1440.webp) | [4.92% 对照](screens/ADMIN-DASH-003-1280.webp) |
| ADMIN-DASH-004 最近操作 | `/dashboard/operations` | [6.61% 对照](screens/ADMIN-DASH-004-1440.webp) | [6.34% 对照](screens/ADMIN-DASH-004-1280.webp) |
| ADMIN-USER-001 用户列表 | `/users` | [4.19% 对照](screens/ADMIN-USER-001-1440.webp) | [4.65% 对照](screens/ADMIN-USER-001-1280.webp) |
| ADMIN-USER-002 用户详情 | `/users/[userId]` | [6% 对照](screens/ADMIN-USER-002-1440.webp) | [7.09% 对照](screens/ADMIN-USER-002-1280.webp) |
| ADMIN-USER-003 多端身份管理 | `/users/identities` | [4.92% 对照](screens/ADMIN-USER-003-1440.webp) | [5.52% 对照](screens/ADMIN-USER-003-1280.webp) |
| ADMIN-USER-004 登录会话管理 | `/users/sessions` | [2.95% 对照](screens/ADMIN-USER-004-1440.webp) | [3.39% 对照](screens/ADMIN-USER-004-1280.webp) |
| ADMIN-USER-005 账户安全 | `/users/security` | [3.32% 对照](screens/ADMIN-USER-005-1440.webp) | [3.83% 对照](screens/ADMIN-USER-005-1280.webp) |
| ADMIN-USER-006 数据请求与注销 | `/users/data-requests` | [3.39% 对照](screens/ADMIN-USER-006-1440.webp) | [3.87% 对照](screens/ADMIN-USER-006-1280.webp) |
| ADMIN-USER-007 注销申请管理 | `/users/deletion-approvals` | [3.49% 对照](screens/ADMIN-USER-007-1440.webp) | [3.67% 对照](screens/ADMIN-USER-007-1280.webp) |
| ADMIN-USER-008 身份合并审核 | `/users/merge-approvals` | [3.71% 对照](screens/ADMIN-USER-008-1440.webp) | [4.07% 对照](screens/ADMIN-USER-008-1280.webp) |
| ADMIN-USER-009 账户禁用审核 | `/users/disable-approvals` | [3.76% 对照](screens/ADMIN-USER-009-1440.webp) | [4.04% 对照](screens/ADMIN-USER-009-1280.webp) |
| ADMIN-USER-010 用户数据导出中心 | `/users/exports` | [3.96% 对照](screens/ADMIN-USER-010-1440.webp) | [4.09% 对照](screens/ADMIN-USER-010-1280.webp) |
| ADMIN-USER-011 用户操作审计 | `/users/audit` | [4.11% 对照](screens/ADMIN-USER-011-1440.webp) | [4.51% 对照](screens/ADMIN-USER-011-1280.webp) |
| ADMIN-BIZ-001 档期管理 | `/business/schedules` | [4.03% 对照](screens/ADMIN-BIZ-001-1440.webp) | [4.31% 对照](screens/ADMIN-BIZ-001-1280.webp) |
| ADMIN-BIZ-002 档期详情 | `/business/schedules/[id]` | [2.13% 对照](screens/ADMIN-BIZ-002-1440.webp) | [2.45% 对照](screens/ADMIN-BIZ-002-1280.webp) |
| ADMIN-BIZ-003 待办管理 | `/business/todos` | [2.59% 对照](screens/ADMIN-BIZ-003-1440.webp) | [2.99% 对照](screens/ADMIN-BIZ-003-1280.webp) |
| ADMIN-BIZ-004 客户管理 | `/business/clients` | [2.72% 对照](screens/ADMIN-BIZ-004-1440.webp) | [3.15% 对照](screens/ADMIN-BIZ-004-1280.webp) |
| ADMIN-BIZ-005 商务跟进 | `/business/follow-ups` | [2.86% 对照](screens/ADMIN-BIZ-005-1440.webp) | [3.26% 对照](screens/ADMIN-BIZ-005-1280.webp) |
| ADMIN-BIZ-006 职业资料库 | `/business/career-assets` | [2.91% 对照](screens/ADMIN-BIZ-006-1440.webp) | [3.33% 对照](screens/ADMIN-BIZ-006-1280.webp) |
| ADMIN-BIZ-007 业务审计 | `/business/audit` | [2.32% 对照](screens/ADMIN-BIZ-007-1440.webp) | [2.66% 对照](screens/ADMIN-BIZ-007-1280.webp) |
| ADMIN-FIN-001 财务总览 | `/finance` | [4.56% 对照](screens/ADMIN-FIN-001-1440.webp) | [5.05% 对照](screens/ADMIN-FIN-001-1280.webp) |
| ADMIN-FIN-002 财务流水 | `/finance/transactions` | [2.34% 对照](screens/ADMIN-FIN-002-1440.webp) | [2.69% 对照](screens/ADMIN-FIN-002-1280.webp) |
| ADMIN-FIN-003 收款记录 | `/finance/payments` | [1.95% 对照](screens/ADMIN-FIN-003-1440.webp) | [2.25% 对照](screens/ADMIN-FIN-003-1280.webp) |
| ADMIN-FIN-004 结算管理 | `/finance/settlements` | [2.85% 对照](screens/ADMIN-FIN-004-1440.webp) | [3.18% 对照](screens/ADMIN-FIN-004-1280.webp) |
| ADMIN-FIN-005 月度快速对账 | `/finance/reconciliation` | [2.82% 对照](screens/ADMIN-FIN-005-1440.webp) | [3.23% 对照](screens/ADMIN-FIN-005-1280.webp) |
| ADMIN-FIN-006 财务调整审计 | `/finance/adjustments` | [2.55% 对照](screens/ADMIN-FIN-006-1440.webp) | [2.88% 对照](screens/ADMIN-FIN-006-1280.webp) |
| ADMIN-APP-001 应用总览 | `/apps` | [4.46% 对照](screens/ADMIN-APP-001-1440.webp) | [5.15% 对照](screens/ADMIN-APP-001-1280.webp) |
| ADMIN-APP-002 应用详情 | `/apps/[appId]` | [0.84% 对照](screens/ADMIN-APP-002-1440.webp) | [0.97% 对照](screens/ADMIN-APP-002-1280.webp) |
| ADMIN-APP-003 版本管理 | `/apps/versions` | [2.63% 对照](screens/ADMIN-APP-003-1440.webp) | [3% 对照](screens/ADMIN-APP-003-1280.webp) |
| ADMIN-APP-004 发布记录 | `/apps/releases` | [2.22% 对照](screens/ADMIN-APP-004-1440.webp) | [2.55% 对照](screens/ADMIN-APP-004-1280.webp) |
| ADMIN-APP-005 功能开关与灰度 | `/apps/feature-flags` | [3.61% 对照](screens/ADMIN-APP-005-1440.webp) | [4.07% 对照](screens/ADMIN-APP-005-1280.webp) |
| ADMIN-APP-006 维护模式 | `/apps/maintenance` | [2.93% 对照](screens/ADMIN-APP-006-1440.webp) | [3.33% 对照](screens/ADMIN-APP-006-1280.webp) |
| ADMIN-OPS-001 公告管理 | `/operations/announcements` | [2.51% 对照](screens/ADMIN-OPS-001-1440.webp) | [2.87% 对照](screens/ADMIN-OPS-001-1280.webp) |
| ADMIN-OPS-002 公告编辑 | `/operations/announcements/[id]` | [2.54% 对照](screens/ADMIN-OPS-002-1440.webp) | [2.93% 对照](screens/ADMIN-OPS-002-1280.webp) |
| ADMIN-OPS-003 消息通知 | `/operations/notifications` | [2.77% 对照](screens/ADMIN-OPS-003-1440.webp) | [3.19% 对照](screens/ADMIN-OPS-003-1280.webp) |
| ADMIN-OPS-004 微信订阅消息 | `/operations/wechat-subscribe` | [2.65% 对照](screens/ADMIN-OPS-004-1440.webp) | [3.05% 对照](screens/ADMIN-OPS-004-1280.webp) |
| ADMIN-OPS-005 协议与隐私政策 | `/operations/agreements` | [2.81% 对照](screens/ADMIN-OPS-005-1440.webp) | [3.24% 对照](screens/ADMIN-OPS-005-1280.webp) |
| ADMIN-OPS-006 用户工单 | `/operations/tickets` | [2.44% 对照](screens/ADMIN-OPS-006-1440.webp) | [2.79% 对照](screens/ADMIN-OPS-006-1280.webp) |
| ADMIN-DATA-001 用户增长 | `/analytics/growth` | [15.5% 对照](screens/ADMIN-DATA-001-1440.webp) | [17.84% 对照](screens/ADMIN-DATA-001-1280.webp) |
| ADMIN-DATA-002 活跃与留存 | `/analytics/retention` | [7.09% 对照](screens/ADMIN-DATA-002-1440.webp) | [7.63% 对照](screens/ADMIN-DATA-002-1280.webp) |
| ADMIN-DATA-003 多端使用分析 | `/analytics/multi-platform` | [5.7% 对照](screens/ADMIN-DATA-003-1440.webp) | [6.86% 对照](screens/ADMIN-DATA-003-1280.webp) |
| ADMIN-DATA-004 档期业务分析 | `/analytics/schedules` | [6.11% 对照](screens/ADMIN-DATA-004-1440.webp) | [6.59% 对照](screens/ADMIN-DATA-004-1280.webp) |
| ADMIN-DATA-005 财务业务分析 | `/analytics/finance` | [4.89% 对照](screens/ADMIN-DATA-005-1440.webp) | [6.08% 对照](screens/ADMIN-DATA-005-1280.webp) |
| ADMIN-DATA-006 功能使用分析 | `/analytics/features` | [3.65% 对照](screens/ADMIN-DATA-006-1440.webp) | [4.15% 对照](screens/ADMIN-DATA-006-1280.webp) |
| ADMIN-AG-001 智能体接入总览 | `/agent-hub` | [7.51% 对照](screens/ADMIN-AG-001-1440.webp) | [8.31% 对照](screens/ADMIN-AG-001-1280.webp) |
| ADMIN-AG-002 AI 平台管理 | `/agent-hub/platforms` | [1.86% 对照](screens/ADMIN-AG-002-1440.webp) | [2.17% 对照](screens/ADMIN-AG-002-1280.webp) |
| ADMIN-AG-003 MCP Server 管理 | `/agent-hub/mcp-servers` | [1.84% 对照](screens/ADMIN-AG-003-1440.webp) | [2.15% 对照](screens/ADMIN-AG-003-1280.webp) |
| ADMIN-AG-004 Tools 工具管理 | `/agent-hub/tools` | [1.9% 对照](screens/ADMIN-AG-004-1440.webp) | [2.23% 对照](screens/ADMIN-AG-004-1280.webp) |
| ADMIN-AG-005 Skills 技能管理 | `/agent-hub/skills` | [1.73% 对照](screens/ADMIN-AG-005-1440.webp) | [2% 对照](screens/ADMIN-AG-005-1280.webp) |
| ADMIN-AG-006 CLI 接入管理 | `/agent-hub/cli` | [1.92% 对照](screens/ADMIN-AG-006-1440.webp) | [2.22% 对照](screens/ADMIN-AG-006-1280.webp) |
| ADMIN-AG-007 OAuth 与授权管理 | `/agent-hub/oauth` | [1.82% 对照](screens/ADMIN-AG-007-1440.webp) | [2.11% 对照](screens/ADMIN-AG-007-1280.webp) |
| ADMIN-AG-008 用户连接管理 | `/agent-hub/connections` | [1.87% 对照](screens/ADMIN-AG-008-1440.webp) | [2.16% 对照](screens/ADMIN-AG-008-1280.webp) |
| ADMIN-AG-009 调用日志与审计 | `/agent-hub/audit-logs` | [1.59% 对照](screens/ADMIN-AG-009-1440.webp) | [1.84% 对照](screens/ADMIN-AG-009-1280.webp) |
| ADMIN-AG-010 使用量分析 | `/agent-hub/analytics` | [3.42% 对照](screens/ADMIN-AG-010-1440.webp) | [3.89% 对照](screens/ADMIN-AG-010-1280.webp) |
| ADMIN-AG-011 接入配置中心 | `/agent-hub/settings` | [3.81% 对照](screens/ADMIN-AG-011-1440.webp) | [4.4% 对照](screens/ADMIN-AG-011-1280.webp) |
| ADMIN-SYS-001 管理员列表 | `/system/admins` | [实物](screens/ADMIN-SYS-001-1440.webp) | [实物](screens/ADMIN-SYS-001-1280.webp) |
| ADMIN-SYS-002 新增/编辑管理员 | `/system/admins/[id]` | [实物](screens/ADMIN-SYS-002-1440.webp) | [实物](screens/ADMIN-SYS-002-1280.webp) |
| ADMIN-SYS-003 角色管理 | `/system/roles` | [实物](screens/ADMIN-SYS-003-1440.webp) | [实物](screens/ADMIN-SYS-003-1280.webp) |
| ADMIN-SYS-004 权限矩阵 | `/system/permissions` | [实物](screens/ADMIN-SYS-004-1440.webp) | [实物](screens/ADMIN-SYS-004-1280.webp) |
| ADMIN-SYS-005 操作审计 | `/system/audit` | [实物](screens/ADMIN-SYS-005-1440.webp) | [实物](screens/ADMIN-SYS-005-1280.webp) |
| ADMIN-SYS-006 登录安全 | `/system/login-security` | [实物](screens/ADMIN-SYS-006-1440.webp) | [实物](screens/ADMIN-SYS-006-1280.webp) |
| ADMIN-SYS-007 系统监控 | `/system/monitoring` | [实物](screens/ADMIN-SYS-007-1440.webp) | [实物](screens/ADMIN-SYS-007-1280.webp) |
| ADMIN-SYS-008 备份与恢复 | `/system/backups` | [实物](screens/ADMIN-SYS-008-1440.webp) | [实物](screens/ADMIN-SYS-008-1280.webp) |
| ADMIN-SYS-009 系统设置 | `/system/settings` | [实物](screens/ADMIN-SYS-009-1440.webp) | [实物](screens/ADMIN-SYS-009-1280.webp) |
| ADMIN-AUTH-001 管理员登录 | `/login` | [实物](screens/ADMIN-AUTH-001-1440-actual.png) | [实物](screens/ADMIN-AUTH-001-1280-actual.png) |
| ADMIN-AUTH-002 MFA 二步验证 | `/login/mfa` | [实物](screens/ADMIN-AUTH-002-1440-actual.png) | [实物](screens/ADMIN-AUTH-002-1280-actual.png) |
| ADMIN-AUTH-003 重置密码 | `/reset-password` | [实物](screens/ADMIN-AUTH-003-1440-actual.png) | [实物](screens/ADMIN-AUTH-003-1280-actual.png) |
| ADMIN-AUTH-004 403 无权限访问 | `/403` | [实物](screens/ADMIN-AUTH-004-1440-actual.png) | [实物](screens/ADMIN-AUTH-004-1280-actual.png) |
| ADMIN-AUTH-005 404 页面不存在 | `/404` | [实物](screens/ADMIN-AUTH-005-1440-actual.png) | [实物](screens/ADMIN-AUTH-005-1280-actual.png) |
