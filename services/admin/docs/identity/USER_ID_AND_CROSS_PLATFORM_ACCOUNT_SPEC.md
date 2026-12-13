# 存档期｜统一用户 ID 与多端账户体系 V1.0

## 1. 核心设计

采用：**一个根用户 + 多个平台账户 + 多个登录身份 + 多台设备/会话**。

- `user_id`：数据库内部 UUID 主键，永不向普通用户展示。
- `root_code`：8 位随机大写字母/数字，例如 `R8K2M9Q7`。用户根编号，创建后永久不变；不用于登录、不作为数据库主键、不向用户端展示。
- `channel_account_code`：各渠道独立生成的随机编号，带前缀。
- `identity credential`：真正用于证明登录身份的凭证，如手机号、微信 OpenID、Apple subject、Google subject。
- `installation/session`：设备安装实例和登录会话，不等同于账户。

8 位随机码必须使用密码学安全随机数生成器，数据库设唯一约束；碰撞则重新生成。根 ID 和渠道 ID 都不是安全凭证，不能凭 ID 查询用户隐私。

## 2. 渠道前缀

| 客户端 | channel_code | 平台账户 ID 示例 |
|---|---|---|
| 微信小程序 | `wechat_miniprogram` | `wx_A7K2M9QX` |
| iPhone/iOS App | `ios` | `apple_B8D4M2XP` |
| Android App | `android` | `android_C9K5P3WX` |
| Web 用户端 | `web` | `web_D6M2Q8ZA` |

后缀为独立随机 8 位字母数字，不复用 root_code。

注意：`apple_` 是 iOS 客户端渠道前缀，不代表用户一定使用 Apple ID 登录。用户在 iOS App 可使用手机号或 Apple 登录；Android 同理。渠道标识和登录身份必须分开保存。

## 3. 手机号作为统一账号

- 手机号是主要跨端登录账号。
- 必须通过短信 OTP 或微信官方手机号授权等可信方式验证后，才可绑定。
- 微信小程序首次注册允许跳过手机号，先用微信身份创建账户。
- 后续可在个人中心补绑手机号。
- 一个已验证手机号原则上只能绑定一个有效 `user_id`。
- iOS、Android、Web 输入已验证手机号并通过 OTP 后，服务端查找原手机号身份，登录原 `user_id`，不创建新用户。
- 同一个用户在新平台首次登录时，只创建新的平台账户 ID 和设备会话，不创建新的根用户。
- 用户端永远不显示 root_code、channel_account_code 和内部 UUID。

重要：App 不能仅凭“手机上安装了微信”或用户声称微信绑定了某号码，就自动识别微信手机号。用户必须通过微信官方授权或短信 OTP 证明号码控制权。

## 4. 注册和登录流程

### A. 微信小程序首次注册
1. 用户点击微信登录。
2. 小程序调用 `wx.login()` 获取临时 code。
3. 服务端调用微信官方接口换取可信 OpenID（UnionID 仅在符合微信开放平台条件时使用）。
4. 查询 `provider + provider_subject`。
5. 已存在则登录原用户；不存在则创建 `users`、root_code、`wx_` 平台账户和微信身份凭证。
6. 手机号允许跳过。
7. 返回服务端自有 token。

### B. 微信后续绑定手机号
1. 用户在已登录状态下主动选择绑定手机号。
2. 通过微信手机号授权或短信 OTP 验证。
3. 服务端规范化号码为 E.164，检查是否已绑定其他用户。
4. 未被占用则绑定到当前 `user_id`。
5. 已被其他用户占用则进入身份冲突处理，不能覆盖或自动合并。
6. 记录验证方式、绑定时间和审计事件。

### C. iOS/Android/Web 使用手机号登录
1. 输入手机号并获取 OTP。
2. 服务端校验验证码、有效期、次数和限流。
3. 将号码规范化为 E.164，计算 HMAC lookup hash。
4. 找到已验证手机号身份则登录其 `user_id`。
5. 找不到则按当前渠道创建新用户、root_code、渠道账户和手机号身份。
6. 创建 installation/session。
7. 返回统一 API token。

### D. 微信用户未绑定手机号，后来使用 App
若 App 输入的手机号尚未绑定到原微信用户，则不能猜测两者是同一人。可选路径：
- 用户先回到微信小程序，通过官方手机号授权/OTP 绑定；之后 App 用该号码登录原账户。
- 用户分别验证两个账户后，走明确授权的账号合并流程。
不得凭昵称、头像、设备、IP、姓名或未经验证的号码自动合并。

