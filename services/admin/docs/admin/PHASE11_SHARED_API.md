# Phase 11 两端 API 共库演练

本轮把相邻小程序的新版 Nest API 与 Admin API 接到同一个临时 PostgreSQL。小程序运行产物来自 /Volumes/品牌屋/小程序开发-todo/apps/api/dist，该工作树的新版目录有既存未跟踪改动。对照依赖已编译代码，用 SHA-256 固定本轮关键文件，并核对其 0001_init.sql 与 Admin 00 基线一致，扩展声明除外。命令以 CDQ_MINIAPP_ROOT 指定该工作树，在 Admin 仓库运行 node scripts/rehearse-shared-api.mjs。参阅 [运行日志](../evidence/phase11-shared-api.txt) 和 [小程序产物摘要](../evidence/phase11-miniapp-build.sha256)。

| 范围 | 实测证据 |
| --- | --- |
| 统一用户 | 小程序登录同一次演练的两个用户后，Admin 通过接口回读 UUID、八位 Root ID、微信渠道账户和活跃会话。用户 Bearer 不能进入 Admin，Admin Cookie 也不能进入小程序。 |
| 档期及商务 | 经小程序真实 Nest 控制器创建档期和跟进。Admin 按日期与档期类别回读，并在同一 Root ID 的详情页验证跟进。另一用户查询档期返回 404，档期写入产生业务审计。 |
| 待办与客户 | 临时库夹具用真实复合外键关联小程序创建的档期，Admin 回读关联。客户电话在接口返回前脱敏。当前小程序 Nest 产物没有独立待办或客户写入接口，这两类只验证 Admin 查询。 |
| 财务 | 新建档期无虚构流水。之后向演练库注入合法的流水、定金和结算夹具。Admin 验证关联、金额和款项阶段，经独立复核生成月度快照，收到 10.10、待收 90.00，原流水投影保持一致。 |
| 用户导出 | 由两名管理员批准后，对应账户下载脱敏投影一次，重复消费返回 409。 |
| 禁用与注销 | 自审被拒绝，独立复核禁用后，小程序拒绝同一用户已签发的访问令牌和刷新令牌。另一用户不受影响。明确核验同意的注销夹具进入冷静期，账户保留且停止访问。 |

数据库每次由脚本新建，Admin 和小程序 HTTP 服务均绑定回环随机端口。仅微信 code2session 使用进程内测试替身。所有业务接口、查询、审批、撤权及快照均通过实际服务和 PostgreSQL 执行。

该证据用于核验新版小程序及 Admin 的共库兼容。权威业务库还未确认。旧 Prisma 预览库的迁移准入、真实微信身份交换、其它多端绑定、用户侧核验和冷静期后续动作仍待联调。既有库的 00 基线保护维持原状。

本轮全套本地 Vitest 9 个文件共 50 项通过。风险历史权限的最终收口另行复测 19 项通过，其中包含已有用例。[全量回归](../evidence/phase11-regression.txt) · [最终权限回归](../evidence/phase9-security-scope.txt)

## 会话撤销联调

使用继续沿用 27 表基线的小程序 Nest 产物。小程序登录产生原始会话及两个额外会话。Admin 单独撤销一个后，其续期返回 401，另一会话续期返回 200。依据八位 Root ID 全端撤销时，Admin 返回实际撤销数 2，两个续期请求均返回 401，另一用户续期仍返回 200。操作审计可以从同一根用户详情读回。已签发的旧版无状态访问令牌在会话撤销后仍能请求档期，批准禁用账号才使该网关拒绝访问。V3 采用查表校验访问令牌的独立会话模型，仍需与 Admin 做同等真实链路的复测。[执行记录](../evidence/phase11-sessions-client.txt)

在 V3 源目录独立运行 `node --test --test-concurrency=1 tests/qa/session.test.mjs tests/qa/login.test.mjs`，24 项通过。V3 已构建网关在 `user_sessions.revoked_at` 设置后立即返回 401，正常续期同时轮换访问和刷新凭据。该记录只证明 V3 原生网关行为。Admin 撤令仍走上述旧会话表。[V3 原生验证](../evidence/phase11-v3-native-session.txt)

另通过 V3 待办、客户、财务与对账的 52 项原生测试。验证归属与业务关联、分币种、冲正、已冻结快照和并发确认。后续跨端对照采用这些真实数据口径。[V3 业务复测](../evidence/phase11-v3-native-business.txt)

