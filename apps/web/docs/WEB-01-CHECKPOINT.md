# WEB-01 · 个人工作台与账单导出

## 目标和断点

原始目标为补齐个人 Web 工作台，优先按移动端 04-10 流程实现日期和业务筛选、条数和收支预览、Excel / CSV 下载。继续完成隔离 User API 联调、独立 QA、静态候选、线上旧版回退点和上线复测方案。项目总控和 55 路由约束见移动端 V3 项目。此 Web 工作台保留现有静态 HTML/JS 架构。

| 项目 | 状态 | 验证范围 |
| --- | --- | --- |
| 账单导出、核心工作台、个人 ZIP | verified | 隔离 Chromium、真实 NestJS User API、导出 worker 和一次性 PostgreSQL |
| 独立 QA | verified | 浏览器受控响应、Web 契约夹具和真实后端账单专项分别执行 |
| 可发布静态制品与回退点 | verified | 同一份 Web 源码校验，线上旧静态文件仅 HTTP 读取 |
| 生产发布与上线复测 | pending | 待用户批准。生产授权账号、写入、下载与三端互读均为 `not_run` |
| 双视口视觉巡检 | verified | 已截图并复核 10 页。其余 9 页中 8 页有可比移动原稿，工作概览无一对一对应 |
| 正式产品验收 | pending | 人工视觉签收、第三方 OAuth 和短信投递为 `not_run` |

## 实现与接口

工作台入口 `/workspace/#export`，并保留财务页和顶部入口。工作台涉及 `workspace/index.html`、`src/styles.css`、`src/api-client.js`、`src/workspace-entry.js`、`src/app.js` 和 `src/app-{account,core,crm,finance,schedule}.js`。本轮修复筛选预览与导航迟到响应、401 自动重试幂等键、文件类型检查与移动侧栏。历史 JSON 数据仍留在旧浏览器存储键。新站暂时没有迁移或旧备份入口。

调用以下真实接口时使用现有 Bearer 会话。写请求携带原 UUID 幂等键，后端以会话归属定位数据。

| 接口（相对 `/api/v1/client`） | 数据和错误 | 验证 |
| --- | --- | --- |
| GET `/accounting/transactions` | 日期、收支类型、币种、分类、档期和分页。返回条数、按币种区分的十进制收支和明细 | 真实隔离 API，验证收入过滤 |
| POST `/accounting/exports` | 沿用预览筛选，加 `csv` 或 `xlsx`。返回 UUID、格式和任务状态 | 真实隔离 API |
| GET `/accounting/exports/:id` 与 GET `/accounting/exports/:id/file` | 状态、有效期和条数。文件返回其 MIME 和附件名。非本人 404，未就绪 409，过期 410 | 真实隔离 API，验证实际文件内容、重下、跨用户拒绝和过期 |
| POST `/privacy/requests` 与 POST `/privacy/exports/:id/grant` | 个人数据包需双人审批。批准后签发一次性下载授权，未批准或已领取为 409 | 真实隔离 API，审批记录直接造在临时库。Admin 审批界面为 `not_run` |
| GET `/privacy/exports/:id/file` | 携带服务端短期 `X-Export-Token`，返回 ZIP，领取后完成申请 | 真实隔离 API，解析 ZIP 中 JSON 和档期 CSV |

账单档期下拉独立分页读取，验证 101 条档期的选项及筛选。其他业务全量列表巡检和多币种月报 UI 验收为 `not_run`。

## 可复跑证据

在云端仓库根目录运行。隔离源自本地 User API 源码快照，提交基线为 `aec1f3f55e1d9274bb6c49060d160abd609c6e67`，包含快照时的本地修改。快照迁移上限 037。线上 038 由 API-01 负责对齐。迁移应用于每次生成的 loopback 临时库。

```sh
export CDQ_WEB_QA_USER_API="$PWD/.audit/web-01-api.N3zTpK/user-api"
export CDQ_WEB_QA_PLAYWRIGHT="/Volumes/品牌屋/存档期-web端/cundangqi/package.json"
export CDQ_WEB_QA_EVIDENCE="$PWD/.audit/web-01-evidence"
node --test tests/web-workspace-isolated.test.mjs
node --test tests/web-workspace-parity.test.mjs
node .audit/web-01-evidence/independent-qa-browser.cjs
```