## 5. 身份提供方与渠道的区别

| 字段 | 示例 | 意义 |
|---|---|---|
| channel_code | `ios` | 从哪个客户端进入 |
| channel_account_code | `apple_B8D4M2XP` | 该用户在该渠道的账户编号 |
| provider | `phone` | 用什么凭证登录 |
| provider_subject | 加密/脱敏后的身份主体 | 第三方或手机号对应的唯一身份 |

例：用户在 iPhone App 输入手机号登录：
- channel_code = `ios`
- channel_account_code = `apple_XXXXXXXX`
- provider = `phone`

Apple 登录则 provider 为 `apple`，subject 使用 Apple 官方 subject，不用邮箱作为唯一合并依据。

## 6. 手机号安全与变更

- 手机号加密保存。
- 使用服务端密钥 HMAC 生成 lookup hash，用于唯一查询；不要用普通无密钥 SHA 哈希存手机号。
- OTP 不存明文，设置有效期、错误次数、发送频率和防刷。
- 号码变更必须验证新号码；可用时同时验证旧号码，或走增强恢复流程。
- 新号码已绑定其他账户时进入冲突处理。
- 手机号可能被运营商回收，短信验证只证明当前控制号码，不一定证明历史账户所有权；高价值财务/合同/敏感资料账户应增加恢复验证。
- 绑定、解绑、换号、合并均写入审计。

## 7. 身份合并规则

合并必须：
1. 用户登录其中一个账户。
2. 独立验证另一个账户。
3. 用户明确确认合并。
4. 服务端生成合并影响预览。
5. 检查档期、客户、待办、财务、对账、职业资料冲突。
6. 记录源账户、目标账户、审批、快照和审计。
7. 保留源账户历史映射，不复用旧 root_code。

禁止仅凭相同邮箱、手机号文本、昵称、头像自动合并。财务流水不得静默覆盖或删除。

建议 users 增加 `canonical_user_id` / `merged_into_user_id`，保留历史映射。

## 8. 状态定义

用户状态：`active`、`restricted`、`suspended`、`deletion_pending`、`deleted`。

平台账户状态：`active`、`unlinked`、`revoked`、`disabled`。

身份凭证状态：`pending_verification`、`verified`、`revoked`、`conflict`。

会话状态：`active`、`expired`、`revoked`。

解绑平台身份不等于注销根用户；撤销一个 session 不等于禁用账户。

## 9. 数据库建议

### users
- `id UUID PRIMARY KEY`
- `root_code CHAR(8) UNIQUE NOT NULL`
- `canonical_user_id UUID NULL`
- `account_status`
- `first_registered_channel`
- `created_at`, `updated_at`, `deleted_at`

### user_channel_accounts
- `id UUID PRIMARY KEY`
- `user_id UUID NOT NULL`
- `channel_code`
- `channel_account_code UNIQUE`
- `app_key`
- `status`
- `first_registered_at`, `last_login_at`
- 建议唯一约束：`(user_id, channel_code, app_key)`

### user_identity_credentials
- `id UUID PRIMARY KEY`
- `user_id`
- `provider`
- `provider_subject`
- `identifier_encrypted`
- `identifier_lookup_hash`
- `verified_at`
- `status`
- `created_at`, `last_used_at`, `revoked_at`
- 唯一约束：`(provider, provider_subject)`
- 已验证有效手机号 lookup hash 需全局唯一；撤销记录不能阻止号码经验证后重新绑定。

### user_installations
- `id`, `user_id`, `channel_account_id`
- `installation_id_hash`
- `device_name`, `os_name`, `app_version`
- `first_seen_at`, `last_seen_at`, `status`

### user_sessions
- `id`, `user_id`, `channel_account_id`, `installation_id`
- `refresh_token_hash`
- `ip_hash` / 加密 IP、`user_agent`
- `created_at`, `last_seen_at`, `expires_at`, `revoked_at`

### user_identity_events
- `id`, `user_id`, `event_type`, `provider`, `channel_code`
- `before_snapshot`, `after_snapshot`, `reason`
- `actor_type`, `actor_id`, `created_at`

### user_merge_records
- `id`, `source_user_id`, `target_user_id`
- `status`, `verified_at`, `approved_at`, `merged_at`
- `merge_snapshot`, `created_at`

## 10. Admin 用户管理 UI 改造要求

在现有 Admin 用户管理内实现，不重做全局框架，不增加一级导航，不改变 UM-002 的九个 Tab 顺序。

