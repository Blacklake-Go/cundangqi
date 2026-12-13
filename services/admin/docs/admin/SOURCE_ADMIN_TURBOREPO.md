# 存档期 Admin｜Turborepo 依赖规则与路由权限映射表

## 1. Turborepo 依赖规则与防混入约束

### 1.1 Workspace 包依赖拓扑（DAG）

```text
apps/admin         ──▶ packages/domain, contracts, api-client(admin), admin-permissions, design-tokens, money
apps/api           ──▶ packages/domain, contracts, admin-permissions, money
apps/web           ──▶ packages/domain, contracts, api-client(client), design-tokens, money
apps/mobile        ──▶ packages/domain, contracts, api-client(client), design-tokens, money
apps/miniprogram   ──▶ packages/domain, contracts, api-client(client), design-tokens, money
```

**严禁依赖规则（硬性阻断）：**
- `apps/miniprogram`、`apps/web`、`apps/mobile` **禁止**依赖 `apps/admin` 或 `packages/admin-permissions`。
- `packages/api-client` 采用双入口导出（`@cundangqi/api-client/client` 与 `@cundangqi/api-client/admin`）；用户端应用禁止导入 `/admin` 子路径。
- `packages/*` 内部禁止反向依赖任何 `apps/*`。

### 1.2 `turbo.json` 任务编排与边界配置

```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": [".next/**", "dist/**"]
    },
    "lint": {
      "dependsOn": ["^lint"]
    },
    "check:boundaries": {
      "cache": false
    }
  }
}
```

### 1.3 ESLint 边界规则（`apps/miniprogram` / `web` / `mobile` 共享）

```json
{
  "rules": {
    "no-restricted-imports": [
      "error",
      {
        "patterns": [
          {
            "group": ["@cundangqi/admin-permissions", "@cundangqi/admin-permissions/*", "**/apps/admin/**"],
            "message": "严禁在用户端或小程序项目中引入管理后台模块或权限包。"
          },
          {
            "group": ["@cundangqi/api-client/admin", "@cundangqi/api-client/admin/*"],
            "message": "用户端仅允许使用 @cundangqi/api-client/client。"
          }
        ]
      }
    ]
  }
}
```

---

## 2. `apps/admin` 路由与 RBAC 权限映射表（全量 71 页）

角色缩写说明：
- **SA** 超级管理员 · **PA** 产品管理员 · **OP** 运营专员 · **CS** 客服支持
- **FA** 财务审计员 · **DO** 研发运维 · **PR** 隐私合规审计员 · **RO** 只读审计员

