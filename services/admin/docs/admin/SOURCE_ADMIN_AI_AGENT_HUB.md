# 存档期 Admin｜AI Agent Hub（智能体接入中心）V1.0 信息架构与交互规范

## 1. 模块定位与架构边界

- **模块名称**：`AI Agent Hub`（中文：**智能体接入中心**）
- **版本**：`V1.0`
- **产品归属**：存档期 Admin（企业级 SaaS 管理后台）
- **核心目标**：为存档期未来开放 MCP Server、Tools、Skills、CLI、OAuth 2.1 / PKCE 授权与多平台 AI 智能体接入生态提供统一治理、联调、审计与风控能力。
- **硬性架构边界**：
  1. 侧边栏设置独立的 **AI Agent Hub** 一级分组，严禁混入「用户与账户」模块。
  2. 严禁将未完成官方兼容认证的平台（如 `GPT / ChatGPT`、`OpenAI Dots`、`Muse`）标记为「已接入」，必须如实显示 `开发中` / `待验证` / `不兼容` / `已停用`。
  3. 严禁混用 **Tools（原子工具）** 与 **Skills（可复用工作流/提示词技能）**，严禁混用 **OAuth 客户端/Scope** 与 **MCP Server**，严禁混用 **CLI 开发者接入** 与 **普通端内用户登录**。
  4. 严禁在前端或接口响应中明文展示任何密钥或长效 Token，统一使用 `SecretReferenceField`（如 `sec_ref://vault/prod/agent/...`）。
  5. 用户授权连接（`AG-008`）必须严格关联统一根用户体系 `Root User ID`（如 `R8K2M9Q7`）及内部 `user_id`，严禁绕过 Domain 权限或用户授权直接读取业务数据。
  6. 所有高风险操作（停用 MCP Server、修改 OAuth Scope、下线 Tool、变更 PROD 环境配置）必须触发二次确认弹窗（`ConfirmDialog`），包含变更原因、目标环境、影响范围与审批人。

---

## 2. Sitemap 与页面清单（11 个主页面 + 抽屉/弹窗）

| Page ID | 页面名称 | 路由 / 文件路径 | 核心职责 | 主要交互 |
| :--- | :--- | :--- | :--- | :--- |
| `ADMIN-AG-001` | 智能体接入总览 | `screens/admin-agent-001/AgentHubOverview.html` | 全局接入态势、生态健康度、平台适配矩阵、高风险告警与快捷入口 | 状态视图切换、趋势周期切换、快捷跳转各治理子页、告警一键处置 |
| `ADMIN-AG-002` | AI 平台管理 | `screens/admin-agent-002/AIPlatformManagement.html` | 豆包、WorkBuddy、GPT/ChatGPT、OpenAI Dots、Muse 等目标 AI 平台适配状态与协议能力管理 | 搜索/状态筛选、固定首列勾选+序号、批量导出/状态切换、平台详情抽屉、新增/编辑接入平台、兼容核验 |
| `ADMIN-AG-003` | MCP Server 管理 | `screens/admin-agent-003/MCPServerManagement.html` | MCP Server 实例、Transport（Streamable HTTP / SSE / Stdio）、Endpoint、版本与健康探活 | 节点启停（高风险 ConfirmDialog 展示受影响 Tools/Skills/连接数）、健康检查、注册新 Server、详情抽屉 |
| `ADMIN-AG-004` | Tools 工具管理 | `screens/admin-agent-004/ToolsManagement.html` | 原子能力工具注册、JSON Schema、Domain 映射、读写分级与沙箱联调 | 新增/编辑 Tool、沙箱测试面板（强制隔离 PROD）、下线高风险确认、批量导出/上下线 |
| `ADMIN-AG-005` | Skills 技能管理 | `screens/admin-agent-005/SkillsManagement.html` | 多步骤技能编排、关联 Tools 集合、触发语料、版本发布与回滚 | 新建 Skill、编排步骤与依赖 Tool、发布/回滚版本、适配平台预览 |
| `ADMIN-AG-006` | CLI 接入管理 | `screens/admin-agent-006/CLIAccessManagement.html` | 开发者 CLI 客户端（`cdq-cli`）版本策略、Device Flow 授权、命令白名单与限流 | 强制最低版本策略、吊销会话、生成开发者接入配置模板、批量导出 |
| `ADMIN-AG-007` | OAuth 与授权管理 | `screens/admin-agent-007/OAuthScopeManagement.html` | OAuth 2.1 客户端、PKCE 策略、Redirect URI 白名单与细粒度 Scope 目录 | 注册客户端、轮换密钥引用（SecretReferenceField）、修改 Scope（ConfirmDialog 展示需重新授权的用户数） |
| `ADMIN-AG-008` | 用户连接管理 | `screens/admin-agent-008/UserConnections.html` | 用户授权外部 AI 平台的连接实例，强绑定 `Root User ID` -> `user_id` | 按 Root ID / 平台 / Scope 检索、查看连接详情、强制断开授权、跳转 `ADMIN-USER-002` 用户详情 |
| `ADMIN-AG-009` | 调用日志与审计 | `screens/admin-agent-009/AgentCallAuditLogs.html` | 全链路 Tool / MCP / CLI 调用追踪、Trace ID、耗时、错误码与脱敏入参/出参 | 多维筛选、调用链详情抽屉、批量导出审计报告 |
| `ADMIN-AG-010` | 使用量分析 | `screens/admin-agent-010/AgentUsageAnalytics.html` | 平台分布、高频 Tool/Skill、成功率/P95 延迟、Token 与限流命中分析 | 时间维度切换、平台对比图表、配额超限明细导出 |
| `ADMIN-AG-011` | 接入配置中心 | `screens/admin-agent-011/AgentConfigCenter.html` | 全局开关、环境隔离（Sandbox / Staging / PROD）、限流熔断与密钥引用管理 | 修改全局策略、PROD 变更二次确认弹窗（含审批人、原因、影响面） |

