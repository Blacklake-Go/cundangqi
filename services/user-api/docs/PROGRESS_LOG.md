# API-01 · 统一后端验收断点

状态 `in_progress`。合流候选与隔离验收 `verified`，正式上线验收仍待。任务来自总进度跟踪。负责 User API 制品、生产 038 谱系、客户端契约、三端互通和财务导出。主工作树继续由各会话共同维护。开发和验证在 [隔离工作树](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud>)，基线为 GitHub `main` 的 `aec1f3f` 加本地相关文件快照，快照摘要在 [base-commit.txt](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01/base-commit.txt>)。本机技能目录未发现 `supdance-agent-control`，本轮以项目断点及既有测试接续。

## 生产只读核对

- 经 `en0` 连接，User API 镜像 `ba5611c2868a…`。容器内有 34 条 up SQL，最后一条为 `034-deletion-anonymization.up.sql`。数据库为 PG 16.16，账本已有完整 38 条。隔离候选补入服务器保存的 038 up/down SQL 后，38 条 up SHA-256 逐条一致。证据为 [生产探针及目录](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01/production-readonly.log>)、[生产账本](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01/production-schema.txt>)、[候选摘要](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01/candidate-schema.txt>)。
- 分享令牌和封面使用不同接口。服务器源码注册 `SharesController`，OpenAPI 有 `GET/POST /api/v1/client/shares`、`POST /api/v1/client/shares/{id}/revoke`、`POST /api/v1/client/shares/resolve`。正在运行的镜像缺 `shares.js`，回环 `GET /api/v1/client/shares` 返回 404。`GET /api/v1/client/app-share-covers` 返回 200。服务器源码契约有 111 个路径，本地基线 110，分别独有分享的三个路径及 QQ SDK 会话和封面的两个路径。候选按并集归并。[路径差异](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01/contract-delta.log>)
- V3 账户复核视图存在，Admin 读取角色可查询，视图 UPDATE 和原生审批 INSERT 均为 false。Admin 命令对 V3 注销明确返回 409，禁用、恢复仍受 V3 只读命令边界限制。User API 运行制品包含匿名化作业，作业只消费已有独立批准且期满的 V3 申请。联合测试用隔离夹具补入批准，验证取消、到期匿名化、会话失效和财务保留。可用的 Admin 发起、独立证据采集及复核执行入口仍缺。

## 隔离验收

完整输出位于 [隔离测试日志目录](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01>)。User API 命令在隔离树的 `services/user-api` 下执行，根级检查另行标注。