## V3 小程序端写入与 Admin 回读

V3 联调在一个 PostgreSQL 进程中使用两个新建数据库，分别执行 V3 和 Admin 原生迁移。管理员登录、权限和审计留在 Admin 库。V3 原生 Nest API 写入业务库，Admin API 与 Admin Web 使用 `cdq_v3_admin_reader` 读取同一份记录。读取使用独立只读连接及只读事务。只替换微信外部交换，实际 V3 登录、协议核验、会话签发、业务接口和落库均参与测试。

验收时的 V3 开发工作树应用了 14 份迁移，末条为 `014-categories.up.sql`。此前 12 份迁移的结构证据保留原日期。当前 19 个读取入口包括工作台摘要、用户相关 7 页及详情九标签、业务相关 6 页和财务前 5 页。业务资金来自 V3 的 `ledger_entries` 与 `settlement_records`，快照读自 V3 独立的对账表。

| 范围 | 双端验证 |
| --- | --- |
| 根账户与隐私 | V3 签发两个用户会话，Admin 回读同一个 UUID、八位 Root ID、平台身份、会话及用户事件。用户凭据无法进入 Admin。旧 Admin 库的哨兵用户从 V3 路径查询返回 404。注销申请回读为待处理。 |
| 档期及客户 | V3 实际登记客户、商务跟进、两币种档期及关联待办。Admin 用原路由及用户标签读取同批编号。客服看不到报价，V3 另一用户跨账户访问返回 404，管理员查询也不返回联系密文。 |
| 财务 | CNY 档期应收 123.45、实收 23.45、待收 100.00。USD 档期待收 56.78，独立汇总。冲正后 CNY 待收回到 123.45，原流水仍可查，之前经 V3 确认的月度快照保留 100.00。 |
| 写权限 | 只读角色不能读取用户令牌散列、身份密文、联系方式密文及 V3 管理员邮箱，也不能更新档期。管理员可用的业务写动作在联调模式隐藏，直调返回 409。旧库待审申请也无法在该模式执行。未适配的数据路由返回 503。 |

复现时令 `CDQ_V3_ROOT` 指向已有构建产物的 V3 开发目录，运行 `node scripts/rehearse-v3-admin.mjs`。加 `CDQ_V3_BROWSER=1` 可验证 Web，先运行 `CDQ_ISOLATED_E2E=1 pnpm build`。隔离 Admin Web 与 API 绑定 3117 和 4417，现有验收服务继续使用自身实例。

候选环境的单独 API 进程可通过 `ADMIN_V3_READ_DATABASE_URL` 显式开启读取。连接角色按 [V3 列级授权](../../infra/postgres/v3-admin-read-grants.sql) 准备。启动核验拒绝所有者和具备写入或令牌读取权限的角色。已有用户业务库的接入前提仍是核验权威实例与迁移谱系。用户自助数据交付、注销及差额调整仍待联调，需保留 V3 领域规则、Admin 双人审批和审计。V3 安全事件、资料库、业务分析和用户关联的 AI、工单、通知页面待适配。

联调没有新增数据库迁移。候选切回原连接时去掉 V3 专用连接并重启该候选 API，原 Admin 认证、审计与工作队列保留在各自数据库。生产环境的恢复与切换演练仍待授权环境核验。

[双端 HTTP 与浏览器实测](../evidence/phase11-v3-admin.txt) · [受限角色 58 项回归](../evidence/phase11-v3-regression.txt) · [默认启动方式的 9 个浏览器场景](../evidence/phase11-v3-default-e2e.txt) · [1280px 档期](../evidence/phase11-v3-screens/schedules-1280.png) · [1440px 结算](../evidence/phase11-v3-screens/settlements-1440.png)

## V3 用户脱敏导出

用户列表通过既有导出入口选人，工作台待办供独立复核人批准，用户数据导出中心提供 15 分钟的一次性下载。V3 用户资料在单一只读数据库事务中读取。申请、审批、短时授权和审计继续写入 Admin 自有数据库。申请绑定当前 V3 连接目标与所选用户的 UUID、Root ID 及创建时间，审批和下载再次核对同一批身份。复核显示数据源、完整人数和最多五个脱敏用户编号。撤销和领取沿用原申请人的权限范围。

