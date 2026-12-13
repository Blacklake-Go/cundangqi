# Web 用户端 API 接入契约（依据 V3 资料重建）

> 本文是对现有 V3 Domain/API 规范的 Web 用户端接入映射，不代表这些接口已部署或已联调。

## 基础约束
- Base URL 由环境配置提供，不硬编码生产域名。
- 只调用 `/api/v1/client/*` 用户端 API；严禁引用 Admin API。
- 认证使用服务端签发的用户 session/token；不得把管理员凭证复用到用户端。
- 金额以十进制字符串传输；前端展示时格式化，不用 JS 浮点结果作为财务权威值。
- 时间传 ISO-8601；展示按用户 timezone。
- 所有写请求携带 `Idempotency-Key`（服务端支持后）；错误响应保留 `request_id`。
- 用户数据范围由服务端 `user_id` 会话确定，前端不得传入任意 user_id 作为授权依据。

## 页面到 API 映射

| Web 页面/动作 | API |
|---|---|
| 登录态/当前用户 | `GET /api/v1/client/auth/me` |
| 个人资料读取/更新 | `GET/PATCH /api/v1/client/profile` |
| 工作概览聚合 | `GET /api/v1/client/accounting/summary` + `GET /api/v1/client/calendar/month` + todos/schedules 列表 |
| 档期列表/新增/详情/更新/取消 | `GET/POST /api/v1/client/schedules`、`GET/PATCH/DELETE /api/v1/client/schedules/:id`、`POST /api/v1/client/schedules/:id/cancel` |
| 冲突预检 | `POST /api/v1/client/schedules/check-conflicts` |
| 档期历史 | `GET /api/v1/client/schedules/:id/history` |
| 日历月/周/日 | `GET /api/v1/client/calendar/month`、`week`、`day` |
| 待办列表/新增/更新/删除/完成 | `GET/POST /api/v1/client/todos`、`GET/PATCH/DELETE /api/v1/client/todos/:id`、`POST /api/v1/client/todos/:id/complete` |
| 客户列表/新增/更新 | `GET/POST /api/v1/client/clients`、`GET/PATCH /api/v1/client/clients/:id` |
| 商务跟进列表/新增/更新 | `GET/POST /api/v1/client/followups`、`GET/PATCH /api/v1/client/followups/:id` |
| 跟进日志/转正式档期 | `POST /api/v1/client/followups/:id/logs`、`POST /api/v1/client/followups/:id/convert-to-schedule` |
| 财务摘要/流水 | `GET /api/v1/client/accounting/summary`、`GET /api/v1/client/accounting/transactions` |
| 收入/支出 | `POST /api/v1/client/accounting/income`、`POST /api/v1/client/accounting/expense` |
| 档期收款 | `GET/POST /api/v1/client/schedules/:id/payments` |
| 月报/分类统计/导出/对账 | `GET /api/v1/client/accounting/monthly-report`、`GET /api/v1/client/accounting/category-stats`、`POST /api/v1/client/accounting/exports`、`GET/POST /api/v1/client/accounting/reconciliation` |
| 提醒/隐私/上传 | `/api/v1/client/reminders/*`、`/api/v1/client/privacy/requests`、`/api/v1/client/uploads/*` |

## 正式联调前的接口确认项
1. 登录方式、Web OAuth/OTP 流程、Cookie SameSite/CSRF 策略及刷新机制。
2. 列表分页、排序、筛选参数与响应 Envelope。
3. Schedule/Follow-up/Todo 状态枚举，需与源 HTML 及 Domain 决策一致。
4. 时间冲突响应结构、是否包含休假/可约限制、并发事务策略。
5. 档期报价与 payment records 的字段边界、币种和舍入规则。
6. 文件上传 presign/complete、隐私授权和访问控制。
7. 通知授权及浏览器通知的明确权限流程。

## 不允许的替代
- 不允许以 localStorage 作为正式数据库。
- 不允许前端自行判定最终档期冲突。
- 不允许把档期报价直接记为到账。
- 不允许把 Admin API/RBAC 权限模型复制进 Web 用户端。
- 不允许用虚构响应、静态 JSON 假装真实 API 联调完成。