- Chromium 走真实 Web 登录页、验证码签发和核验、令牌轮换、退出和会话拦截。短信投递函数替换为进程内收集，外部短信投递为 `not_run`。
- 浏览器通过本地同源转发连接真实 User API。创建档期、读取日历、创建及完成待办、录入收入支出、浏览器下载 Excel 双表与 CSV、重下、下载个人 ZIP。验证第二用户的档期和待办隔离、他人账单不可查询或下载，以及已过期文件返回 410。
- `isolated-e2e-release-unconfigured.txt` 对应未配置 `ADMIN_RELEASE_DATABASE_URL`、业务发布门禁未启用的首次隔离库，`release-config` 返回 503，工作台按既有降级路径运行。后续启动同临时 PostgreSQL 实例中的独立发布库，应用真实 Admin 00–10 迁移，并启用 `RELEASE_ENFORCE_BUSINESS_REQUESTS=1`。浏览器验证当前 Web 版本 1.0.0 获 200 且进入工作台，临时提高最低版本到 1.1.0 后显示升级提示，复原后刷新重新进入。前端先读取可鉴权的发布配置，让服务端版本门禁拒绝 `/auth/me` 前显示对应页面。生产发布配置门禁和独立维护窗口交互为 `not_run`。
- 十个工作台页面在 1440×900 和 390×844 分别经过导航。核心交互的断言见 `tests/web-workspace-isolated.test.mjs`。API 快照运行 `pnpm build` 6/6、`pnpm typecheck` 10/10 和 `pnpm lint`，均退出 0。Web 沿用静态发布，检查方式为逐个 `node --check`、`git diff --check` 及两类浏览器测试。
- 完整浏览器输出、独立 QA 命令和结果、桌面/窄屏截图在 `.audit/web-01-evidence/`。原始 04-10 重新以 390×844 渲染，保留 `reference-04-10.png`。原型为移动单栏、底部固定操作，Web 保留工作台导航并在窄屏堆叠，增加筛选和会话下载记录。复核发现窄屏侧栏文字挤压及空表裁切，已修复并重拍。
- 最终用例对收入和支出同时断言 API 200、录入弹窗关闭及流水回显。此前有一轮收入未回显，未能从当轮日志判定原因，保留 `isolated-e2e-intermittent.txt`。另一次在同 IP 快速连续请求后触发 429，原步骤仅验证本机清除会话。最终用例在限流窗口重置后要求退出接口 200，并验证旧会话重新访问返回 401。
- 最终 `isolated-e2e-release-config.txt` 退出 0，5 通过、0 失败、0 跳过，耗时 93.624 秒。独立浏览器夹具 4 项通过，Web 契约 2/2，独立后端账单专项 8/8。

## 候选、回退和上线复测

制品和文件摘要位于 `.audit/web-01-release/`。候选包 `web-01-candidate.tar.gz` 含 10 个文件，合并到实际静态挂载根目录使用。覆盖线上工作台 HTML、样式、共享 API 客户端、启动入口及编排脚本 5 个文件，新增 5 个业务模块。官网、登录页、账号登录脚本、素材、Admin 与 User API 均在清单外。共用的 API 客户端也被登录页加载，因此上线后必须同时复测登录。

`packages.sha256` 校验候选与回退包，`candidate.sha256` 和 `rollback.sha256` 校验各自文件内容，`api-snapshot.sha256` 和 `release-schema.sha256` 标识隔离验证时的 API 源码及配置库迁移。

只读获取 `https://todo.supdance.com/workspace/` 与旧 JS/CSS，保存为 `web-01-rollback.tar.gz`。旧 HTML 使用旧入口，五个新模块均返回 404，记录在 `absent-on-baseline.txt`。部署时再次核对挂载、静态文件和 `rollback.sha256`。如线上已变化，先捕获新旧版回退点并重新比对。变更按共享工作区中的并行官网和登录发布逐项核对。

经批准后，先确认候选客户端版本 1.0.0 满足线上 Admin 登记的最低版本，并核对维护状态。备份实际挂载中的这五个旧文件。在临时目录核对候选哈希，先放齐模块和样式，最后切换 `workspace/index.html`。验证公开官网、登录页、游客重定向、工作台加载的带版本脚本、桌面和手机。随后使用获准的账号验证资料、档期、待办、财务只读与实际 CSV/XLSX 下载，核对附件头、有效期、文件内容与跨账号拒绝。真实写入和隐私审批按授权范围执行。

一旦核心登录、资源加载、账单内容或权限异常，先恢复旧 `workspace/index.html`，再恢复旧版其他四个文件，复核 `rollback.sha256` 与生产入口。额外 5 个模块可保留为未引用文件，清理仅在授权时按新增文件清单执行。

下一步为用户批准独立 Web 静态发布，随后按以上顺序复测。当前未提交 Git。

## 恢复点 · 双视口巡检

[双视口差异与收入回归](WEB-01-VISUAL-REVIEW.md) 记录 10 页桌面和窄屏对照、权威移动原稿与历史 Web 初版的适用边界。提醒中心存在可复现的窄屏双栏挤压，现已在 r2 改为单栏排列，桌面保持两栏，同一通知列表避免横向裁切。真实隔离 API 已验证单条已读，独立 QA 已复核 r1 与 r2 截图。

此前收入不回显未复现。使用原冻结候选完成六轮双标签并发，12 个提交、即时回显和双标签再次读回全部成功。原日志缺少该次写请求回执，因此保留风险，不判断原因为后端或测试。

r1 文件及 SHA 保留在 `.audit/web-01-release/`。r2 文件、SHA 和仅四个文件变化的差异位于 `.audit/web-01-release-r2/`。r2 隔离完整端到端 5/5、双视口 3/3、Web 契约 2/2、独立竞态 4/4。批准发布时使用该次复测通过的 r2 包，回退继续使用原线上版归档。