文件由现有界面从真实 API 响应下载，字段为 Root ID、账户状态、创建时间及首次注册端。V3 没有可信首次注册端时，该字段为空。账户状态以下载当时的只读事务为准。成功领取只保存消费审计，导出正文不进入命令缓存。V3 请求与默认 Admin 数据库的请求独立，切换连接目标后原授权按原范围继续校验。该功能沿用现有审批与下载表，无新增迁移。

在两套隔离数据库验证了同 UUID 冲突、本人审批拒绝、客服权限、跨管理员下载拒绝、并发单次成功、过期、撤销、读取故障后的事务回滚和重试。真实浏览器从 V3 用户列表选择一人并发起，第二个管理员复核后下载，检查实际 JSON 文件与 API 脱敏投影一致。小程序的用户自助数据副本、V3 注销执行与完整生产链路仍待联调。[专项输出](../evidence/phase11-v3-export.txt) · [复核截图](../evidence/phase11-v3-export-screens/export-review-1440.png) · [下载后截图](../evidence/phase11-v3-export-screens/export-downloaded-1440.png)

默认模式回归通过 58 项自动化与 3 项浏览器专项。导出中心和待办在 1280×900、1440×900 均通过布局门禁。逐页视觉签收仍待验。[自动化](../evidence/phase11-v3-export-regression.txt) · [浏览器回归](../evidence/phase11-v3-export-default-browser.txt) · [四组原型对照](../evidence/phase11-v3-export-visual.json)

## V3 原生会话撤销

Admin 复用原单会话与全端撤销入口，要求 `sessions:disable` 和近期 MFA。普通用户的访问令牌与刷新令牌由 V3 网关查询同一条 `user_sessions` 记录。原生撤销提交后，下一次请求与续期均被拒绝；用户可重新登录。单会话操作只处理选中的会话行，已被网关轮换的旧行要求刷新后重新选择。全端操作在根账户锁内撤销已存在的有效会话。

