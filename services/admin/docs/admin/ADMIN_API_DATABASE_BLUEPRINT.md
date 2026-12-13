# 存档期 Admin｜API 与数据库实施蓝图 V2.0

## 1. API 命名空间
Client API：`/api/v1/client/*`  
Admin API：`/api/v1/admin/*`

所有 Admin API 使用 AdminAuthGuard、PermissionGuard、DTO validation、request_id、审计拦截器和限流。

## 2. API 模块
- Auth：login、MFA verify、refresh、logout、password reset、me、recovery
- Dashboard：summary、pending、health、recent operations
- Users：list、detail、identities、sessions、schedules、tasks、followups、finance summary、data requests、audit
- Identity：list、unlink request、merge request、approve
- Sessions：revoke one、revoke all user sessions
- Security：events、resolve
- Privacy：requests、assign、approve、reject、deletion cooldown、complete、exports、download grants
- Business：schedules、schedule detail、todos、clients、followups、assets、business audit
- Finance：summary、transactions、payments、settlements、reconciliation、adjustments、approve/reject
- Apps：apps、versions、releases、approve、rollback、maintenance
- Feature Flags：list/create/update/approve/rollback
- Operations：announcements、publish/revoke、notifications、wechat subscribe、legal docs、tickets
- Analytics：growth、retention、multi-platform、schedules、finance、features
- Agent Hub：platforms、MCP servers、health check、tools、sandbox test、publish/deprecate、skills、CLI、OAuth clients/scopes、connections/revoke、call logs、analytics、settings
- System：admins、roles、permissions、audit、login security、monitoring、backups/restore request、settings

## 3. API 响应
成功：
```json
{"data":{},"meta":{"requestId":"req_x","generatedAt":"2026-12-12T00:00:00Z"}}
```
分页：
```json
{"data":[],"meta":{"page":1,"pageSize":20,"total":0,"requestId":"req_x"}}
```
错误：
```json
{"error":{"code":"FORBIDDEN","message":"Insufficient permission","requestId":"req_x"}}
```
不返回 SQL、堆栈、密钥和 Token 原文。

## 4. 数据库表建议
### 管理员安全
admin_users、admin_credentials、admin_mfa_credentials、admin_recovery_codes、admin_sessions、admin_ip_allowlist、admin_roles、admin_permissions、admin_role_permissions、admin_user_roles。

### 审批审计
admin_audit_events、admin_approval_requests、admin_approval_decisions、admin_sensitive_access_grants、admin_export_jobs、admin_export_download_grants。

### 多端产品
platform_apps、app_versions、app_releases、app_release_approvals、feature_flags、feature_flag_rules、maintenance_windows、deployment_records。

### 运营
announcements、announcement_targets、notification_jobs、notification_delivery_logs、legal_documents、legal_document_versions、user_legal_consents、support_tickets、support_ticket_messages、support_ticket_assignments。

### 分析
analytics_events、analytics_daily_aggregates、metric_definitions、analytics_cohorts。

### AI Agent Hub
ai_platforms、ai_platform_capabilities、mcp_servers、mcp_server_health_checks、agent_tools、agent_tool_versions、agent_tool_scopes、agent_skills、agent_skill_versions、agent_skill_tool_bindings、cli_clients、cli_device_authorizations、oauth_clients、oauth_redirect_uris、oauth_scopes、user_agent_connections、agent_tokens（仅 hash/secret reference）、agent_call_logs、agent_config_versions、agent_rate_limit_events。

### 复用用户业务表
users、user_channel_accounts、user_identity_credentials、schedules、tasks、clients、business_followups、transactions、payment_records、settlements、reconciliation_statements、attachments、portfolio_assets。禁止在 Admin 建立重复用户业务数据。

## 5. 财务计算
- PostgreSQL NUMERIC / Decimal。
- API 金额十进制字符串。
- 报价、应收、实收、调整、支出分开。
- 实际到账只来自已确认收款记录。
- 待收款不等于收入。
- 净现金流 = 实际现金收入 - 实际支出，按币种分开。
- 未批准调整不影响结清。
- 对账快照不可变。
- 未配置可信汇率时禁止跨币种相加。

## 6. 审计字段
actor_admin_id、actor_role、action、module、resource_type/resource_id、before_diff/after_diff（脱敏）、reason、request_id、approval_id、ip/device、created_at。
高风险操作在审计写入失败时必须失败关闭。