| 页面 ID | Next.js App Router 路径 | 所属模块 | 所需权限键（模块:动作） | 允许访问角色 | 敏感字段 / 审批要求 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ADMIN-DASH-001` | `/dashboard` | 工作台 | `dashboard:view` | 全部 8 角色（按角色聚合指标） | 财务指标仅 SA / FA / RO 可见 |
| `ADMIN-DASH-002` | `/dashboard/tasks` | 工作台 | `dashboard:view` | SA, PA, OP, CS, FA, PR | 审批操作按对应业务模块鉴权 |
| `ADMIN-DASH-003` | `/dashboard/health` | 工作台 | `monitoring:view` | SA, DO, PA, RO | 仅系统健康指标，无业务明细 |
| `ADMIN-DASH-004` | `/dashboard/operations` | 工作台 | `audit:view` | SA, PR, RO | 敏感字段默认脱敏 |
| `ADMIN-USER-001` | `/users` | 用户与账户 | `users:view` | SA, CS, PR, OP, RO | 手机号/OpenID 默认脱敏 |
| `ADMIN-USER-002` | `/users/[userId]` | 用户与账户 | `users:view` / `users:edit` | SA, CS, PR, RO | 解密原文需 `users:decrypt_sensitive` + 工单号 |
| `ADMIN-USER-003` | `/users/identities` | 用户与账户 | `users:view` / `users:edit` | SA, CS, PR | 跨端合并/解绑需二次确认 + 理由 |
| `ADMIN-USER-004` | `/users/sessions` | 用户与账户 | `sessions:view` / `sessions:disable` | SA, CS, DO | 强制下线全端设备写入审计 |
| `ADMIN-USER-005` | `/users/security` | 用户与账户 | `security:view` / `security:disable` | SA, PR, CS | 封禁/解封需填写理由并留痕 |
| `ADMIN-USER-006` | `/users/data-requests` | 用户与账户 | `privacy:view` / `privacy:approve` | SA, PR | 导出审批与注销执行仅 SA / PR |
| `ADMIN-USER-007` | `/users/deletion-approvals` | 用户与账户 | `privacy:view` / `privacy:approve` | SA, PR | 两步确认进入 15 天冷静期，禁物理删库 |
| `ADMIN-USER-008` | `/users/merge-approvals` | 用户与账户 | `users:edit` / `privacy:approve` | SA, PR, CS | 禁止自动合并两账户财务流水 |
| `ADMIN-USER-009` | `/users/disable-approvals` | 用户与账户 | `security:disable` / `privacy:approve` | SA, PR, CS | 强制双人复核（不可审批本人提交） |
| `ADMIN-USER-010` | `/users/exports` | 用户与账户 | `privacy:view` / `users:export` | SA, PR | 15 分钟短时授权下载令牌，不暴露原始 URL |
| `ADMIN-USER-011` | `/users/audit` | 用户与账户 | `audit:view` / `privacy:view` | SA, PR, RO | WORM 只读审计 + Before/After 脱敏 Diff |
| `ADMIN-BIZ-001` | `/business/schedules` | 业务管理 | `schedules:view` | SA, CS, FA, RO | 禁止直接代用户修改正常业务数据 |
| `ADMIN-BIZ-002` | `/business/schedules/[id]` | 业务管理 | `schedules:view` | SA, CS, FA, RO | 只读核查 + 异常标记 |
| `ADMIN-BIZ-003` | `/business/todos` | 业务管理 | `todos:view` | SA, CS, RO | 脱敏展示 |
| `ADMIN-BIZ-004` | `/business/clients` | 业务管理 | `clients:view` | SA, CS, FA, RO | 客户联系方式默认脱敏 |
| `ADMIN-BIZ-005` | `/business/follow-ups` | 业务管理 | `followups:view` | SA, CS, RO | 仅查看跟进轨迹 |
| `ADMIN-BIZ-006` | `/business/career-assets` | 业务管理 | `assets:view` / `assets:decrypt_sensitive` | SA, PR, CS | 私密附件调阅需填写案号并触发审批 |
| `ADMIN-BIZ-007` | `/business/audit` | 业务管理 | `biz_audit:view` | SA, PR, FA, RO | WORM 不可篡改日志 |
| `ADMIN-FIN-001` | `/finance` | 财务对账 | `finance:view` | SA, FA, RO | 严格区分报价/待收/实收口径 |
| `ADMIN-FIN-002` | `/finance/transactions` | 财务对账 | `finance:view` / `finance:export` | SA, FA, RO(禁导出) | 导出需 `finance:export` |
| `ADMIN-FIN-003` | `/finance/payments` | 财务对账 | `finance:view` | SA, FA, RO | 收款账户号脱敏 |
| `ADMIN-FIN-004` | `/finance/settlements` | 财务对账 | `finance:view` / `finance:edit` | SA, FA | 结算状态变更留痕 |
| `ADMIN-FIN-005` | `/finance/reconciliation` | 财务对账 | `finance:view` / `finance:approve` | SA, FA | 月度对账锁账需审批 |
| `ADMIN-FIN-006` | `/finance/adjustments` | 财务对账 | `finance:approve` | SA, FA | 差额调整超 ¥500 强制双人复核 |
| `ADMIN-APP-001` | `/apps` | 多端产品 | `apps:view` | SA, PA, DO, RO | 只读各端线上基线 |
| `ADMIN-APP-002` | `/apps/[appId]` | 多端产品 | `apps:view` / `apps:edit` | SA, PA, DO | 最低兼容版本修改留痕 |
| `ADMIN-APP-003` | `/apps/versions` | 多端产品 | `versions:create` / `versions:approve` | SA, PA, DO | 强制更新版本需 PA/SA 审批 |
| `ADMIN-APP-004` | `/apps/releases` | 多端产品 | `releases:view` | SA, PA, DO, RO | 含回滚记录 |
| `ADMIN-APP-005` | `/apps/feature-flags` | 多端产品 | `flags:edit` | SA, PA, DO | 灰度比例变更实时生效并审计 |
| `ADMIN-APP-006` | `/apps/maintenance` | 多端产品 | `maintenance:edit` | SA, DO | 生产环境切换需二次确认 + 理由 |
| `ADMIN-OPS-001` | `/operations/announcements` | 产品运营 | `ops:view` / `ops:create` | SA, OP, PA, RO | — |
| `ADMIN-OPS-002` | `/operations/announcements/[id]` | 产品运营 | `ops:edit` / `ops:approve` | SA, OP, PA | 全端公告发布留痕 |
| `ADMIN-OPS-003` | `/operations/notifications` | 产品运营 | `ops:create` | SA, OP, CS | 站内信触达率统计 |
| `ADMIN-OPS-004` | `/operations/wechat-subscribe` | 产品运营 | `ops:edit` | SA, OP, DO | 微信模板 ID 与配额管理 |
| `ADMIN-OPS-005` | `/operations/agreements` | 产品运营 | `agreements:edit` / `agreements:approve` | SA, OP, PR | 隐私政策发布需 PR 复核 |
| `ADMIN-OPS-006` | `/operations/tickets` | 产品运营 | `tickets:view` / `tickets:edit` | SA, CS, OP | 关联脱敏用户档案 |
| `ADMIN-DATA-001` | `/analytics/growth` | 数据分析 | `analytics:view` | SA, PA, OP, FA, RO | 统一 ID 去重口径 |
| `ADMIN-DATA-002` | `/analytics/retention` | 数据分析 | `analytics:view` | SA, PA, OP, RO | Cohort 队列聚合数据 |
| `ADMIN-DATA-003` | `/analytics/multi-platform` | 数据分析 | `analytics:view` | SA, PA, DO, RO | 跨端去重与重合矩阵 |
| `ADMIN-DATA-004` | `/analytics/schedules` | 数据分析 | `analytics:view` | SA, PA, OP, RO | 仅聚合指标 |
| `ADMIN-DATA-005` | `/analytics/finance` | 数据分析 | `analytics_finance:view` | SA, FA, PA, RO | 统一 CNY 币种口径 |
| `ADMIN-DATA-006` | `/analytics/features` | 数据分析 | `analytics:view` | SA, PA, DO, RO | — |
| `ADMIN-SYS-001` | `/system/admins` | 系统管理 | `admins:view` | SA, PR, RO | — |
| `ADMIN-SYS-002` | `/system/admins/[id]` | 系统管理 | `admins:create` / `admins:edit` | SA | 角色/IP 白名单变更写审计 |
| `ADMIN-SYS-003` | `/system/roles` | 系统管理 | `roles:view` | SA, PR, RO | 8 个内置标准角色 |
| `ADMIN-SYS-004` | `/system/permissions` | 系统管理 | `roles:edit` | SA | 模块 × 7 动作矩阵 |
| `ADMIN-SYS-005` | `/system/audit` | 系统管理 | `audit:view` / `audit:export` | SA, PR, RO(禁导出) | WORM 日志 + Diff 快照 |
| `ADMIN-SYS-006` | `/system/login-security` | 系统管理 | `sys_security:edit` | SA, DO, PR | 强制 MFA 与会话超时配置 |
| `ADMIN-SYS-007` | `/system/monitoring` | 系统管理 | `monitoring:view` | SA, DO, RO | 网关/微服务/队列指标 |
| `ADMIN-SYS-008` | `/system/backups` | 系统管理 | `backups:view` / `backups:approve` | SA, DO | 生产恢复需双人审批 |
| `ADMIN-SYS-009` | `/system/settings` | 系统管理 | `settings:edit` | SA | 全局币种、对账日与脱敏开关 |
| `ADMIN-AG-001` | `/agent-hub` | AI Agent Hub | `agent_hub:view` | SA, PA, DO, RO | 生态总览与只读指标聚合 |
| `ADMIN-AG-002` | `/agent-hub/platforms` | AI Agent Hub | `agent_hub:edit` | SA, PA, DO | 平台兼容状态与默认绑定变更留痕 |
| `ADMIN-AG-003` | `/agent-hub/mcp-servers` | AI Agent Hub | `agent_hub:edit` | SA, DO | 生产 MCP Server 启停需 MFA 二次确认 |
| `ADMIN-AG-004` | `/agent-hub/tools` | AI Agent Hub | `agent_hub:edit` | SA, PA, DO | Tool JSON Schema 与确认策略控制 |
| `ADMIN-AG-005` | `/agent-hub/skills` | AI Agent Hub | `agent_hub:edit` | SA, PA, DO | Skill 编排与发布状态管理 |
| `ADMIN-AG-006` | `/agent-hub/cli` | AI Agent Hub | `agent_hub:edit` | SA, DO | CLI 版本与设备授权策略管理 |
| `ADMIN-AG-007` | `/agent-hub/oauth` | AI Agent Hub | `agent_hub:edit` | SA, DO, PR | OAuth Client 变更与撤权需 MFA 二次确认 |
| `ADMIN-AG-008` | `/agent-hub/connections` | AI Agent Hub | `agent_hub:view` / `agent_hub:disable` | SA, CS, PR, DO | 强制关联 Root User ID，支持一键吊销 |
| `ADMIN-AG-009` | `/agent-hub/audit-logs` | AI Agent Hub | `agent_audit:view` | SA, PR, DO, RO | WORM 不可篡改调用审计 + 参数抽屉 |
| `ADMIN-AG-010` | `/agent-hub/analytics` | AI Agent Hub | `agent_hub:view` | SA, PA, DO, RO | 仅聚合调用量与成功率指标 |
| `ADMIN-AG-011` | `/agent-hub/settings` | AI Agent Hub | `agent_hub:edit` | SA, DO | 全局接入开关与限流阈值需 MFA 二次确认 |
| `ADMIN-AUTH-001` | `/login` | Web 系统页 | `public`（免鉴权） | 未登录管理员 | 强制跳转 MFA，连续失败触发 IP 限流与审计 |
| `ADMIN-AUTH-002` | `/login/mfa` | Web 系统页 | `auth:mfa_pending` | 待完成二步验证会话 | 校验 6 位 TOTP 后签发正式后台会话 |
| `ADMIN-AUTH-003` | `/reset-password` | Web 系统页 | `public`（邮箱校验） | 未登录管理员 | 重置后强制吊销全部历史会话并写审计 |
| `ADMIN-AUTH-004` | `/403` | Web 系统页 | `authenticated` | 已登录但缺权限角色 | 展示缺失 Permission Key 并记录越权访问 |
| `ADMIN-AUTH-005` | `/404` | Web 系统页 | `public` / `authenticated` | 全部访客与管理员 | 路由兜底页，引导返回 `/dashboard` 或 `/login` |

