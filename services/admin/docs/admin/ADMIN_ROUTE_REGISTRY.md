# 存档期 Admin｜71 页正式路由注册表 V2.0

正式路由以 `admin_71.md` 为准。动态参数通过类型安全路由构造器生成。

| Page ID | Next.js 路由 | HTML 源文件 | 状态 |
|---|---|---|---|
| `ADMIN-DASH-001` | `/dashboard` | `admin_dash_001/code.html` | 有 HTML |
| `ADMIN-DASH-002` | `/dashboard/tasks` | `admin_dash_002/code.html` | 有 HTML |
| `ADMIN-DASH-003` | `/dashboard/health` | `admin_dash_003/code.html` | 有 HTML |
| `ADMIN-DASH-004` | `/dashboard/operations` | `admin_dash_004/code.html` | 有 HTML |
| `ADMIN-USER-001` | `/users` | `admin_user_001/code.html` | 有 HTML |
| `ADMIN-USER-002` | `/users/[userId]` | `admin_user_002/code.html` | 有 HTML |
| `ADMIN-USER-003` | `/users/identities` | `admin_user_003/code.html` | 有 HTML |
| `ADMIN-USER-004` | `/users/sessions` | `admin_user_004/code.html` | 有 HTML |
| `ADMIN-USER-005` | `/users/security` | `admin_user_005/code.html` | 有 HTML |
| `ADMIN-USER-006` | `/users/data-requests` | `admin_user_006/code.html` | 有 HTML |
| `ADMIN-USER-007` | `/users/deletion-approvals` | `admin_user_007/code.html` | 有 HTML |
| `ADMIN-USER-008` | `/users/merge-approvals` | `admin_user_008/code.html` | 有 HTML |
| `ADMIN-USER-009` | `/users/disable-approvals` | `admin_user_009/code.html` | 有 HTML |
| `ADMIN-USER-010` | `/users/exports` | `admin_user_010/code.html` | 有 HTML |
| `ADMIN-USER-011` | `/users/audit` | `admin_user_011/code.html` | 有 HTML |
| `ADMIN-BIZ-001` | `/business/schedules` | `admin_biz_001/code.html` | 有 HTML |
| `ADMIN-BIZ-002` | `/business/schedules/[id]` | `admin_biz_002/code.html` | 有 HTML |
| `ADMIN-BIZ-003` | `/business/todos` | `admin_biz_003/code.html` | 有 HTML |
| `ADMIN-BIZ-004` | `/business/clients` | `admin_biz_004/code.html` | 有 HTML |
| `ADMIN-BIZ-005` | `/business/follow-ups` | `admin_biz_005/code.html` | 有 HTML |
| `ADMIN-BIZ-006` | `/business/career-assets` | `admin_biz_006/code.html` | 有 HTML |
| `ADMIN-BIZ-007` | `/business/audit` | `admin_biz_007/code.html` | 有 HTML |
| `ADMIN-FIN-001` | `/finance` | `admin_fin_001/code.html` | 有 HTML |
| `ADMIN-FIN-002` | `/finance/transactions` | `admin_fin_002/code.html` | 有 HTML |
| `ADMIN-FIN-003` | `/finance/payments` | `admin_fin_003/code.html` | 有 HTML |
| `ADMIN-FIN-004` | `/finance/settlements` | `admin_fin_004/code.html` | 有 HTML |
| `ADMIN-FIN-005` | `/finance/reconciliation` | `admin_fin_005/code.html` | 有 HTML |
| `ADMIN-FIN-006` | `/finance/adjustments` | `admin_fin_006/code.html` | 有 HTML |
| `ADMIN-APP-001` | `/apps` | `admin_app_001/code.html` | 有 HTML |
| `ADMIN-APP-002` | `/apps/[appId]` | `admin_app_002/code.html` | 有 HTML |
| `ADMIN-APP-003` | `/apps/versions` | `admin_app_003/code.html` | 有 HTML |
| `ADMIN-APP-004` | `/apps/releases` | `admin_app_004/code.html` | 有 HTML |
| `ADMIN-APP-005` | `/apps/feature-flags` | `admin_app_005/code.html` | 有 HTML |
| `ADMIN-APP-006` | `/apps/maintenance` | `admin_app_006/code.html` | 有 HTML |
| `ADMIN-OPS-001` | `/operations/announcements` | `admin_ops_001/code.html` | 有 HTML |
| `ADMIN-OPS-002` | `/operations/announcements/[id]` | `admin_ops_002/code.html` | 有 HTML |
| `ADMIN-OPS-003` | `/operations/notifications` | `admin_ops_003/code.html` | 有 HTML |
| `ADMIN-OPS-004` | `/operations/wechat-subscribe` | `admin_ops_004/code.html` | 有 HTML |
| `ADMIN-OPS-005` | `/operations/agreements` | `admin_ops_005/code.html` | 有 HTML |
| `ADMIN-OPS-006` | `/operations/tickets` | `admin_ops_006/code.html` | 有 HTML |
| `ADMIN-DATA-001` | `/analytics/growth` | `admin_data_001/code.html` | 有 HTML |
| `ADMIN-DATA-002` | `/analytics/retention` | `admin_data_002/code.html` | 有 HTML |
| `ADMIN-DATA-003` | `/analytics/multi-platform` | `admin_data_003/code.html` | 有 HTML |
| `ADMIN-DATA-004` | `/analytics/schedules` | `admin_data_004/code.html` | 有 HTML |
| `ADMIN-DATA-005` | `/analytics/finance` | `admin_data_005/code.html` | 有 HTML |
| `ADMIN-DATA-006` | `/analytics/features` | `admin_data_006/code.html` | 有 HTML |
| `ADMIN-AG-001` | `/agent-hub` | `admin_ag_001/code.html` | 有 HTML |
| `ADMIN-AG-002` | `/agent-hub/platforms` | `admin_ag_002_ai/code.html` | 有 HTML |
| `ADMIN-AG-003` | `/agent-hub/mcp-servers` | `admin_ag_003_mcp_server/code.html` | 有 HTML |
| `ADMIN-AG-004` | `/agent-hub/tools` | `admin_ag_004_tools/code.html` | 有 HTML |
| `ADMIN-AG-005` | `/agent-hub/skills` | `admin_ag_005_skills/code.html` | 有 HTML |
| `ADMIN-AG-006` | `/agent-hub/cli` | `admin_ag_006_cli/code.html` | 有 HTML |
| `ADMIN-AG-007` | `/agent-hub/oauth` | `admin_ag_007_oauth/code.html` | 有 HTML |
| `ADMIN-AG-008` | `/agent-hub/connections` | `admin_ag_008/code.html` | 有 HTML |
| `ADMIN-AG-009` | `/agent-hub/audit-logs` | `admin_ag_009/code.html` | 有 HTML |
| `ADMIN-AG-010` | `/agent-hub/analytics` | `admin_ag_010/code.html` | 有 HTML |
| `ADMIN-AG-011` | `/agent-hub/settings` | `admin_ag_011/code.html` | 有 HTML |
| `ADMIN-SYS-001` | `/system/admins` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-SYS-002` | `/system/admins/[id]` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-SYS-003` | `/system/roles` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-SYS-004` | `/system/permissions` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-SYS-005` | `/system/audit` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-SYS-006` | `/system/login-security` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-SYS-007` | `/system/monitoring` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-SYS-008` | `/system/backups` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-SYS-009` | `/system/settings` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-AUTH-001` | `/login` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-AUTH-002` | `/login/mfa` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-AUTH-003` | `/reset-password` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-AUTH-004` | `/403` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |
| `ADMIN-AUTH-005` | `/404` | `无；按 Sitemap + Design System 补齐` | 缺 HTML |

## 路由硬性规则
- 所有页面注册稳定 Page ID。
- 页面标题、面包屑、Sidebar 高亮、权限键从 route registry 派生。
- 动态路由参数必须校验。
- 未匹配路由进入 404。
- 旧路径 `/users/deletions` 可重定向到正式路径 `/users/deletion-approvals`。
- 禁止直接把 HTML 文件夹名称当作生产路由。
