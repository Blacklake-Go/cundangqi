# Phase 10 小程序与 Admin 数据库差异

2026-12-12。只读核验本机小程序预览库 model_schedule_preview（PostgreSQL 16.16）和 Admin 开发库（PostgreSQL 19.0）。读取系统目录、迁移名称及聚合计数。小程序源码在 /Volumes/品牌屋/小程序开发-todo，Git HEAD e14216a，工作树有原有改动。没有可核验的线上只读连接。

- 源实例的预览库和三个项目测试库都使用旧版 Prisma 结构。预览库有 8 份迁移，含 4 个用户、3 条微信身份、36 条会话、37 条登录记录、3 条档期、3 条待办、4 个预约页和 5 条预约请求。
- 小程序当前工作树另含新版 Nest API 和 27 表迁移 database/migrations/0001_init.sql。该 SQL 与 Admin 00 基线仅相差 pgcrypto 扩展声明和空行。现有预览库与这份源码的运行模型不同。
- Admin 开发库 00–08 的 SHA-256 与仓库文件一致。对照范围内的业务表为空。[字段、约束和索引](../evidence/phase10-postgres-catalog.json) 登记了 160 个旧字段和 158 个目标字段。[预检输出](../evidence/phase10-legacy-preflight.json) 仅保留聚合值。

## 字段与关系映射

| 目标 | 来源及字段级转换 | 核验条件 |
|---|---|---|
| users / user_profiles | User.id text 转 UUID，保留合法且不冲突的原值。nickname、avatarUrl、email 进入相应资料字段，bannedAt 用于核对禁用状态。 | 已有角色不能映射为 Admin 权限。手机号脱敏，保留验证来源。gender、city、preferences 需确认保留位置。 |
| user_channel_accounts | WechatIdentity.userId 对应所有者，channel 对应渠道，appId 对应经过配置验证的 app_key。 | 旧唯一键是 channel/appId/openId，目标唯一范围为 user_id/channel_code/app_key。不得按昵称、手机号或不带 AppID 的 OpenID 合并。 |
| user_identity_credentials | 微信主体按受验证的 provider 范围接入，标识加密，生成带密钥的查找 HMAC。 | User.phone 有可靠证明时才可标为已验证，未经核验则保留待核验状态。 |
| refresh_tokens / user_installations / user_security_events | Session 与 UserLoginLog 各保留来源。后者提供 client、device、状态和时间。 | 旧 Session 缺设备日志外键，不能按时间猜测绑定。核验令牌、签名及轮换语义，默认切换后重新登录。 |
| schedules | Schedule.userId、title、type、status、拆分日期时间。booked 初步对应 confirmed，tentative 初步对应 pending。结合 ScheduleCategory 保留用户自定义分类。 | 确认时区和区间。off、available 先审查可用性模型。缓冲、试装、附件、月结约定需保留。feeAmount 仅为报价候选。 |
| tasks | Todo.completed 和 completedAt 对应状态和完成时间。Todo.scheduleId 对应档期。现有模式没有 todos 表。 | 目标按档期 ID 与所有者复合校验。优先级 0–3 到三档枚举、循环、子任务和日期精度需保留。 |
| clients / business_followups | 无同义表。有 Schedule.clientName/clientContact 及 BookingPage/BookingRequest。请求所有者经预约页追溯。 | 由业务确认联系人和跟进语义，不能按重名客户去重或把预约一律转成跟进。 |
| transactions / payment_records | PaymentOrder 有商品类型、整数分、币种、渠道、交易号和支付时间，没有档期外键。旧档期另有 feeStatus / feeAmount / depositAmount。 | 商品订单保留原含义。只有实际到账且所有者、档期、币种和来源可核验时才能进入档期账本。状态标记和报价不能产生流水。 |
| settlements / reconciliation_statements | 旧档期记录结算模式、月份和日期，没有结算单或对账快照。 | 按所有者与档期或发款方复合约束验证。经审批从收款事实派生，不生成无来源的核销或历史快照。 |
| portfolio_assets | ModelCard.photos、videoUrl、publicVisibility 与档期附件仅提供引用。 | 目标所需对象键、大小、类型、所有者和可见性必须与存储清单核验。 |
| 审计 | 旧 AuditLog 与 UserLoginLog 保留原编号、来源、时间及脱敏差异。 | 切勿把旧 adminId 当作现有 Admin 外键或冒签历史操作者。 |

### 主键、Root User ID 与冲突