独立 V3 操作账号只能执行固定数据库函数，读取账号保持列级只读权限。启动同时核验两个连接的来源标记，命令执行时再次核验标记。V3 凭据散列、业务表和命令账本均无直接读取权限。函数所有者使用无登录账号，固定搜索路径，在同一部署事务撤销公共执行权限。[PostgreSQL 安全函数说明](https://www.postgresql.org/docs/16/sql-createfunction.html)

全端操作采用 READ COMMITTED，在根账户锁内读取可撤销行。与刷新令牌轮换冲突时，命令释放本次锁并有限重试。V3 撤销状态、原生身份事件和操作回执在同一事务提交。本地 Admin 审计写入失败时，原请求用相同幂等键可回读 V3 回执并补记，期间 API 返回实际失败。两个审计域通过 V3 请求编号关联。[行锁语义](https://www.postgresql.org/docs/16/explicit-locking.html) · [事务隔离](https://www.postgresql.org/docs/16/transaction-iso.html)

部署准备使用 [V3 会话命令 SQL](../../infra/postgres/v3-session-bridge.sql)，在获准的 V3 实例上由 DBA 在 V3 自有迁移完成后单独应用。它使用独立命名空间和两个预建的专用角色，一次性安装。停用时撤销函数执行权限并从候选 Admin 移除会话操作连接。已有撤销结果和 V3 审计原样保存。[停用 SQL](../../infra/postgres/v3-session-bridge-disable.sql)

本地复用 `CDQ_V3_ROOT` 与 `node scripts/rehearse-v3-admin.mjs`，由脚本创建独立账号和两套临时数据库。实测 V3 迁移至 `015-admin-auth.up.sql` 后，单会话、全端撤销、并发刷新、其他用户隔离、被撤销后再次登录、幂等重放、Admin 审计失败后的回执补记均通过。撤销执行权限后命令失败，已有回执仍可由 DBA 核验。测试用网关只替换微信外部身份交换。日志中的两条查询错误对应主动注入的读取故障和本地审计故障。真实浏览器执行了按根账户全端撤销并验证网关拒绝访问与续期。[实测日志](../evidence/phase11-v3-session.txt) · [浏览器截图](../evidence/phase11-v3-session-screens/session-revoked-1440.png)

默认模式回归 58 项自动化、2 个浏览器专项通过。USER-002 和 USER-004 完成两档视口布局对照。[自动化](../evidence/phase11-v3-session-regression.txt) · [浏览器回归](../evidence/phase11-v3-session-default-browser.txt) · [原型对照](../evidence/phase11-v3-session-visual.json)

### V3 登录设备脱敏标识

会话管理与用户详情的登录设备标签，通过用户与安装记录的联合关系读取 V3 原生安装标识末六位。同一安装的访问令牌刷新前后保留同一标识。API 和浏览器只接收显示所需的尾号。设备指纹哈希仍由数据库列级权限隔离。设备系统、型号和登录 IP 暂缺对应的 V3 数据源。

实测用户设备标签和数据库原始关系一致，访问令牌刷新后尾号仍相同。受限读取角色直读设备哈希返回 `42501`。1280×900 和 1440×900 的会话页均验证尾号及页面横向边界，旧来源用两档原型对照和会话撤销场景回归。[V3 与浏览器](../evidence/phase11-v3-device-browser.txt) · [旧来源](../evidence/phase11-v3-device-legacy-browser.txt) · [自动化](../evidence/phase11-v3-device-regression.txt) · [1280px](../evidence/phase11-v3-device-screens/session-installation-1280.png) · [1440px](../evidence/phase11-v3-device-screens/session-installation-1440.png)

## V3 账户安全时间线

`GET /api/v1/admin/users/security` 读取 V3 的原生身份事件，包含停用账号登录拦截、手机号绑定冲突、单会话和全端撤销、账户禁用及恢复。页面从同一只读快照取时间线、今日拦截和近七日禁用记录。原生事件展示为「已记录」。异地登录告警、失败锁定和设备风控分别标明数据缺口。禁用历史只展示实际执行事件中的根用户和时间，V3 复核员和说明仍需受限审计投影。

通过 V3 原生审核 API 提交禁用，由另一名管理员批准，再经原生登录触发拒绝并独立复核恢复。实测批准之前未产生禁用记录，原生访问与刷新凭据在禁用后失效，恢复后可重新登录。Admin 客服能读取安全时间线，财务角色直调返回 403。详情只投影事件编号、根用户、类型、时间和记录状态。账户复核由原生 V3 入口执行，身份事件暂无独立处置状态。隔离测试固定 V3 迁移 019，微信票据交换用本地测试注入。[API 演练](../evidence/phase11-v3-security-api.txt)

浏览器在 1280×900 与 1440×900 核对安全时间线、近期禁用及只读详情，页面无横向溢出。详情保留原生事件码。逐控件视觉验收和正式 V3 环境联调继续进行。[浏览器日志](../evidence/phase11-v3-security-browser.txt) · [1280px 实物](../evidence/phase11-v3-security-screens/security-1280.png) · [1440px 实物](../evidence/phase11-v3-security-screens/security-1440.png) · [详情](../evidence/phase11-v3-security-screens/security-detail-1440.png)

受限运行角色下 59 项自动化与旧数据源的全量 10 个浏览器场景通过。[自动化](../evidence/phase11-v3-security-regression.txt) · [旧数据源浏览器](../evidence/phase11-v3-security-legacy-browser.txt)

### V3 原生账户复核队列

USER-009 查询原生禁用与恢复审批。只有审批记录、独立复核决定、成功审计和目标用户的原生执行事件相互匹配时，计入已执行的禁用或恢复。原生审批已批准但执行回执不足时，列表显示「执行回执待核验」。USER-005 使用同一投影补充已执行禁用的复核摘要。具有 `audit:view` 的角色可以看到原生管理员编号末八位。审批理由、姓名、邮箱、审计正文和原始身份凭据保留在源库。

授权使用单独的安全屏障视图与显式只读角色，源表依旧由原生 V3 管理。停用脚本撤销视图查询与命名空间访问权限。停用后复核队列返回 503，账户安全时间线继续显示原生事件。V3 原生管理员继续执行审批，Admin 在当前阶段读取审批和回执。[视图](../../infra/postgres/v3-account-audit.sql) · [停用脚本](../../infra/postgres/v3-account-audit-disable.sql) · [PostgreSQL 视图权限](https://www.postgresql.org/docs/16/sql-createview.html)

隔离测试用原生 API 提交、批准、拒绝和恢复，另以不完整的测试记录验证待核验状态。验证原始理由对读取角色不可见、直接授予原始理由时拒绝启动，以及撤销投影权限后源记录保持完整。两档浏览器验证已批准禁用筛选、脱敏复核员和页面宽度。[V3 API 与浏览器](../evidence/phase11-v3-account-audit-browser.txt) · [1280px](../evidence/phase11-v3-account-audit-screens/account-approvals-1280.png) · [1440px](../evidence/phase11-v3-account-audit-screens/account-approvals-1440.png) · [旧数据源浏览器](../evidence/phase11-v3-account-audit-legacy-browser.txt) · [59 项自动化](../evidence/phase11-v3-account-audit-regression.txt)

## V3 用户首次注册端

用户列表的「首次注册端」与用户详情、增长归因、审批导出使用同一规则。仅选择同一根用户下创建时间与根用户完全一致且唯一的渠道记录。后来绑定的渠道仍可从多端身份查看，首次注册端缺证据或遇到同时间多条渠道时保持未知。筛选在分页前与职业筛选同时生效。下载复用原审批和一次性授权，注册端字段沿用既有脱敏导出格式。

用户总数、正常账号、今日新增及禁用账号在同一查询快照使用首端和职业条件汇总。隔离 V3 API 验证后绑定 Web、同时间多条及仅有后绑定记录的三类情况。浏览器从 Web 空结果切到小程序，核对统计卡和用户详情中的首次注册端。[V3 API 与浏览器](../evidence/phase11-v3-registration-browser.txt) · [用户列表实物](../evidence/phase11-v3-registration-screens/users-first-registration-1440.png) · [用户详情实物](../evidence/phase11-v3-registration-screens/user-first-registration-detail-1440.png) · [59 项自动化](../evidence/phase11-v3-registration-regression.txt) · [旧数据源浏览器](../evidence/phase11-v3-registration-legacy-browser.txt)

## V3 用户操作审计

用户操作审计与用户详情审计标签共用 V3 查询。具备 `audit:view` 的角色可回读原生身份事件、允许的资料及隐私动作、已核实账户操作的关联审批单和脱敏复核员编号。变更前后只展示原生审计已记录并符合禁用或恢复转换的账户状态。资料操作通过原生日志回读动作与请求编号，保留其余字段空态。详情按根用户隔离，原始审批理由、隐私内容和凭据由源库权限隔离。

部署准备包括更新 [V3 列级授权](../../infra/postgres/v3-admin-read-grants.sql) 与 [账户复核投影](../../infra/postgres/v3-account-audit.sql)。尚未应用资料审计列级授权的源继续提供身份事件。旧复核视图仍能提供已验证的审批关联，新增状态列应用后才显示前后值。[API 与浏览器](../evidence/phase11-v3-user-audit-browser.txt) · [1280px](../evidence/phase11-v3-user-audit-screens/user-audit-evidence-1280.png) · [1440px](../evidence/phase11-v3-user-audit-screens/user-audit-evidence-1440.png)

受限运行角色下 59 项自动化通过。旧来源的用户详情、九标签与审计页面通过两个浏览器专项。[自动化](../evidence/phase11-v3-user-audit-regression.txt) · [旧来源浏览器](../evidence/phase11-v3-user-audit-legacy-browser.txt)

## V3 工作台待办

DASH-002 保留本地 Admin 审批，并加入 V3 的待处理注销、自助导出和原生账户复核。原生项目根据目标页面权限决定可见范围，详情提供来源记录的跳转。原生自助导出与 Admin 发起的导出保留独立来源。账户复核投影尚未启用时，原生安全待办显示相应的不可用状态。V3 工单仍待接入。财务投影启用后，具备月度对账页面权限的角色可读取原生财务差异。Admin 财务调整申请继续由原审批区处理。

两库分别读取只读快照，时间统一为 UTC 微秒，再按相同排序与筛选合并分页前缀。卡片分别统计两库的可见事项，列表总数保留筛选结果。隔离测试验证升降序翻页、来源筛选、旧库隔离、客服权限与来源跳转。020 候选库中，已进入冷静期的注销退出待办。[接口与浏览器](../evidence/phase11-v3-dashboard-browser.txt) · [020 候选复测](../evidence/phase11-v3-dashboard-020.txt)

1280×900 与 1440×900 验证了原生事项详情及来源页跳转。受限角色下 59 项自动化、旧来源布局和双人复核专项通过。原型提及的 SLA 优先级仍待接入，当前默认使用记录时间。[1280px](../evidence/phase11-v3-dashboard-screens/dashboard-native-task-1280.png) · [1440px](../evidence/phase11-v3-dashboard-screens/dashboard-native-task-1440.png) · [自动化](../evidence/phase11-v3-dashboard-regression.txt) · [旧来源浏览器](../evidence/phase11-v3-dashboard-legacy-browser.txt)

## V3 总览指标与趋势

DASH-001 在 V3 只读快照中统计注册根用户、会话签发去重活跃、档期创建、待处理商务跟进和各端绑定人数。日界使用上海自然日。会话签发视为活跃信号，同一用户多次签发在统计周期内去重。近七日新增、活跃与档期趋势按实际记录补齐日期。具备 `finance:view` 的角色可查看原结算口径的人民币报价、实际到账和待收款。工单维持数据源未接入状态。工作台文案说明实际默认的提交时间排序，SLA 优先级仍待来源核验。

019 与 020 候选演练验证同一账号重复签发后的活跃去重、实际档期与跟进计数、跨币种金额范围以及客服屏蔽财务金额。原生浏览器在两档宽度切换趋势指标。旧数据源的总览、待办和受限角色用例同步回归。[019 接口与浏览器](../evidence/phase11-v3-overview-browser.txt) · [020 候选](../evidence/phase11-v3-overview-020.txt) · [1280px](../evidence/phase11-v3-overview-screens/dashboard-native-overview-1280.png) · [1440px](../evidence/phase11-v3-overview-screens/dashboard-native-overview-1440.png) · [自动化](../evidence/phase11-v3-overview-regression.txt) · [旧来源浏览器](../evidence/phase11-v3-overview-legacy-browser.txt)

## V3 原生对账差异

财务待办和月度对账读取同一只读投影。它按用户、发款方、币种和用户时区的自然月保留最新申报，而且该组必须仍有未取消档期。申报金额、账实差额和已入账金额分别展示。已收齐的分组仍可存在原生差异，V3 当前缺少独立销项流程。原始申报、账务流水和已确认快照从源表按原规则保留。

从待办进入月度对账，再用实际差异 ID 查看对应结算组。查询仅返回该组内档期。历史差异被新申报取代或分组已取消时，旧链接要求返回刷新。账务原表权限沿用原配置，候选脚本只开放投影的查询权限。停用脚本撤销访问，保留源申报和快照。[财务投影](../../infra/postgres/v3-reconciliation-differences.sql) · [停用脚本](../../infra/postgres/v3-reconciliation-differences-disable.sql)

在 V3 019 与 020 候选库分别实测原生申报，再核对小程序预览与 Admin 的实际差额。零余额时仍显示待核对，取消最后一个在用档期后退出待办。财务角色可打开精确结算组，客服直达返回 403。已替代的申报和已确认快照在查询和停用投影后保持原样。[019 API 与浏览器](../evidence/phase11-v3-differences-browser.txt) · [020 候选复测](../evidence/phase11-v3-differences-020.txt) · [1280px](../evidence/phase11-v3-differences-screens/finance-native-difference-1280.png) · [1440px](../evidence/phase11-v3-differences-screens/finance-native-difference-1440.png) · [59 项自动化](../evidence/phase11-v3-differences-regression.txt) · [旧来源浏览器](../evidence/phase11-v3-differences-legacy-browser.txt)

## V3 注销申请预检

USER-007 从 V3 的 `privacy_requests` 读取原始申请和账户状态。队列和详情在同一只读快照内核查在途档期、未定价或余额未归零的结算、待审调整及当前对账差额。差额以用户、发款方或档期、币种和用户时区下的月份匹配当前在用的对账分组。已结清历史快照和已取消档期的报价无需按未结应收处理。待审调整单独计数。复用原有筛选卡展示存在实时阻塞的待初审申请，申请阶段沿用 V3 原值。

### V3 020 候选冷静期回读

在 V3 020 候选库显式安装只读投影后，USER-007 关联独立的批准决定、成功审计、原生 `deletion_cooling` 事件和该申请的冷静期截止时间。只有匹配的原生执行记录和正在注销的账户进入冷静期筛选。截止时间由 V3 保存，Admin 回读并统一为 UTC 毫秒格式。冷静期届满只显示现有业务状态，注销完结仍需原生流程。

投影提供确认凭据、合同核查凭据和申请前自助导出完成记录的存在状态。证据原始引用和复核正文由源库权限隔离。撤销投影查询权限后，Admin 回到 019 的预检行为，保留原生冷静期记录。部署 SQL 适用于获准的候选库，由数据库负责人在核验 V3 020 结构与流程后应用。[候选视图](../../infra/postgres/v3-privacy-evidence.sql) · [停用脚本](../../infra/postgres/v3-privacy-evidence-disable.sql)

候选演练固定 `e5a270a` 中的 01–19 迁移和本机 020 SQL、编译模块副本，摘要记在日志中。隔离用户通过原生接口提交注销。原生 API 拒绝缺证据和同一人复核，独立审核产生冷静期与会话失效；Admin 回读同一个截止时间。另一个仅有批准状态和日期的测试申请因缺执行回执留在原状态。完成的导出与确认、合同核查凭据由测试夹具准备。真实用户核验、合同核查来源、自助数据交付、冷静期撤回和到期作业继续待验。[V3 候选证据](../evidence/phase11-v3-020-privacy-browser.txt) · [V3 019 回归](../evidence/phase11-v3-020-privacy-019.txt)

两档候选浏览器在实际页面筛出已执行的冷静期记录，详情同时显示留存的用户确认和待提供的独立身份核验。旧数据源的原型布局和既有注销流程也已复测。[1280px](../evidence/phase11-v3-020-privacy-screens/deletion-cooling-1280.png) · [1440px](../evidence/phase11-v3-020-privacy-screens/deletion-cooling-1440.png) · [旧来源浏览器](../evidence/phase11-v3-020-privacy-legacy-browser.txt) · [受限角色自动化](../evidence/phase11-v3-020-privacy-regression.txt)

用户端原生接口确认的是提交申请，数据库目前缺少绑定具体申请的独立身份核验和风险确认记录。已验证登录身份和已有导出记录都不能替代该证据。合同台账也待接入。Admin 在这些证据缺失时保留待初审、停用冷静期筛选，拒绝直接发起 V3 注销复核。现有 Admin 脱敏导出仍是管理员下载，用户自助导出完成记录另从 V3 读取。

启用新版预检前，候选环境需应用更新的 V3 列级授权。新增授权范围仅包含结算分组与待审计数、差额归属与账期字段。原生业务表、冷静期状态和历史财务保持由 V3 体系负责。完整链路仍需用户侧产生可独立验证的申请证据，并接通审批后冷静期、撤回和到期处理。[列级授权](../../infra/postgres/v3-admin-read-grants.sql)

在应用至 V3 第 16 份迁移的临时数据库验证两份真实 API 提交的申请。一份存在未定价档期、未结余额和活跃差额。另一份只有已结清快照与已取消档期，业务计数归零。待审调整计数使用临时库中的未审批测试记录。隐私审核员在浏览器验证筛选与详情，两份申请均因缺少用户二次确认无法发起复核。Admin 自动化回归 58 项通过。[联调输出](../evidence/phase11-v3-deletion.txt) · [实际抽屉](../evidence/phase11-v3-deletion-screens/deletion-preflight-1440.png) · [自动化回归](../evidence/phase11-v3-deletion-regression.txt)

默认模式 2 个浏览器专项通过，验证旧版已核验申请仍可经独立复核进入冷静期，并复测 USER-007 两档原型布局。[默认模式](../evidence/phase11-v3-deletion-default-browser.txt) · [原型对照](../evidence/phase11-v3-deletion-visual.json)

## V3 财务调整复核

候选 Admin 的 `ADMIN_V3_FINANCE_DATABASE_URL` 使用独立财务操作角色。现有结算页发起调整，待办由另一位管理员复核，财务调整审计按当前业务源展示。DBA 通过 `cdq_admin_finance.actors` 将已核验的 Admin 管理员 UUID 关联到独立的 V3 管理员 UUID。V3 原生操作会分别检查两人的在职状态、角色及财务权限。Admin 继续要求本身的 RBAC、近期 MFA 与双人复核。

税费与佣金走扣减，加班补差走增加。提交时保存币种、预览金额和账务版本，版本覆盖结算事实、关联收款及冲正、调整与审批关联。通过时复用 V3 按用户的财务事务锁，重新校验版本和余额边界。V3 原生审批、调整、审批关联及审计在同一事务追加，结算视图按 V3 原有规则更新。历史流水、收款及已冻结的月度快照保留原记录。

V3 回执按 Admin 审批编号唯一保存。若 V3 提交后 Admin 审计失败，使用原审批人和原决议重新提交可补齐审计。相反决议会被拒绝。既有 V3 审批触发器沿用原规则，调用在受控的 PostgreSQL 搜索路径内执行，公共业务 schema 创建权限须归于可信所有者。[PostgreSQL 安全函数说明](https://www.postgresql.org/docs/16/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY) · [事务锁说明](https://www.postgresql.org/docs/16/explicit-locking.html#ADVISORY-LOCKS)

候选部署使用 [财务命令 SQL](../../infra/postgres/v3-finance-bridge.sql) 和单独的操作角色。移除财务连接并执行 [停用授权脚本](../../infra/postgres/v3-finance-bridge-disable.sql) 可关闭调整命令，已有业务调整及审计继续保留。V3 的用户对账差额申报和现有月度快照回读沿用各自接口。用户注销和权威环境验收仍待接通。

本轮在临时数据库应用 V3 至第 16 份迁移，使用两个独立浏览器账号和原生网关验收。USD 待收经佣金扣减由 55.78 降为 50.00，经加班补差升为 52.25，另一次浏览器发起的税费扣减后归到 50.00。复测未映射管理员、自己审批、错误类型、超额扣减、收款变化、拒绝、权限漂移、跨源复核和审计回滚重试。既有流水和月结快照仍保留原结果。日志中的查询错误为临时库内主动注入的故障。[实测日志](../evidence/phase11-v3-finance.txt) · [复核截图](../evidence/phase11-v3-finance-screens/finance-review-1440.png) · [结算回读](../evidence/phase11-v3-finance-screens/finance-adjusted-1440.png)

默认模式通过 58 项自动化与 2 项浏览器专项。FIN-004 与 FIN-006 在两档视口通过布局门禁。[自动化](../evidence/phase11-v3-finance-regression.txt) · [默认模式浏览器](../evidence/phase11-v3-finance-default-browser.txt) · [四组原型对照](../evidence/phase11-v3-finance-visual.json)

## Admin 发起 V3 月结

启用月结命令后，Admin 结算管理仍从当前选中档期发起申请。当场填入真实发款方编号和账期，服务端核验选中的是同一用户、发款方、币种与账期的完整 V3 对账分组。无客户的档期以自身编号作为发款方标识。自然月按用户资料中的时区确定。未定价、待审调整、差额或异常余额会阻止发起或执行。

月结与差额调整共用已核验的 V3 管理员映射，要求两名操作者持财务审批权限。复核取得 V3 原生按用户的事务锁，并重新计算账务组、收款标识与版本。生成的表头和明细采用 V3 原生结构，使用相同的内容版本和唯一键。原先已经存在的 V3 快照可在复核中被引用。向 Admin 回执写入失败时，原决议可重试并补记同一结果。

[月结权限脚本](../../infra/postgres/v3-monthly-bridge.sql) 在财务桥之后一次安装，沿用财务连接与独立执行角色。月结可通过[单独停用脚本](../../infra/postgres/v3-monthly-bridge-disable.sql)撤销权限，重启 Admin 后按剩余授权提供相应入口。生成的快照按现有归档与审计规则保留。对接目标需核对 V3 会话时区、用户账期时区、版本输入和双端读取结果。[PostgreSQL JSON 构造](https://www.postgresql.org/docs/16/functions-json.html) · [事务隔离](https://www.postgresql.org/docs/16/transaction-iso.html)

隔离 V3 应用至第 17 份迁移后，原生 API 与 Admin 对同一完整 USD 分组计算出相同版本。北京时间 2 月 1 日凌晨的档期归入 2 月，即便其 UTC 日期仍为 1 月。Admin 生成的快照可由用户在原生接口再次确认并返回原编号。Admin 复核也复用了已有的原生快照。再次从浏览器提交时，已批准的新版本由 V3 用户历史和 Admin 月结列表共同读到 USD 70.00 待收。测试验证部分档期、混币种、差额、未定价、收款后旧审批和本人审批均受阻。日志中的数据库错误来自主动注入的审计及权限故障。[联调日志](../evidence/phase11-v3-monthly.txt) · [复核截图](../evidence/phase11-v3-monthly-screens/monthly-review-1440.png) · [对账单截图](../evidence/phase11-v3-monthly-screens/monthly-approved-1440.png)

默认模式通过 58 项自动化与 2 项浏览器专项，FIN-004、FIN-005 均通过两档视口布局门禁。[自动化](../evidence/phase11-v3-monthly-regression.txt) · [默认模式浏览器](../evidence/phase11-v3-monthly-default-browser.txt) · [原型对照](../evidence/phase11-v3-monthly-visual.json)