| 命令或检查 | 实际结果 | 完整输出 |
|---|---|---|
| `pnpm build`、`pnpm typecheck`、`pnpm lint`、`pnpm test` | 构建 6/6、类型 10/10、Lint 退出 0、单测 26/26 | `build-user-api.log`、`typecheck.log`、`lint.log`、`unit.log` |
| `pnpm --dir services/admin --filter @cundangqi/api... build` | 通过 | `build-admin-api.log` |
| 根级 `pnpm check:contracts` | 基线路径 110，根级与服务内副本一致 | `contract.log` |
| `pnpm db:check` | 嵌入式 PG19 上 001–038 升级、重复、回退、再升级通过 | `db-check.log` |
| PostgreSQL 16.16 同版恢复 | 空库和重复应用逐条匹配 38 条生产摘要。目录物理恢复保留账本、分享表与测试样本，临时 PG 已关闭。本机 PostgreSQL 16 工具包缺 `pg_dump`，逻辑备份演练失败，生产归档数据恢复仍为 `not_run` | `postgres16-physical-restore.log`、`postgres16-restore.log` |
| `node --test --test-concurrency=1 tests/qa/three-channel.test.mjs tests/qa/mobile-login.test.mjs tests/qa/session-family.test.mjs` | 11/11。仅微信/SMS 外部提供商使用隔离测试替身。真实 API 签发微信、iOS、Web 的 3 组会话，统一 UUID 与 Root ID，分别从三端写入并相互读取档期和待办，另一账号列表为空、详情 404。Web 独立刷新撤销及退出通过 | `three-channel.log` |
| `node --test tests/qa/three-channel.test.mjs` | 财务扩展 1/1。iOS 录入的 100.01 元由 Web 用同幂等键重试，三端汇总一致。Web 创建 CSV，微信登录态下载验证文件头和金额，另一账号状态和下载 404 | `three-channel-finance.log` |
| `node --test --test-concurrency=1 tests/qa/finance.test.mjs tests/qa/amount-preview.test.mjs tests/qa/reconciliation.test.mjs tests/qa/export.test.mjs` | 57/57，包含 XLSX 实际解析、精度、冲正、对账和导出所有权。已有业务用例作为与新增三端用例分离的回归证据 | `finance-export.log` |
| `node --test tests/app-share-covers.test.mjs` | 4/4，包含只读 Admin 桥接的真实隔离 HTTP 请求 | `app-share-covers.log` |
| 根级 `pnpm test:unified` | 1/1，包含 Admin 只读回读、会话撤销、个人 ZIP 下载一次性授权及已批准注销的到期处理 | `unified.log` |
| `pnpm test:integration` | 合流前基线 229/229。含财务、对账、导出及三端用例，合流后使用专项回归 | `integration.log` |
| 候选 `pnpm build && pnpm contracts:write`，同步后在根级运行 `pnpm check:contracts` | 构建 6/6，两个契约副本相同，113 个路径完整覆盖生产源码全部路径与方法，保留封面和 QQ SDK。首次构建因待办状态表达式未导出失败，已复用既有表达式并重建通过 | `candidate-build-first.log`、`candidate-build.log`、`candidate-contract.log`、`candidate-route-parity.log` |
| 候选 `pnpm typecheck`、`pnpm lint`、`pnpm test`、根级 `pnpm check:secrets` | 类型 10/10、Lint 退出 0、单测 26/26、密钥模式扫描 717 个文本文件通过 | `candidate-typecheck.log`、`candidate-lint.log`、`candidate-unit.log`、`candidate-secrets.log` |
| 候选 `node --test --test-concurrency=1 tests/qa/shares.test.mjs tests/app-share-covers.test.mjs tests/qa/three-channel.test.mjs tests/wechat-qr-and-social-auth.test.mjs tests/todos.test.mjs` | 15/15。复用既有分享 QA，两项用例覆盖分享生命周期及 12 类数据边界。封面、QQ 登录、三端财务及待办回归均通过 | `candidate-focused.log` |
| 候选根级 `pnpm test:unified` | 1/1。新增证据为 Admin V2 禁用、恢复和注销发起均返回 409，V3 账户与申请状态、批准行数保持一致 | `candidate-unified.log` |
| 独立 QA 在 User API 运行 `node --test --test-concurrency=1 tests/qa/shares.test.mjs tests/qa/three-channel.test.mjs tests/qa/export.test.mjs` | 隔离环境变量与临时目录，11/11，退出 0。覆盖分享 2 项及 12 类范围、三端同账号与独立会话 1 项、CSV/XLSX 8 项。被测制品和用例摘要运行前后 6/6 一致 | [independent-qa.log](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01/independent-qa.log:20>) |
| Admin 下 `pnpm exec vitest run --no-file-parallelism tests/core.test.ts tests/security-review.test.ts` | 既有 Admin 核心和复核策略 19/19。旧 Admin 库双人审批测试用于回归，V3 实际 409 另见联合测试 | `admin-approval-regression.log` |
| 冻结候选 `pnpm --dir services/user-api test:integration` | 全量 235/235，失败和跳过均为 0，退出 0，322.5 秒。冻结清单运行前后 12/12 完全匹配，`git diff --check` 通过 | [candidate-integration-full.log](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01/candidate-integration-full.log>) |

## 修改面与下一断点

- 隔离树新增 `services/user-api/tests/qa/three-channel.test.mjs`，更新 `tests/unified-bridge.test.mjs` 的谱系和拒绝写入断言。分享令牌候选复用服务器保存的 038 双向 SQL、控制器、DTO、SDK 和历史测试，合并注册入口、待办状态 SQL 和 OpenAPI 生成器。相关已跟踪本地改动仅作为输入保留。变更摘要见 [candidate-files.txt](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01/candidate-files.txt>)。当前共用仓库只新增本断点。
- 下一步与 WX-01 核对分享候选来源与版本、与 Admin-01 确认复核接口边界。独立测试复验已通过，人工签收、真实三端登录、生产真实写入、生产逻辑归档数据恢复、注销发起到双人批准再到期执行仍为 `not_run`。
- 切换候选获准后，先形成同一 Git SHA 对应的 Linux 镜像、迁移清单及 OpenAPI 摘要。核对生产 038 不变、可恢复备份与上一镜像，逐项验证分享令牌和封面，以及三端业务。应用回滚使用上一镜像，保持 038 已应用状态。真实数据恢复需另行批准，使用独立 PostgreSQL 16 目标，先核对两库快照时间、角色与扩展，再验证记录、账务聚合和审计，最后评估切换。
- 账户流程由 Admin-01 协议联审。后续需单独核准请求绑定的确认、合同核查、独立复核及受限执行。只读角色权限定界保持；只有出现经批准的必要库结构变更时才追加 `039+`。