以来源命名空间和原 ID 为键建立可重放映射。预演先校验 UUID 转换、目标碰撞、所有者与复合外键。从用户到档期、待办、客户、商务、资金记录和资料逐层核对。旧 Todo.scheduleId 没有档期外键，必须显式检查归属。由现有 Domain 发号规则生成八位 root_code，保存映射并验证重试稳定。保留首次注册来源的证据，禁止以新渠道覆盖真实历史。

本次预览样本中，非 UUID 用户号、重复手机号、孤立档期与待办、待办档期错配、无效起止、需复核的档期状态、越界优先级、无可核验账本的旧支付状态、同人多微信应用绑定均为 0。另有 1 个用户没有微信身份，不能据此认定其首次注册端；2 条档期在所属用户的分类字典中没有匹配条目，应保留原类型值并待分类复核。权威库仍需复核 UUID、手机号和微信作用域冲突、时区、资金来源、多个币种、对象存储真实性与权限。无可靠映射的记录保留来源并列入待核对清单。

## 备份、切换与回退

1. 确定权威实例后，分别导出 schema、索引、版本和聚合核验结果。加密备份数据库与对象存储清单，把密钥独立托管。在另一实例恢复并验证后再申请切换。
2. 对旧 Prisma 来源，只在批准的隔离副本中重放转换与对账。先处理用户、渠道、档期、待办，再处理资金与资料。以拒收列表、归属及分币种汇总复核差异。冻结写入、校验最后增量、审批切换。现有库不重新初始化。
3. 如果权威源已应用 27 表新基线，须先核对等价的字段和约束、数据与迁移谱系，再编写单独的接入过程。在已有业务库上重复执行空库 00 基线或写入伪造摘要均不适用。
4. 切换失败先阻断新增写入，切回经过验证的上一套连接及应用；新旧增量对账后决定回放。身份和账务的不可逆转换依赖备份恢复和受控重放，现有库不得执行 drop 型 down 迁移。

## API 兼容

保留小程序的请求、字段、日期精度和授权边界，通过适配层接入统一 Domain。Admin 继续使用独立身份和 RBAC。联调同时核对业务查询的主键、数据归属、币种、空值、脱敏和旧令牌撤权。生产连通、备份恢复、写入和切换均待对应环境及明确授权。

本轮证据来自现有预览库和开发库，只执行只读事务。预检可用环境变量 CDQ_LEGACY_DATABASE_URL 注入已授权的只读连接后执行 node scripts/preflight-legacy.mjs。

## PostgreSQL 16 预演

使用本机 PostgreSQL 16.16 二进制新启独立临时实例。该实例的空库应用 00–08 成功，重复应用成功，逆序回退至 00 后重新升级成功。一个单独的业务预演库先应用小程序等价基线并写入专用测试用户，Admin 安装器拒绝重放 00，用户计数与迁移账本检查确认原业务表保留、Admin 账本未写入。[命令输出](../evidence/phase10-pg16-rehearsal.txt)。

复现命令为 node scripts/rehearse-pg16.mjs。通过 CDQ_PG16_BIN 提供 PostgreSQL 16 的 bin 目录，通过 CDQ_MINIAPP_BASELINE_SQL 提供已核对的小程序 SQL 源文件。脚本仅启动并清理新临时实例，不接收既有数据库连接。

## V3 小程序工作树核验

另定位到 `/Volumes/品牌屋/存档期-小程序(新版)/cundangqi` 的 V3 开发仓库，检查时 HEAD 为 `907b3f0`，已有其他工作改动。仓库的 `.local-test/now-pg` 由专用测试账号脚本使用。V3 README 记录的是回环临时库，未提供可核实的权威业务实例。此前的 Prisma 预览库与 27 表 Nest 演练都应保留为各自版本的证据。

`CDQ_V3_ROOT` 指向该目录后，执行 `node scripts/rehearse-v3-catalog.mjs`。同一个临时 PostgreSQL 19.0 进程内建两个数据库，各用自己的安装器。Admin 应用 10 份迁移，V3 应用 12 份，V3 重跑成功。两边安装器都拒绝在对方数据库应用基线，失败事务未留下对方版本表。只读系统目录对照含 Admin 22 个关系、247 个字段及 V3 24 个关系、212 个字段，保留迁移摘要、类型、默认值、生成表达式、外键、索引、触发器与结算视图定义。[复现脚本](../../scripts/rehearse-v3-catalog.mjs) · [字段和约束证据](../evidence/phase10-v3-catalog.json)

### V3 019 迁移谱系复核

