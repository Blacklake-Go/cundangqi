# Phase 9 验收断点

使用本机独立测试端口和临时 PostgreSQL 核验。截图在 .local/visual-e2e，前一轮正式证据保留。UI 路由与交互使用仓库中 57 个 HTML、设计系统及现有验收说明。

| 范围 | 本轮处理 | 后续验收 |
|---|---|---|
| USER-001/004/006、BIZ-001 | 日期按上海自然日区间交集，筛选交给 PostgreSQL 并在分页前执行。职业和档期类型来自数据库。数据请求采用原型四个入口。 | 用户列表仍缺真实实名结果，档期仍缺创建端，删除与匿名化仍无独立作业。相应入口保留不可用提示。 |
| USER-002、BIZ-002、APP-002、OPS-002、SYS-002 | 返回目标由注册表决定，父列表的筛选、关键词、页码和排序由 URL 保存，刷新详情后仍可恢复。覆盖用户九标签的浏览器回归。 | 余下详情页面的带数据专项测试继续补齐。 |
| FIN-002/003/004 | 中文款项与状态文本，十进制按原币种展示。 | 活跃的收款、跨币种与冲正视觉样本仍需扩充。不改账本。 |
| AUTH-001/002/003 | 首次全量回归出现浏览器在脚本未就绪时按默认 GET 提交的问题。测试仅使用隔离账号。修复 HTML 回退方法并在脚本接管前禁用表单。 | 回归覆盖关掉 JavaScript 的窗口，以及正常密码、TOTP、角色保护和多用户审批。 |

66 个控制台页的双视口检查覆盖壳层、页面可访问和无整页横向溢出，无法单独证明 57 份原型所有控件和状态均等价。源截图仍屏蔽演示脚本与外链，界面不填入演示交易或未验证运营指标。继续以原型逐项核对专属图表、审批抽屉、键盘操作、深色状态与角色差异。

## 本轮验证

- [完整门禁](../evidence/phase9-verify-before-focused.txt) 覆盖构建、类型检查、lint、迁移往返、48 项自动化及 8 个浏览器场景。全量视觉检查比较 57 页的 114 组画面，并检查了 66 路由共 132 个实物视口。报告数值只用来定位差异。[全量视觉记录](../evidence/phase9-visual.json)
- 在完整运行后，进一步对齐 USER-006 的原型分类标签，补上 AG-010 的统计周期与按生产调用排序的 TOP 5。最新构建的 13 项数据库专项和 4 项浏览器专项均通过，补测 USER-006、AG-010、FIN-004 各两档视口。[浏览器专项](../evidence/phase9-focused-e2e.txt) · [统计专项](../evidence/phase9-agent-analytics.txt) · [双视口结果](../evidence/phase9-visual-focused.json)
- 原型、最新页面、像素差异从左至右排列。[数据请求](../evidence/phase9-screens/ADMIN-USER-006-1440.webp) · [AI 用量](../evidence/phase9-screens/ADMIN-AG-010-1440.webp) · [档期结算](../evidence/phase9-screens/ADMIN-FIN-004-1440.webp)

### 账户安全双栏复测

USER-005 按原型保留左侧风险时间线、右侧近期禁用记录。左栏使用风险事件表，右栏只统计真实执行成功并写入审计的禁用，不把待审、拒绝、恢复或仅通过审核的条目当成执行。复核说明只向具有审计查看权限的角色返回既有审计脱敏值。客服可查看事件，处理动作仅显示给有权的安全复核角色。复测覆盖已处理状态、真实写入、客服可见范围及 1280×900、1440×900 对照。

[浏览器回归](../evidence/phase9-security-e2e.txt) · [原型对照](../evidence/phase9-security-visual.json) · [1280 已执行审计实物](../evidence/phase9-security-screens/security-reviewed-1280.png) · [1440 已执行审计实物](../evidence/phase9-security-screens/security-reviewed-1440.png)

服务端专项复测 19 项通过，包含客服直接请求处置返回 403，且成功禁用复核说明在无审计查看权限时返回空值。[权限专项](../evidence/phase9-security-scope.txt)