## 账户复核 409 交接

实际命令入口为 `POST /api/v1/admin/actions/{disable|restore|delete}`。请求使用管理员会话、同源 JSON、UUID `Idempotency-Key` 及 `{id, reason}`。禁用和恢复的 ID 指向 V3 用户 UUID，注销的 ID 指向 V3 隐私申请 UUID。受限角色结论来自编译后的权限注册表和 Admin OpenAPI，生产角色分配与受限角色生产请求均为 `not_run`。[角色和契约检查](</Users/zhangdonghe/.codex/worktrees/cdq-api-01/cundangqi-cloud/.audit/api-01/approval-role-contract.log>)

| 命令 | 现有权限与复核边界 | V3 下的实际行为 |
|---|---|---|
| 禁用、恢复 | `security:disable`，授予客服、隐私审核员和超管。独立复核要求 `privacy:approve`，客服单角色无法复核 | 联合测试中有权超管收到 409。V3 会话写桥只处理单个和全部会话撤销，无法提交账户状态审批 |
| 注销 | 发起和独立复核均要求 `privacy:approve`，由隐私审核员或超管分别操作。申请人与复核人不能相同 | 联合测试中有权超管收到 409。正式 Admin 入口只能回读 V3 隐私申请与证据投影 |
| 复核 | `decide` 接收审批 UUID、理由及 `approved/rejected`，按持久化审批的权限校验复核人，批准前复查发起人权限 | V3 禁用、恢复、注销当前无法从这些入口生成可执行的原生申请。老式命令路径不会切到 V3 业务表执行 |

- 上述命令要求现有近期身份确认，保持超管现行密码策略与其他角色的二步验证策略。角色缺权或确认过期在业务门禁之前返回 403。当前 OpenAPI 的 `default` 只描述通用失败，未单独标明 V3 写桥缺失的 409、可否发起与所需证据，也未区分用户 UUID、隐私申请 UUID 和审批 UUID 的用途。
- 待审批方案是保留现有登录、提权与角色规则，先把 V3 能力缺失写入明确的 409 契约，并把查询可用和发起可用分开。原生写桥另行评审，明确按数据源绑定申请，校验用户或申请版本、授权和双人独立性，执行时复查本人确认、合同、导出及现有业务和财务阻塞条件，再进入 360 小时冷静期。回执须可追溯并可安全重试。测试通过后仍需单独批准生产切换。

## 历史凭据暴露与轮换

现有会话已记录两类暴露。工具输出 `b51859` 的云端冒烟失败回显了 PostgreSQL 管理员连接的密码参数。工具输出 `ae5a79` 的数据库初始化失败回显了 `cdq_v3_app` 的改密语句。可见范围为本会话保留的执行输出。没有重新打开原始日志或取用值，当前有效性、其他副本及外部访问情况均未核验。

最短轮换顺序作为待审批方案：

1. 在批准的维护窗口确认两个连接角色的真实依赖、受控备份及上一版镜像。先撤下会在错误输出中带出密码的命令形式，使用批准的秘密通道和不会输出明文的改密方式。核对迁移、恢复与备份预检的输出只包含状态。[PostgreSQL 16 凭据改密说明](https://www.postgresql.org/docs/16/sql-alterrole.html#SQL-ALTERROLE-NOTES)
2. 先轮换 PostgreSQL 管理员凭据并同步受控部署配置，用一次全新受限网络连接验证管理员工作流。数据库保留现有数据目录。接着轮换 `cdq_v3_app`，同步 User API 连接配置，使用同一已批准镜像重建该服务以重建连接池。两步之间各设验证点。恢复失败时保留上一镜像并配合重新签发的凭据。[Docker Compose 容器重建行为](https://docs.docker.com/reference/cli/docker/compose/up/#description)
3. 核对 User API 带数据库读取的端点、Admin 只读桥、038 账本和两库备份作业。检查新连接池及限定的旧会话处置，保留审计。审批与工具输出仅登记角色、时间、成功或失败状态，历史日志继续由既有访问权限和保留策略保护。
