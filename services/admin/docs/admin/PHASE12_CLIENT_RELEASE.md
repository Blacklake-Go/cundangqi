# Phase 12 用户侧发布配置

## 接口边界

用户网关在既有全局 UserAuthGuard 后挂载 `GET /api/v1/client/release-config?version=1.2.0`。请求只接受三段数字版本，应用和环境由目标网关部署时绑定，用户身份来自既有用户认证上下文。禁止将 Admin 的 Cookie 或用户提交的 ID、应用名、环境用于代取决策。该路由没有挂入 Admin 服务。[用户侧 OpenAPI](client-release-openapi.json)

| 字段 | 含义 |
| --- | --- |
| app, version | 网关绑定的客户端和当前请求版本。 |
| minimumVersion, upgradeRequired | 已审批的最低版本及数字分段比较结果。 |
| registeredVersion | 管理端登记的版本。登记与商店状态独立。 |
| maintenance | 已审批、与当前应用及环境匹配的维护状态、公告、预计恢复时间和已有会话放行策略。关闭时后三项均为空。 |
| features | 针对当前用户已计算好的开关布尔值。接口不返回白名单、比例、用户号或审批信息。 |

应用和环境的生效配置在同一 PostgreSQL 查询中读取，按最新已执行记录选择。同一开关以开关标识和根用户 UUID 计算稳定灰度分组。回退追加现有管理模型支持的历史版本，用户侧读取回退后的决策，无需同步第二份配置。

成功响应使用 `Cache-Control: private, no-store`，避免不同用户复用灰度决策。请求版本无效或提供多余的查询项返回 400，未认证返回 401，当前用户或应用不可用返回 403。客户端如何阻断旧版、展示维护提示以及何时拉取配置，仍依赖实际端的接入和验收。

`expectedRecoveryAt` 仅用于展示，仍须审批结束维护。`allowExistingSessions` 表示已批准的策略。旧记录或未登记策略时返回 `null`，与明确设置的 `false` 分开。网关还需以权威会话记录判断当前会话是否符合放行条件。

## 隔离演练

`CDQ_MINIAPP_ROOT="../../小程序开发-todo" node scripts/rehearse-shared-api.mjs` 使用现有已构建的小程序 Nest API，以测试模块挂载控制器，沿用它的全局用户认证。Admin 和用户 API 指向同一个临时 PostgreSQL。用户侧配置查询通过独立只读角色进入数据库，该角色不能读取管理员邮箱或修改灰度规则。微信上游身份交换仅在演练进程使用替身。

现场接入时，应用侧复用仓库的 [控制器](../../apps/api/src/client-release.ts)，把用户环境的应用和环境交给构造函数，查询适配器以 [授权清单](../../infra/postgres/client-release-grants.sql) 下独立连接执行，并返回结果行数组。四个用户端可绑定为 mini_program、web、ios、android。Admin 工作台的注册项不属于用户接口。权威数据库、客户端连通及配置刷新需分别验收。

已实测：

- 用户 JWT、Admin Cookie、匿名会话的隔离，拒绝用请求参数覆盖应用、环境和用户。
- 待审批时保留上一份有效配置。批准后小程序 API 读取版本和最低要求，验证 1.2.0 与 1.10.0 的数值顺序。
- 登记版本 1.11.0 经复核回到 1.10.0，最低版本保持不变。
- 0% 加白名单只向入选用户启用，100% 向两个用户启用，回滚恢复入选范围。其它应用和环境的规则无法影响当前绑定。
- 开启维护须批准，DEV 与 STAGING 的策略独立。批准结束 DEV 后，公告、预计恢复时间及会话放行字段为空，STAGING 仍保持原先已批准的状态。用户被禁用后配置读取随用户会话失效。[共库实测](../evidence/phase9-maintenance-client.txt)
- 档期、商务跟进、结算、导出、注销和审计的双端演练继续通过。

[双端演练输出](../evidence/phase12-client-release.txt) · [现有 Admin 发布流程复测](../evidence/phase12-client-release-browser.txt)

该接口本轮只在隔离挂载验证。正式小程序、Web、iOS 及 Android 制品的实际消费、平台上架与外部认证仍待验。相邻小程序工作树与两边现有数据库保持原状。

受限 Admin 运行账号下的全量 Vitest 54 项通过，包含已有产品与 AI 管理用例。浏览器专项也复测了版本审批及开发环境灰度。[全量回归](../evidence/phase12-client-release-regression.txt)

后续将开关卡片的比例调整接上规则版本核验及双人审批，并在同一小程序 API 演练中复测。0% 加白名单调整到 100% 时，当前白名单继续保留；回滚后两名测试用户重新按原名单得到不同结果。[联动记录](../evidence/phase9-rollout-client.txt)

## V3 原生用户发布网关

