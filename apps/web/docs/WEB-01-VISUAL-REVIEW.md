# WEB-01 双视口视觉巡检与收入回归

## 范围与来源

用同一套隔离 User API、真实发布配置读库和一次性 PostgreSQL 启动解包后的静态候选。Chrome 视口为 1440×900 和 390×844。截图中的业务内容均为临时账号通过 API 创建。工作台 10 页每页两张截图，含账单导出复拍。候选的 10 个 HTML、CSS、JS 文件全部来自校验通过的归档，登录页及版本配置作为宿主静态文件提供。

移动参考是 V3 使用的 `stitch_cundangqi_app-ui第三稿.zip`，源归档 SHA-256 为 `f9fe9e0752f5a7d6e259a6646fb084f434ebf0e295707df26a973a21b0236cef`。独立 QA 共保存 31 张参考截图，含 13 张移动图、16 张历史 Web 八页双视口图和 2 张历史 Web 原始遮罩图。映射及摘要在 `.audit/web-01-visual/reference/`。第三稿没有独立桌面画板。01-1、05-1、05-2、05-3 共用的外链头像被 Chromium 拦截，只对照页面结构和布局。历史 Web 初版图仅供布局参考，独立 QA 记录了原始遮罩异常和抑制该遮罩的截图方法。

## 页面差异

移动稿与 Web 使用不同布局。下表登记可以逐项对照的内容和剩余差异。桌面逐像素验收和人工产品签收仍为 `not_run`。

r2 测得 20/20 视口页面无整页横向溢出，桌面十页无内部横滑表格。窄屏五页保留表格容器内横滑。提醒中心在两种宽度都无需横滑，真实提醒标题、状态、已读动作和设置控件均可见。

| Web 页面 | 参考 | 对照结果 |
| --- | --- | --- |
| 工作概览 | 无一对一移动原稿。01-1 为邻近页面，历史 Web 有概览 | 日期、待办和快捷操作可对照。Web 增加月度收支与商务汇总。窄屏摘要卡片两列，快捷操作保留 Web 布局 |
| 档期管理 | 02-1 | 两端都有档期状态和新建入口。移动原稿卡片把报价和状态置于卡内，Web 以表格显示，390px 需横滑查看右侧列 |
| 日历视图 | 03-1 | 可对照日期切换、事件和当日详情。移动稿偏周/日时间轴，Web 默认按月网格，窄屏详情位于网格下方 |
| 待办事项 | 01-2，01-1 为补充 | 状态、优先级、新建与筛选可对照。Web 将计数卡放在顶部，窄屏末列操作需横滑 |
| 商务跟进 | 01-6 | 阶段和新增入口一致。原稿以合作卡展示沟通信息，Web 用表格和跟进详情，窄屏右侧操作需横滑 |
| 客户与合作方 | 05-4 | 搜索、活跃/归档和新增入口可对照。原稿是通讯录卡片，Web 用客户表格，390px 需横滑查看右侧字段 |
| 财务记账 | 04-1、04-2 | Web 将统计卡、收支筛选和流水集中在同页，移动稿分为记账与流水。窄屏金额和操作可在表格内横滑查看 |
| 账单导出 | 04-10 | 日期、范围、Excel/CSV、预览和导出入口可对照。Web 扩展分类、币种和导出历史，窄屏操作随内容排列 |
| 提醒中心 | 01-7 | r1 在窄屏仍强制双栏，内容和按钮明显拥挤，桌面左侧表格也需横滑。r2 将通知改为同一列表，桌面为通知及设置双栏，窄屏上下排列。仍保留同页提醒设置，原稿独立提醒列表 |
| 个人中心 | 05-1、05-2、05-3 | 头像、身份、职业资料和设置入口可对照。移动版将菜单与编辑拆页，Web 用标签与同页表单，窄屏头像和表单上下排列 |

## 收入偶发不回显

旧的 `.audit/web-01-evidence/isolated-e2e-intermittent.txt` 只证明当时流水断言超时，随后弹窗遮罩仍拦住导航。该日志没有收入 POST 回执、失败码或数据库读回，不能判定当时是否写入。此前有一轮退出遇到 429，此证据与当初收入异常属于不同运行。

对原冻结 r1 候选在两个浏览器标签使用同一隔离账号，执行六轮并发提交。12 次均返回 HTTP 200，弹窗都关闭，每笔立即在提交页回显，两个标签再次读取时都获得同一组 12 个不同 ID。旧异常未复现，继续保留风险。若上线复测再次出现，先保留 POST 状态、请求 ID、Toast 和该笔流水的后续 GET，再判断是提交还是读取问题。

## 路径与命令

`.audit/web-01-visual/actual/` 为 r1 截图，`final/` 为 r2 截图，各自的 `layout.json` 记录页面宽度、内部可横滑表格和按钮容器。根目录 `income-run.txt` 保留 12 次回执追踪 ID，`visual-run.txt`、`final-visual-run.txt` 和 `final-e2e-run.txt` 保存完整输出。初次夹具因无报价档期不能关联收入，且在同文档仅更改 Hash 未触发导航，日志保留在对应 `*-initial.txt`。正式运行改用合法报价及现有导航控件。

r2 首次全量浏览器回归的四个子用例均通过，但隔离进程收尾超过 150 秒，保留为 `final-e2e-teardown-timeout.txt`，不计入发布门禁。测试夹具随后在关闭浏览器前明确断开本机静态转发连接，并记录各资源的关闭步骤。

最终 r2 全量回归退出 0，5/5 通过，耗时 69.828 秒，浏览器、User API、临时连接及 PostgreSQL 均正常退出。视觉巡检退出 0，3/3 通过并输出 20 张候选截图。Web 契约 2/2，独立浏览器竞态验证 4/4，Web JavaScript 语法检查、差异空白检查和仓库密钥扫描通过。

```sh
export CDQ_WEB_QA_USER_API="$PWD/.audit/web-01-api.N3zTpK/user-api"
export CDQ_WEB_QA_PLAYWRIGHT="/Volumes/品牌屋/存档期-web端/cundangqi/package.json"
export CDQ_WEB_QA_STATIC_CANDIDATE="$PWD/.audit/web-01-release-r2/candidate"
export CDQ_WEB_QA_EVIDENCE="$PWD/.audit/web-01-visual/final"
CDQ_WEB_QA_REVIEW=visual node --test tests/web-workspace-isolated.test.mjs
node --test tests/web-workspace-isolated.test.mjs
CDQ_WEB_QA_STATIC_CANDIDATE="$PWD/.audit/web-01-visual/candidate" \
  CDQ_WEB_QA_EVIDENCE="$PWD/.audit/web-01-visual/income" \
  CDQ_WEB_QA_REVIEW=income node --test tests/web-workspace-isolated.test.mjs
node --test tests/web-workspace-parity.test.mjs
```

原候选和回退包 SHA-256 保存在 `.audit/web-01-release/packages.sha256`。新候选保存在 `.audit/web-01-release-r2/`，由原包加提醒页和缓存版本修复构成。仅四个静态文件哈希变化，见 `r1-to-r2.diff`。r2 归档 SHA-256 为 `f3a5d325b5755e0f2b44b5a2f85297555eb4fa99cdbbcc83b278d5ca5c9e1051`。旧线上版回退包继续使用原目录。生产发布和生产验收仍待授权。