V3 模式沿用安全时间线和近期禁用双栏。1280px 与 1440px 均回读原生登录拦截、禁用和恢复事件，详情保留原生事件码。异地登录、失败锁定和设备拦截卡显示缺失的数据口径。[V3 实物与接口](PHASE11_SHARED_API.md#v3-账户安全时间线)

### 应用概览与详情复测

APP-001 显示最新登记和当前登记版本，区分维护状态与外部商店状态。APP-002 保留基本信息、版本信息、发布历史、配置、维护状态和功能开关六个原型标签。四个数据标签按所选应用查询最多五条最新记录，并使用原列表权限。越权的直达查询返回 403，列表链接以应用键精确过滤。没有登记的平台编号、API 端点或负责人保持空态。标签写入 URL，刷新和浏览器返回保留当前位置。

实测从概览进入 Web 应用，审批后的版本、维护公告和 25% 灰度按标签显示。刷新后保持版本标签，浏览器返回恢复前一标签。右侧列表入口继承 Web 应用筛选，产品管理员直达无权的维护预览返回 403。页眉使用当前记录的真实应用名称。本轮受限数据库角色下 55 项自动化通过，概览和详情两档视口的四组原型对照通过几何门禁，页面产品验收继续逐项处理。

[自动化](../evidence/phase9-app-details-regression.txt) · [浏览器](../evidence/phase9-app-details-browser.txt) · [原型对照](../evidence/phase9-app-details-visual.json) · [发布历史实物](../evidence/phase9-app-details-screens/app-release-1440.png) · [小程序共库回归](../evidence/phase9-app-details-shared.txt)

### 功能开关环境与灰度交互

APP-005 的环境选择通过受权限保护的数据库查询筛选，支持 DEV、STAGING、PROD 和全部。APP-002 功能开关预览的环境链接同时携带当前应用和该条规则的环境。URL 保留筛选，刷新与返回恢复范围。卡片滑杆、已生效比例和复核动作保持分开。调整会绑定当前规则版本，白名单沿用当前批准值；规则版本变化时拒绝旧申请。回滚沿用原双人审批和历史记录。开关状态由真实比例和白名单计算，原型的勾选框不会清除实际白名单。

受限数据库角色下 56 项自动化通过，验证同名规则跨应用和环境仍隔离、发起人不能自审、重复审批前的版本变化会拒绝旧申请。两个浏览器专项通过，含 APP-002 和 APP-005 两档共四组对照，以及同一个 Web / DEV 规则跨详情跳转、换环境、刷新还原、25%→100% 审批和回滚到 25%。独立小程序 API 实测审批前后配置的变化、回滚和白名单保留。

[浏览器](../evidence/phase9-rollout-browser.txt) · [自动化](../evidence/phase9-rollout-regression.txt) · [四组原型对照](../evidence/phase9-rollout-visual.json) · [实际灰度卡](../evidence/phase9-rollout-screens/app-rollout-1440.png) · [双端共库](../evidence/phase9-rollout-client.txt)

### 应用维护交互

APP-006 的 Web、iOS、Android 和小程序卡片按所选环境显示实际维护记录。申请开启、调整或结束时提交当前记录标识，并沿用已有双人复核。APP-002 维护标签显示同一数据，环境链接保留具体应用及环境。数据库追加迁移 09，保留既有记录，对维护历史拒绝更新与删除。

受限角色的 57 项自动化和两个浏览器专项通过。浏览器确认流转前后的真实状态、公告、已有会话设置、详情跳转和结束维护。APP-002、APP-006 在两档视口分别与原型做了几何门禁对照，逐控件产品验收继续进行。隔离小程序 API 实测不同环境分别生效以及结束维护后的配置回读。正式网关执行放行策略仍待联调。

[浏览器](../evidence/phase9-maintenance-browser.txt) · [自动化](../evidence/phase9-maintenance-regression.txt) · [四组原型对照](../evidence/phase9-maintenance-visual.json) · [维护实物](../evidence/phase9-maintenance-screens/app-maintenance-1440.png) · [PG16 迁移](../evidence/phase9-maintenance-pg16.txt) · [双端共库](../evidence/phase9-maintenance-client.txt)

### V3 原生会话复测

V3 原生会话接入也从 USER-004 通过真实浏览器触发并核对状态，实际网关立即拒绝两类令牌。旧网关沿用既有续期文案。[V3 会话实物](../evidence/phase11-v3-session-screens/session-revoked-1440.png)

### V3 注销申请预检

USER-007 将待初审状态与实时在途、结算、待审调整及活跃对账差额结合显示。业务/财务核查卡筛出有真实阻塞的待初审申请。冷静期筛选在 V3 缺少可核验记录时停用，合同和用户身份核验在详情中按数据来源展示。[注销预检记录](PHASE11_SHARED_API.md#v3-注销申请预检)

### V3 财务调整复核

FIN-004、DASH-002 和 FIN-006 复用原结算、待办及审计流程。浏览器双角色复测币种与调整类型、复核前后待收金额和 V3 结算回读。[复核实物](PHASE11_SHARED_API.md#v3-财务调整复核)

### Admin 发起 V3 月结复测

FIN-004 选择完整档期组并带入发款方编号和账期，DASH-002 经独立财务管理员复核后在 FIN-005 回读 V3 原始对账单。在途变化由后端拒绝旧申请。浏览器实测与 V3 用户网关读取同一组历史记录。[月结实物](PHASE11_SHARED_API.md#admin-发起-v3-月结)

### V3 灰度受众与环境复测

APP-005 按 V3 用户源和所选环境显示已批准规则。浏览器切换 DEV 与 STAGING 后核对各自比例和回滚版本。V3 用户网关继续按自身绑定的 DEV 规则返回决策。[灰度实物](../evidence/phase12-v3-release-screens/v3-release-rollout-1440.png)

### 用户增长周期与职业分布

DATA-001 恢复原型的 7、30、90 日选择、每日分端堆叠图和新注册职业分布。图表、汇总卡和渠道明细来自同一数据库快照。周期按上海自然日计算并包含今天，去重总量覆盖全部登记根用户。明细的分页、搜索和平台筛选仅作用于表格。职业按所选周期的新注册根用户及当前档案统计，多职业用户在各类别内各计一次。未匹配的自由文本归入其他职业。

旧库使用记录的首次注册渠道。V3 原生注册在同一事务建立根用户与首个平台记录。统计要求渠道记录的创建时间与根用户完全相同且唯一，否则归为未知。7 日留存按已完整经过第 7 日的用户及会话签发记录计算。获客来源、付费转化与受控报表导出待接入。导出按钮显示当前不可用状态。[V3 API 演练](../evidence/phase9-growth-v3.txt)

受限角色下实测 59 项自动化与 10 个浏览器场景通过。浏览器验证周期切换、90 日中的实际多端日统计、表格筛选和刷新后保留状态。两档视口用隔离库中的多渠道样本重新截图。1280px 的周期控件仍与原型有换行位置差异，逐控件及外部来源待产品验收。[浏览器](../evidence/phase9-growth-browser.txt) · [自动化](../evidence/phase9-growth-regression.txt) · [对照数据](../evidence/phase9-growth-visual.json) · [1280px 三联图](../evidence/phase9-growth-screens/growth-1280.webp) · [1440px 三联图](../evidence/phase9-growth-screens/growth-1440.webp)

### 用户导出流程复测

V3 联调使用 USER-001 的用户选择、DASH-002 的独立复核与 USER-010 的一次性下载。复核可见来源、人数与脱敏编号。真实下载后任务状态更新，申请人仍可查看授权期限和处理记录。过期与撤销由 Admin API 实际拒绝继续领取。[复核与下载实物](PHASE11_SHARED_API.md#v3-用户脱敏导出)

### 登录会话与撤销

USER-004 恢复原型行内撤销与页面顶部的全端操作。平台、过期与吊销状态使用真实查询。全端操作只对同一根用户可用，允许选中该用户在当前筛选下的任一会话。复核中显示操作对象与影响，API 根据八位 Root ID 定位用户，在原权限、近期 MFA、幂等和审计事务内撤销续期；同时兼容已有内部 UUID 调用。成功数取自数据库。客服能看会话与详情，两个撤销入口对其不可见，直调 API 也返回 403。

Playwright 用 Web、小程序、iOS 的隔离快照验证两视口和浏览器交互。实际有操作原因、确认、撤销和另一用户不受影响的证据。筛选区还有真实状态筛选与清除条件，数据源未提供的设备标识、登录 IP 留空；真实系统、版本和活动时间回读详见截图。原型的测试 IP 和演示表格动作继续按真实业务与权限验收。旧小程序网关的实际访问令牌仍可用至失效，页面提示的是续期撤销。

V3 模式的设备列已显示原生安装记录末六位。浏览器在两档视口核对脱敏标识与会话操作，原型对照在旧数据源同步复测。完整设备类型、系统版本、最近活动和登录 IP 待确认来源。[V3 设备证据](PHASE11_SHARED_API.md#v3-登录设备脱敏标识)

[全浏览器回归](../evidence/phase9-sessions-browser-all.txt) · [最终专项](../evidence/phase9-sessions-browser.txt) · [自动化](../evidence/phase9-sessions-regression.txt) · [原型对照](../evidence/phase9-sessions-visual.json) · [撤销后实际页面](../evidence/phase9-sessions-screens/session-revoked-1440.png) · [小程序共库实测](../evidence/phase11-sessions-client.txt)