---

## 3. RBAC 权限矩阵

| 角色 | AG-001 总览 | AG-002 平台 | AG-003 MCP | AG-004 Tools | AG-005 Skills | AG-006 CLI | AG-007 OAuth | AG-008 用户连接 | AG-009 审计 | AG-010 分析 | AG-011 配置 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Super Admin** | 读写 | 读写 | 读写/启停 | 读写/下线 | 读写/发布 | 读写 | 读写/轮换 | 读写/断连 | 读写/导出 | 只读/导出 | 读写（PROD需审批） |
| **DevOps / SRE** | 只读 | 读写 | 读写/启停 | 读写/沙箱 | 只读 | 读写 | 只读 | 只读 | 只读/导出 | 只读 | 读写 |
| **Product / AI Ops** | 只读 | 读写 | 只读 | 读写 | 读写/发布 | 只读 | 只读 | 只读 | 只读 | 只读/导出 | 只读 |
| **Support（脱敏）** | 只读 | 只读 | 只读 | 只读 | 只读 | 只读 | 无权限 | 读写/断连（脱敏） | 只读（脱敏） | 只读 | 无权限 |

---

## 4. 关键业务流程（Flows A–G）

- **Flow A｜新平台兼容评估与上线**：`AG-002` 新增平台（初始为 `待验证`）-> 绑定 `AG-003` MCP Server 与 `AG-007` OAuth Client -> 在 `AG-004` 沙箱完成工具联调 -> 验证通过后经 `ConfirmDialog` 审批切换为 `已接入` 或保持 `开发中`。
- **Flow B｜Tool 注册与沙箱验证**：`AG-004` 注册新 Tool（定义 JSON Schema 与 Domain 权限）-> 选择 `Sandbox` 环境执行模拟调用 -> 确认无越权与延迟达标 -> 发布并绑定至 `AG-005` Skill。
- **Flow C｜Skill 编排与版本发布**：`AG-005` 创建 Skill -> 选择多个已上线 `AG-004` Tools 组成调用链 -> 配置适用平台与 `AG-007` 所需 Scope -> 发布为正式版本。
- **Flow D｜MCP Server 高风险停用**：`AG-003` 发起停用 -> 系统自动计算受影响的 Tools 数量、Skills 数量与 `AG-008` 活跃用户连接数 -> 弹出 `ConfirmDialog` 要求填写原因与审批人 -> 确认后平滑摘流并记录审计日志（`AG-009`）。
- **Flow E｜OAuth Scope 变更与重授权**：`AG-007` 修改 Scope 权限范围 -> 系统提示「将导致 N 个活跃连接需重新授权」-> `ConfirmDialog` 确认 -> 对应 `AG-008` 连接标记为 `待重新授权`。
- **Flow F｜用户异常连接处置**：`AG-009` 发现异常高频调用 -> 定位 `Root User ID` 并跳转 `AG-008` -> 一键强制断开连接 -> 同步至 `ADMIN-USER-002` 用户详情操作审计。
- **Flow G｜PROD 全局熔断配置**：`AG-011` 调整全局 QPS 阈值或开启紧急只读模式 -> 选择目标环境 `PROD` -> 填写变更工单与审批人 -> 立即生效并同步至 `AG-001` 总览告警栏。

---

## 5. Next.js 路由映射表（apps/admin）

| Page ID | 路由路径 | 对应模块权限常量 |
| :--- | :--- | :--- |
| `ADMIN-AG-001` | `/agent-hub` | `agent:overview:read` |
| `ADMIN-AG-002` | `/agent-hub/platforms` | `agent:platform:write` |
| `ADMIN-AG-003` | `/agent-hub/mcp-servers` | `agent:mcp:manage` |
| `ADMIN-AG-004` | `/agent-hub/tools` | `agent:tool:manage` |
| `ADMIN-AG-005` | `/agent-hub/skills` | `agent:skill:manage` |
| `ADMIN-AG-006` | `/agent-hub/cli` | `agent:cli:manage` |
| `ADMIN-AG-007` | `/agent-hub/oauth` | `agent:oauth:manage` |
| `ADMIN-AG-008` | `/agent-hub/connections` | `agent:connection:manage` |
| `ADMIN-AG-009` | `/agent-hub/audit-logs` | `agent:audit:read` |
| `ADMIN-AG-010` | `/agent-hub/analytics` | `agent:analytics:read` |
| `ADMIN-AG-011` | `/agent-hub/settings` | `agent:config:write` |

---

## 6. 未覆盖项目（Out of Scope / 后续阶段实现）

1. **真实 MCP Server 运行时协议实现**：本轮仅提供管理控制台 UI 与可点击交互原型，不包含实际 Streamable HTTP / SSE / Stdio 协议服务端代码。
2. **外部平台真实 OAuth 回调与 Token 签发**：不包含与豆包、WorkBuddy、GPT/ChatGPT、OpenAI Dots、Muse 的真实线上授权联调与密钥签发。
3. **生产级流式网关与真实 LLM 沙箱执行**：`AG-004` 沙箱测试面板当前展示结构化模拟响应，不直连生产数据库或外部大模型 API。
4. **自动化回归测试与计费结算对接**：AI 调用计费配额与财务结算模块的自动化联动将在下一阶段接入。