### UM-001 用户列表
增加可配置列：
- Root User ID
- 首次注册渠道
- 已绑定平台数
- 手机号绑定状态
- 最近登录平台
- 账户状态

搜索支持 root_code、channel_account_code、内部 UUID、高权限下的手机号安全匹配。完整手机号和第三方 subject 默认脱敏。

### UM-002 顶部用户摘要
保留现有头像、昵称、艺名、状态、注册时间、最近活跃和操作按钮。
补充：
- Root User ID（后台内部显示）
- 首次注册渠道
- 已关联平台数
- 手机号绑定状态和脱敏号码
- 内部 UUID 默认折叠，仅授权角色可查看

### UM-002-T01 基本资料
在原 Tab 内容区域增加“账户身份摘要”：
- Root User ID
- 首次注册渠道/时间
- 手机号绑定状态
- 已验证手机号（脱敏）
- 登录身份数量
- 已绑定平台数量
- 最近登录平台
- 手机号绑定历史入口
- 手机号变更核验入口

### UM-002-T02 多端身份
四个平台账户卡片：
- 微信：`wx_XXXXXXXX`
- iOS：`apple_XXXXXXXX`
- Android：`android_XXXXXXXX`
- Web：`web_XXXXXXXX`

每张卡片显示平台账户 ID、状态、首次关联时间、最近登录、设备数量、绑定的凭证类型。

下方凭证表：provider、脱敏身份标识、验证状态、绑定时间、最近使用、操作。

下方身份事件时间线：根用户创建、渠道账户创建、手机号绑定/变更、跨端关联、解绑、合并。

### UM-002-T03 登录设备
区分平台账户、设备安装实例和 session。
显示平台、设备、OS、App 版本、登录时间、最近活动、会话状态。
撤销 session 只撤销会话，不删除平台账户和身份凭证。

### 账户安全/数据请求
展示手机号变更、身份绑定/解绑、OTP 风险、账号合并、异常登录、会话撤销、注销和导出记录。

所有绑定/解绑/换号/合并使用当前详情页内弹窗或抽屉，不额外创建独立 ID 管理产品页面。高风险操作必须有二次验证、原因和审计。

## 11. UI 专用增量提示词

请基于现有存档期 Admin 用户管理设计，只修改用户列表和用户详情相关内容，不重做左侧导航、顶部栏和其他管理模块。

1. 用户列表增加 Root ID、注册渠道、已绑定平台数、手机号状态和最近登录平台。
2. 用户详情顶部增加 Root ID、首次注册渠道、关联平台数、手机号验证状态。
3. 基本资料 Tab 增加账户身份摘要。
4. 多端身份 Tab 展示 wx_/apple_/android_/web_ 四种渠道账户 ID、凭证类型和绑定历史。
5. 登录设备 Tab 区分平台账户、设备安装实例和 session。
6. 绑定、解绑、手机号变更、合并均使用当前 Tab 内弹窗/抽屉。
7. 默认脱敏手机号、OpenID、Apple subject、Google subject。
8. Root ID 只在 Admin 内部显示，用户端不显示。
9. 不改变现有九个 Tab 的顺序和命名。
10. 不生成新的一级导航或独立账户管理页面。
11. 所有状态要覆盖：已绑定、未绑定、待验证、验证失败、身份冲突、已解绑、已撤销。
12. 所有危险操作显示目标账户、影响范围、验证状态、原因和确认/取消。

## 12. 验收清单

- [ ] 微信首次注册生成唯一 root_code 和 wx_ 平台账户 ID。
- [ ] 微信用户可以跳过手机号绑定。
- [ ] 微信后续绑定手机号后，iOS 可用同一号码登录原账户。
- [ ] Android 可用同一已验证手机号登录原账户。
- [ ] Web 可用同一手机号登录原账户。
- [ ] 新平台首次登录只新增平台账户和 session，不新增根用户。
- [ ] 同一平台多设备不重复创建平台账户。
- [ ] 未验证手机号不能用于身份匹配。
- [ ] 同一手机号不能无审批绑定多个有效用户。
- [ ] 未绑定手机号的微信账户不会被猜测性合并。
- [ ] Apple/Google provider 与客户端渠道分离。
- [ ] 用户端不显示内部 ID。
- [ ] Admin 按权限查看 root_code 和平台账户 ID。
- [ ] 撤销 session 不删除身份。
- [ ] 解绑渠道不注销根用户。
- [ ] 账户合并有验证、预览、审批和审计。
- [ ] 跨端数据始终归属同一 user_id。