[V3 路由适配器](../../apps/api/src/v3-client-release.ts) 在原生 V3 用户网关的请求中间件之后、Nest 路由初始化之前挂载。宿主把自己的 `Database.transaction` 与 `requireSession` 交给适配器，以 V3 原生不透明 Bearer 会话核对当前根用户及渠道。发布策略由 Admin 库的专用只读连接查询，该角色只读配置所需字段。宿主配置绑定应用和环境，调用方提交版本号。[V3 OpenAPI](v3-client-release-openapi.json) · [V3 列级授权](../../infra/postgres/v3-client-release-grants.sql)

迁移 10 给灰度规则增加受众，原有规则默认归属旧用户源。V3 灰度审批根据 V3 用户库核验白名单，规则展示、运行读、比例调整和回滚都使用该来源的历史。版本与维护仍沿用应用及环境范围内的审批配置。V3 网关和 Admin 配置同一 V3 数据库地址与数据库名，不同登录角色适用同一受众。数据库地址变更时需核对受众下原有已批准规则。旧版网关的读取角色也需更新[原列级授权](../../infra/postgres/client-release-grants.sql)，以访问受众字段。

部署回退可把网关暂时从 V3 调整为原宿主流程，同时保持支持受众隔离的 Admin 版本。迁移 10 的 down 允许无 V3 历史的库回退，存在 V3 规则时拒绝删除受众字段。早于受众隔离的可执行版本需使用迁移前的数据库快照，经独立恢复验证后再用于切换。

隔离演练使用已有构建的 V3 网关，装载相同路由适配器并把其余请求交给原生 Nest 应用。审批读取和生效校验由真实 PostgreSQL 与 Admin API 执行。相同 UUID 的对照案例验证旧库规则不影响 V3。正式宿主挂载、正式客户端的升级提示和维护公告展示、微信上游交换及实际商店发布仍待验收。

V3 演练应用 18 份原生迁移，实测匿名、Admin Cookie、无效版本参数、会话吊销、审批后生效、跨环境隔离及回滚。Admin 浏览器切换 DEV 与 STAGING 后各自显示 0% 白名单和 100% 全量，DEV 网关绑定及用户决策保持与自身审批一致。旧网关的发布、维护、灰度回归和 Admin 的 58 项自动化通过。PostgreSQL 16.16 演练 11 份 Admin 迁移，并验证已有灰度记录保持原值。只有注入的控制库授权故障会使本次演练的配置接口返回 503。[隔离验证](../evidence/phase12-v3-release.txt) · [V3 灰度页面](../evidence/phase12-v3-release-screens/v3-release-rollout-1440.png) · [旧网关回归](../evidence/phase12-v3-release-legacy.txt) · [PG16 迁移](../evidence/phase12-v3-release-pg16.txt) · [自动化](../evidence/phase12-v3-release-regression.txt)

## V3 版本门槛与维护访问

宿主确认客户端会为受保护的业务请求发送 `X-Client-Version` 后，可在挂载时设置 `{ enforceBusinessRequests: true }`。`GET /api/v1/client/release-config?version=…` 继续按原生会话提供升级和维护公告。`POST /auth/wechat/login`、`POST /auth/refresh`、`POST /auth/logout` 和 `GET /legal/current` 仍由 `/api/v1/client` 下的原生入口处理。其余受保护请求先核对原生会话和渠道，再检查版本头。版本缺失或无效返回 400 `VALIDATION_ERROR`，低于已批准最低版本返回 426 `UPGRADE_REQUIRED`。维护开启时受限请求返回 503 `MAINTENANCE`。控制库不可用时返回 503 `RELEASE_CONFIG_UNAVAILABLE`。

宿主需先应用 V3 原生迁移 018，再在验证 `requireSession` 的同一事务中调用 `withV3SessionFamily`。已有会话以该用户会话族的首次签发时间为准。开启维护后更新公告或切换放行策略时沿用本轮开启时间，关闭后再开启使用新时间。已验证并获准放行的旧会话可以刷新；新会话或缺少会话族时间的请求在维护期间受限。V3 业务库与 Admin 控制库应保持时钟同步，双方按 UTC 微秒比较。回退时取消宿主的强制模式即可恢复只读配置接口的挂载方式，无需更改数据库结构。

隔离演练使用真实 V3 档期、待办及刷新的原生接口。已批准的 1.10.0 门槛拒绝 1.2.0；查询参数不能替代版本头。实测维护开启拒绝待办写入且数据库行数未变。修改公告不会放行开启后才登录的同一账户，允许的会话族刷新后继续访问，旧凭据返回 401。关闭后重开重新计算边界。撤销控制库的最低版本读取授权后，配置接口与业务接口均返回 503。隔离 Admin 浏览器和旧网关回归均通过。错误日志来自主动注入的数据库权限或审计故障。[V3 原生接口及浏览器](../evidence/phase12-v3-guard.txt) · [旧网关](../evidence/phase12-v3-guard-legacy.txt) · [受限角色自动化](../evidence/phase12-v3-guard-regression.txt)