将 V3 提交 `e5a270a` 的迁移文件固定到隔离目录后重跑目录审计。PostgreSQL 19.0 中 Admin 应用 11 份迁移，V3 应用 19 份。V3 重跑通过，两套安装器仍拒绝对方基线。只读目录覆盖 Admin 22 个关系、247 个字段，V3 24 个关系、213 个字段。V3 018 新增会话族 `family_id` 与当前会话唯一索引，019 给身份安全事件增加查询索引。V3 019 的隐私请求仍只有请求状态与时间戳，冷静期与独立申请证据仍待核验。归属映射继续使用 V3 的 `users.id` 和原生渠道绑定。权威实例、备份与批准后的切换仍待现场核对。[019 字段、摘要与约束](../evidence/phase10-v3-catalog-019.json)

| 领域 | V3 观察与适配条件 |
|---|---|
| 根用户与资料 | `users.id` 与八位 `root_code` 都有持久唯一约束，V3 `reserved_codes` 冻结编号。优先透传已有 ID；交叉源若出现 UUID 或编号碰撞，留出处和原号并人工复核。首次注册端、合并指针和注销冷静期不得根据渠道列表推造。用户资料时区在 `user_profiles.timezone`。 |
| 渠道账户 | V3 用 `(user_id,channel)` 主键与唯一 `channel_account_code`，Admin 用 UUID 行主键及 `(user_id,channel_code,app_key)` 唯一键。`wechat` 到 `wechat_miniprogram` 需绑定已确认应用；映射按根用户和渠道复合键保持稳定，多应用与解绑语义需核验。 |
| 凭证、设备和会话 | V3 `subject_hash` 和 `encrypted_subject` 保留内部作用域，`verified_at` 与 `revoked_at` 表达有效性；provider 枚举不同。V3 `user_sessions` 通过 `(installation_id,user_id)` 连接设备，同时保存访问和续期散列。网关访问及轮换均核验 `revoked_at`，可以在同一事务验证会话撤销。Admin 当前 `refresh_tokens` 的撤销路径仍仅验证旧接入。任何适配读接口都不返回散列或密文。 |
| 档期与待办 | `schedules.id`、`user_id`、`start_at/end_at` 和状态可按同一业务对象比对；V3 的 `source` 是录入方式，创建平台应继续留空。V3 `schedule_status_history` 保存完整历史区间；`todos` 有提醒选择与 `remind_at`、复合客户端及跟进外键，保留 `todo/done` 和优先级含义再映射到 Admin 的 `tasks`。 |
| 客户与跟进 | V3 客户联系人位于 `client_contacts.encrypted_contact`，保留所有者和原密钥边界。跟进使用 `client_name`、`followup_logs`；转化关联通过 V3 `schedule_drafts.followup_id` 与 `schedules.draft_id` 确认，不按姓名或报价推断。 |
| 流水与收款 | V3 的 `transactions.kind` 是收支，`transaction_reversals` 另表记录冲正；Admin 把冲正字段放在流水行。V3 收款的金额、币种、付款方式和记账时间来自带所有者、档期与收支约束的关联流水，不能拿 `payment_records.created_at` 代替发生时间。保持分币种、原记录 ID、来源和回退证据。 |
| 结算与对账 | V3 `settlement_records` 是按有效收款和已批准金额动态计算的视图，Admin 存储 `settlements` 表。应消费视图并对照计算，避免生成第二套余额。V3 快照按所有者、发款分组、自然月、币种和版本去重；发款组用客户 ID，缺客户时用档期 ID。现有 Admin `payer_id` 有独立实体，因此要保留原分组键和快照版本，不能直接套用外键。 |
| 资料与隐私 | V3 没有 `portfolio_assets`；职业资料和加密联系人也不能作为对象存储素材来源。V3 `privacy_requests` 没有 Admin 的核验、指派或冷静期字段。按源保留申请状态，核验或同意证据另查。 |

先用 V3 原生迁移和 API 在独立环境写入一份业务夹具，再用受限只读角色逐块接入 Admin Domain。单独验证渠道与会话、时间区间、领属外键、含冲正的分币种总额和对账快照。获准接入权威环境后，以单一权威账本和查询适配切换，保留上一版制品与连接配置。先完成备份恢复和总额对账，回退走应用制品及连接切换。V3 数据库上的 Admin 写入、认证和审批分别需要兼容后的事务演练及目标授权；两边已应用迁移不重放。

上述方案的只读部分已执行至 V3 第 14 份迁移。实际双端联调确认同一根用户的档期及客户关系、金融视图和不变快照。旧库哨兵从联调读取路径返回 404。目标环境及基线历史仍待实地核验。[联调记录](PHASE11_SHARED_API.md#v3-小程序端写入与-admin-回读)
