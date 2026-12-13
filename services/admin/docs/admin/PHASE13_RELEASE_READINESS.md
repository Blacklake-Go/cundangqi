# Phase 13 发布准备与现场核对

本轮产物包括 [环境变量样例](../../infra/release/admin.env.example)、[Nginx 配置样例](../../infra/release/admin.nginx.example.conf)、[运行角色授权清单](../../infra/postgres/runtime-grants.sql) 和 [只读发布预检](../../scripts/release-preflight.mjs)。样例使用保留示例域，生产主机、证书、密钥与数据库由环境所有者提供。

## 环境与启动

1. 分配独立于开发和预发布的生产数据库与运行身份。在联调环境确认权威业务源后，Admin 才接入该环境的唯一业务数据源。带现有业务表的数据库先核对迁移谱系，沿用 Phase 10 的基线拦截和复核流程。
2. 数据库管理员分别创建迁移所有者、备份身份和无角色成员关系的 cdq_admin_runtime。后者只作为 API 运行连接。先核对恢复备份及迁移摘要，再在专用环境应用授权清单。该清单用显式表和列授权，无用户名密码文件、全表写授权或通过所有者运行的依赖。现有 ACL 如有额外授权，应在候选库用预检定位后，由数据库管理员审定。
3. 通过部署密钥管理注入 DATABASE_URL、ADMIN_MFA_KEY 等值。MFA 密钥应稳定且按环境隔离。Next 构建及启动仅需 ADMIN_API_URL 与 NEXT_PUBLIC_ADMIN_ENV，API 密钥和数据库连接应留在 API 进程环境。ADMIN_ORIGIN 填精确 HTTPS 源，末尾不带斜杠。Next 在 127.0.0.1:3000，API 默认在 127.0.0.1:4100。若调整 API 端口，PORT 与 ADMIN_API_URL 必须一致。
4. 候选版本通过本机或批准的预发布环境执行 `node --env-file=/path/to/admin.env scripts/release-preflight.mjs --config-only`。具备只读核验授权后去掉 `--config-only`，核对运行角色、历史表修改权限、迁移摘要和两名可用复核管理员是否已经登记 MFA。预检不创建角色、管理员或迁移。管理员首次登记仍需受控运维审批，密码和认证器经独立通道交付。
5. 绑定经确认的域、TLS 证书以及 Nginx 的 upstream。启用前在目标环境通过 `nginx -t`，确认 HTTPS、Cookie、MFA 与来源检查。API 并未把传入的转发地址当作可信客户端 IP；源 IP 策略在可信入口执行，待认证后的代理链验收明确责任后，再核对应用 IP 策略。公网不能直连 Web 与 API 的回环端口。

## 日志与监控

- Nginx 样例记录方法、规范化路径、状态、耗时、上游状态和请求编号，保留日志轮换及权限控制。不采集查询字符串、Cookie、Authorization 或请求体。Admin API 日志按响应请求编号关联，业务变化按审计 ID 复核。参考 [Nginx 日志模块](https://nginx.org/en/docs/http/ngx_http_log_module.html)。
- 发布观察覆盖 HTTPS 证书与重定向、登录页面 200、匿名会话查询 401、真实登录和 MFA、典型角色越权 403、核心业务 5xx 和延迟。前两个探针用外部 HTTPS 路径，业务探针使用批准的最小权限监控管理员。现场再确认告警接收人、阈值和恢复目标。
- 工作人员身份、审批、加密标识及资金记录使用受控访问。数据库表锁在现有业务事务中实现，涉及档期、发款方、OAuth 客户端或通知授权的引用表需保留少量列级 UPDATE 以支持行锁。资金流水、审计事件、已审批快照等表不授予历史改写权限；也不向该角色开放身份密文及查找哈希。参考 [PostgreSQL SELECT 权限与行锁](https://www.postgresql.org/docs/16/sql-select.html)。

## 备份、恢复与回退

1. 发布前将版本、锁文件、迁移名和摘要、授权清单、对象存储快照和备份恢复记录归档，在不同位置保管密钥及备份。逻辑备份使用授权的备份账号执行，校验摘要和可恢复性。在与生产隔离的恢复实例执行数据、主外键、身份和财务口径核验，并记录恢复时点和耗时。逻辑备份是数据库级一致快照；需要指定时点恢复时，另演练物理备份与 WAL 归档。参考 [逻辑备份](https://www.postgresql.org/docs/16/backup-dump.html) 和 [PITR](https://www.postgresql.org/docs/16/continuous-archiving.html)。
2. 预发布与正式切换使用固定候选版本和可回读的旧制品。切换前验证备份、迁移及运行角色，再走浏览器登录、权限与数据验收。若验收失败，先停新增写入，回切已验证的 Web/API 制品。若已改动的数据结构不能由旧版消费，只能在恢复实例验证新旧数据处理和增量，再按批准结论恢复。现有数据库不运行清空表的研发布署回退脚本。
3. 审计和财务历史在发布期间保留。发布测试使用本地隔离库。实际目标服务器、DNS、证书挂载、线上备份、现场 PITR 与恢复耗时、预发布切流和生产管理员操作仍待验。

## 受限角色演练

使用 `CDQ_TEST_RUNTIME_ROLE=1 pnpm test` 时，临时 PostgreSQL 的 Admin HTTP 服务使用上述运行角色，测试夹具由隔离库所有者写入。运行角色无业务表所有权，不能执行 DDL、改写审计和流水。权限清单中包含当前业务所需的 SQL 权限，仍需应用 RBAC、审计和双人审批。通过隔离浏览器使用相同的受限角色时，使用 `CDQ_ISOLATED_E2E=1 CDQ_TEST_RUNTIME_ROLE=1 pnpm verify`。

## 当前实测证据

- PostgreSQL 16.16 临时环境通过 00–08 升级、重复升级、已有业务基线保护、隔离回退与再次应用、运行角色授权和只读审核。[PG16 记录](../evidence/phase13-role-pg16.txt)
- 追加迁移 09 后，PostgreSQL 16.16 临时环境复验 10 份迁移。旧维护记录在增量升级后保留原状态，两个新字段为空，数据库拒绝改写已审批的维护历史。隔离回退往返和只读预检通过。[迁移与回退记录](../evidence/phase9-maintenance-pg16.txt)
- 发布预检覆盖错误源、错误 API 绑定、数据库角色过权、身份查找字段暴露与摘要漂移。临时证书信任、HTTPS 代理、密码和 MFA 登录、来源拦截、安全 Cookie 及退出通过。该操作使用临时 Node HTTPS 代理验证链路，实际 Nginx 配置和现场证书待目标环境复核。[专项测试](../evidence/phase13-release-gates.txt)
- 生产构建 9 项与受限角色 Playwright 8 个场景通过。[构建与浏览器](../evidence/phase13-runtime-browser.txt)
- 最终在受限数据库角色下运行全量 Vitest，54 项全部通过。覆盖配置负例、迁移和权限漂移、真实 HTTPS 代理会话、现有系统备份恢复以及业务回归。[全量自动化记录](../evidence/phase13-release-full.txt)
- PostgreSQL 16.16 的本机恢复演练用停库物理基线和后续归档的 WAL，在另一个临时实例恢复至命名恢复点。恢复库保留恢复点前的业务和审计，源实例保留全部记录。现场归档链路、异地密钥和真实数据量下的恢复耗时仍待验证。[演练脚本](../../scripts/rehearse-pg16.mjs) · [实测证据](../evidence/phase14-pg16-pitr.txt) · [PostgreSQL 连续归档与恢复](https://www.postgresql.org/docs/16/continuous-archiving.html)
