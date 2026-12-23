# 工程记录

## 2026-12-23 · 管理后台折叠侧栏、角色中文化、移动端表格滚动条、平台标签单行与 Compose 构建参数固化生产发布 · verified

- 改动范围（5 个文件，无后端/数据库迁移/契约变更）：
  - `services/admin/apps/admin/src/design/Shell.tsx`：折叠侧栏（`72px`）底部「修改密码」与「退出 / 切换账号」按钮在 `compact` 下改为纵向堆叠（`flex-col gap-2`），避免横向挤压。
  - `services/admin/apps/admin/src/design/primitives.tsx`：`roleLabels` 全部中文化（与 `Actions.tsx` 一致：`超级管理员`/`产品管理员`/`运营专员`/`客服支持`/`财务审计员`/`研发运维`/`隐私合规审计员`/`只读审计员`）。
  - `services/admin/apps/admin/src/design/design.css`：`@media (max-width: 1023px), (hover: none)` 下常显溢出表格底部 `.cdq-table-scroll-bar` 控制条（仅在 `max > 0` 时渲染），解决触屏端横向滚动无提示问题。
  - `services/admin/apps/admin/src/design/index.tsx`：窄屏平台筛选按钮收紧至 `px-2 text-[11px]`，`390px` 移动端下 5 个平台标签单行完整排布。
  - `infra/deploy/docker-compose.yml`：`admin-web.build.args` 固化 `NEXT_PUBLIC_ADMIN_ENV: ${NEXT_PUBLIC_ADMIN_ENV:-PROD}`（注意：比对发现线上 `user-api` 仍使用 `MOBILE_SMS_SECRET_ID`/`TENCENT_SMS_*`，故线上仅做 2 行精准补丁，未用本地火山引擎 SMS 配置覆盖）。
- 本地验证：`sources.py --check`、`check.mjs`、`routes.mjs --check`、`pnpm contract:check`（138 Admin + 1 client OpenAPI，71 页面契约，58 权限绑定操作）、`pnpm typecheck`（16/16）、`pnpm lint`、`NEXT_PUBLIC_ADMIN_ENV=PROD pnpm build`（9/9，72 路由）、全量 Vitest `pnpm test`（**19/19 文件，73/73 用例**）、Playwright 回归（`app-share-covers.spec.ts`、`browser.spec.ts`、`z-flows.spec.ts`，**13/13**）及 `1440px` 折叠侧栏 + `390px` 移动端专项验收与截图视觉核验（`PROD 生产环境`、`超级管理员`、底部图标纵向居中、平台筛选单行 `top:245`、两表底部滚动条 `opacity:1` / `height:41`、`sw=390` 零溢出）全部通过。
- 生产发布（`supdance-prod` / `43.133.253.76`）：备份 5 个覆盖文件至 `backups/admin-polish-20261223T054514Z`（含 `SHA256SUMS`），保留回滚标签 `cundangqi-cloud-admin-web:rollback-polish-20261223T054514Z`（`9c4424c52b4a`）；4/4 前端文件 SHA-256 校验通过，线上 `docker-compose.yml` 仅新增 2 行 `build.args` 且 `compose config --quiet` 通过。**不传 `--build-arg`** 直接构建并切换 `cundangqi-admin-web`（`a8dffcd0a721`），验证 `compose build.args` 自动注入 `NEXT_PUBLIC_ADMIN_ENV=PROD`。
- 线上核验与收尾：`cundangqi-admin-web` 实测 `ENV NEXT_PUBLIC_ADMIN_ENV=PROD`、`PROD 生产环境` 与 `@media (hover:none),(max-width:1023px)` 已打入构建产物；HTTPS 探活全部符合预期（`/look-login`、`/dashboard`、`/system/roles`、`/system/permissions`、`www.supdance.com/api/health/ready` `200`，`/api/v1/admin/auth/me` `401`）；已清理旧回滚标签 `rollback-audit-20261223T050934Z`、构建缓存（回收 `2.525GB`）及本机/远端临时文件，根分区 `40G/59G (71%, 可用 17G)`，可用内存 `1.2Gi`，`preflight-prod.sh` **`failures=0 warnings=0`**。
- 说明 / 未执行项：`scripts/design/extract.py --check` 报错仅因 `pages.json` 含 3 处既有中文列名调整（`艺名 / 职业`→`姓名 / 艺名/昵称`、新增 `头像`、`用户昵称`→`用户姓名`），其余 4 项原型产物（`icons.json`/`theme.json`/`prototype.css`/`logo.png`）全部一致，故未回退覆盖；`subset-icons.py --check` 因本机 `/usr/bin/python3` 未安装 `fontTools` 未执行；仓库存在多处 `apps/web/` 与 `services/user-api/` 未提交改动，未执行 `git commit`/`push`；服务器可选清理项（`mysqld`/`pure-ftpd`/Chrome/`.qoder`/`workbuddy-catalog-499496061`）保持未动。

## 2026-12-23 · 管理后台全栈审计修复（生产环境标识、真实 IP/限流、分享封面缓存、折叠侧栏、时区与移动端排版）生产发布 · verified

- 改动范围（15 个文件，含 `infra/deploy/Dockerfile.admin-web`、`apps/api/src/main.ts` 及 13 个前端文件；无数据库迁移或契约变更）：
  - **生产环境标识修正**：`infra/deploy/Dockerfile.admin-web` 新增 `ARG/ENV NEXT_PUBLIC_ADMIN_ENV`；`Shell.tsx` 取消将未配置环境变量默认为 `DEV 开发环境`，改显示中性 `环境未标注`；`Actions.tsx` 复核预览环境不再回退 `'DEV'`（改为 `'—'`）。生产镜像构建传入 `--build-arg NEXT_PUBLIC_ADMIN_ENV=PROD`。
  - **真实客户端 IP 与限流隔离**：`apps/api/src/main.ts` 支持 `TRUST_PROXY` 并在 `NODE_ENV=production` 时默认信任 `loopback, linklocal, uniquelocal`（配合现有 Nginx `X-Forwarded-For` 解析真实公网 IP，防左侧伪造）；`apps/admin/src/Screen.tsx` SSR `/auth/me` 增加 `AbortSignal.timeout(5000)` 并透传 `x-forwarded-for` 与 `user-agent`。
  - **缓存与会话跳转修复**：修复 `Console.tsx` `saveShareCovers` 将 `result.data` 写入 `['app-share-covers']` 导致 `shareCovers.data?.data` 丢失、二次保存变 `revision: 0` 触发 `409` 的缺陷；补充 `Console.tsx` 对 `403`（`MFA_REQUIRED`/`PASSWORD_REQUIRED`）的重新验证跳转；`SmsConsole.tsx` 401/403 改用 `location.replace` 避免回退死循环；`app/error.tsx` 补充说明文案与「返回登录」入口。
  - **视觉、时区与中文化**：`Shell.tsx` 修复 `72px` 折叠侧栏下「分享封面管理」图标右偏；`Metrics.tsx` 移动端趋势图横轴隔日显示避免拥挤、「财务业务统计（CNY）」标题与口径标签避免断行；`design/index.tsx` 优化窄屏平台筛选按钮间距；`Actions.tsx`、`SmsConsole.tsx`、`SmtpConsole.tsx`、`SocialAuthConsole.tsx`、`MacClientConfig.tsx`、`AppShareCovers.tsx` 统一 `Asia/Shanghai` 24 小时制时间格式；`SocialAuthConsole.tsx` 登录审计结果中文化（成功/失败）；`SecurityTimeline.tsx` 补充 `account_anonymized` 标签。
- 本地验证：`pnpm build`（9/9，72 路由）、`pnpm typecheck`（16/16）、`pnpm lint`、`check.mjs`、`routes.mjs --check`、`sources.py --check`、8 份 Vitest 单测（36/36：`perf-step2`/`security`/`security-review`/`app-share-covers`/`nav`/`routes`/`release-preflight`/`core`）、Express `trust proxy` 1/2 跳及防伪造 HTTP 校验、隔离 Chrome 审计回归（1/1：诚实环境标识、折叠图标居中对齐、`390×844` 零溢出、分享封面连续两次保存无 `409`）及 `tests/browser.spec.ts`（7/7）全部通过；桌面 `1440px` 与移动端 `390px` 截图已视觉核验。
- 生产发布（`supdance-prod` / `43.133.253.76`，路径 `/home/wwwroot/AI/domain/cundangqi.supdance.com/web/stack`）：备份 15 个覆盖文件及双库至 `backups/admin-audit-20261223T050934Z`（`cundangqi_admin.dump` `562K`、`cundangqi_v3.dump` `659K`、`overwritten-files.tar.gz` `65K`，含 `SHA256SUMS`），保留回滚标签 `cundangqi-cloud-admin-api:rollback-audit-20261223T050934Z`（`0a15c2097c16`）与 `cundangqi-cloud-admin-web:rollback-audit-20261223T050934Z`（`a1ac9fadfffc`）。15/15 SHA-256 校验通过；顺序构建并切换 `cundangqi-admin-api`（`aa6d1dead0f1`，`healthy`）与 `cundangqi-admin-web`（`9c4424c52b4a`，`Ready in 248ms`，`NEXT_PUBLIC_ADMIN_ENV=PROD`）。
- 线上核验与收尾：`cundangqi-admin-web` chunk `8048-98bc6a60582c6150.js` 仅含 `PROD 生产环境`（无 `DEV 开发环境`）；容器标记校验通过（`trust proxy`/`account_anonymized`/错误恢复页/`Asia/Shanghai`）；16 条 HTTPS 探活全通过（含 `/dashboard`、`/apps/mini_program`、`/system/{permissions,roles,sms,smtp,social-auth}`、`www.supdance.com` `200` 及 `/api/v1/admin/auth/me` `401`）；新 `admin_audit_events` 记录的 `ip` 已从 `192.168.32.1` 恢复为真实客户端 IP `43.133.253.76`。已清理 BuildKit 缓存（回收 `4.595GB`）、旧回滚标签与本机/远端临时文件，根分区 `40G/59G (71%, 可用 17G)`，可用内存 `1.2Gi`，`preflight-prod.sh` **`failures=0 warnings=0`**。
- 未执行项：`extract.py --check`（既有 `pages.json` 基线偏差）、`docker-compose.yml` 未改动（后续重建 `admin-web` 请继续传入 `--build-arg NEXT_PUBLIC_ADMIN_ENV=PROD` 或在 server 侧 `build.args` 固化）、线上登录态逐页点击与 `git commit`/`push`。

## 2026-12-23 · 管理后台可读性、待办卡片、移动端溢出、权限矩阵中文化与查询竞态修复生产发布 · verified

- 前端改动（9 个文件，无后端/契约/数据库迁移变更）：
  - `apps/admin/src/design/primitives.tsx`、`apps/admin/src/design/index.tsx`：统一导出 `formatStatusInfo`、`formatModule`、`formatModuleDescription`、`formatPermission`、`formatRole`、`formatEnumValue`、`formatShortTime`、`permissionActionLabels`，覆盖全站 31 个权限模块中文名与范围说明、7 类动作中文、常见工作流/财务/安全/运营/系统英文状态与语义色徽章（含 `pending`/`open`/`active`/`disabled`/`deleting`/`deleted`/`revoked`/`expired`/`cooldown`/`unpaid`/`partial`/`paid`/`overdue`/`cancelled`/`discrepancy`/`confirmed` 及中文映射）。
  - `apps/admin/src/System.tsx`、`apps/admin/src/design/design.css`：`ADMIN-SYS-003`（角色管理）补充角色职责中文说明；`ADMIN-SYS-004`（权限矩阵）新增 `.cdq-matrix-table` 修复 `序号` 表头截断（`序...`），模块列展示中文模块名 + 英文键标识 + 具体权限范围说明，复选框补齐含中文与权限键的 `title`/`aria-label`，表头补充「敏感调阅」含义说明。
  - `apps/admin/src/Actions.tsx`：补全审批/审计原始字段中文标签（`requester_id`/`module`/`action`/`resource_id`/`approve_permission`/`status`/`outcome`/`actor_role`/`created_at`/`changes`/`payload` 等）、8 个角色中文下拉文案、`role.permission` 表单中文权限说明提示及抽屉语义色状态徽章。
  - `apps/admin/src/Console.tsx`、`apps/admin/src/design/design.css`：全站表格与抽屉统一中文枚举与徽章（含筛选下拉中文与状态 `<datalist>` 提示）；`DASH-001` 待处理事项卡片启用 `.cdq-compact-queue`（排除固定 `48px` 复选框吸顶列并提升特异性至 `.cdq-list.cdq-compact-queue`），精简为 `状态 / 事项 / 提交时间 / 处理` + `查看全部` 链接 + 两层可换行分页底栏（解决 `状...`/`待处...` 截断与 `下一页` 孤行换行）；修复 `DASH-001` 抽屉缺少 `查看来源记录` / `前往待处理队列` 跳转及 `用户` 列抽屉缺少 `用户详情` 链接；修复 `go()` 读取过期 `useSearchParams()` 导致搜索后切换筛选冲掉 `q=` 的竞态 Bug。
  - `apps/admin/src/design/Metrics.tsx`、`apps/admin/src/design/Panels.tsx`、`apps/admin/src/design/Shell.tsx`：趋势图所有非零柱（≤12 根）默认显示数值（如 `12/21` 的 `3`）；趋势指标切换组允许窄屏换行；`RecentUsers` 的 `Root ID` 支持直达用户详情；`Shell.tsx` 复用 `formatRole` 支持多角色展示，并收紧 `<640px` 顶栏间距与隐藏窄屏截断标题，彻底消除移动端 `390×844` 横向溢出。
- 本地验证：`.next` 与 `.next-e2e`（72/72 路由）、`pnpm typecheck`（16/16）、`pnpm lint`、`check.mjs`、`routes.mjs --check`、`sources.py --check`、`vitest`（`nav`/`routes` 3/3）、隔离 Chrome 验收 `ux-verify.spec.ts`（1/1，含 `1440px`/`1280px` 零溢出与单行分页、`SYS-003`/`SYS-004` 中文与未截断 `序号`、`390×844` `sw=390/iw=390/offenders=[]`）及 `tests/browser.spec.ts`（7/7，修复 `go()` 后首项复跑 `10.4s` 通过）全部通过；桌面 `1440px` 工作台、权限矩阵与移动端 `390×844` 截图均经人工视觉核验通过。
- 生产发布（`supdance-prod` / `43.133.253.76`，路径 `/home/wwwroot/AI/domain/cundangqi.supdance.com/web/stack`）：备份 9 个被覆盖源码至 `backups/admin-ux-upgrade-20261223T043311Z/overwritten-files.tar.gz`（含 `SHA256SUMS`），保留回滚标签 `cundangqi-cloud-admin-web:rollback-ux-upgrade-20261223T043311Z`（`9015ea7b22d2`）与 `cundangqi-cloud-admin-api:rollback-dash-upgrade-20261223T034520Z`（`afaef2585e00`）。9/9 文件上传后 SHA-256 与本地逐字节一致；顺序构建并切换 `cundangqi-admin-web` 新镜像 `a1ac9fadfffc`（`Ready in 224ms`，第 2 次探活 `200`）。
- 线上核验与收尾：容器内 `.next/static` 校验 7/7 新标记（`功能模块 / 具体权限范围`、`cdq-compact-queue`、`总览仪表盘、待处理事项与健康概览`、`待处理`、`cdq-matrix-table`、`前往待处理队列`、`查看全部`）均为 `true`；`https://todo.supdance.com` 全探活路由（`/`、`/login`、`/look-login`、`/dashboard`、`/dashboard?channel=web`、`/dashboard/tasks`、`/users`、`/system/permissions`、`/system/roles`、`/api/v1/client/legal/current`）与 `https://www.supdance.com/api/health/ready` 均返回 `200`，`/api/v1/admin/auth/me` 返回 `401`。已执行 `docker builder prune -af`（回收 `2.525GB`）、删除过期 `rollback-dash-upgrade-20261223T034520Z` Web 标签与临时包，根分区 `40G/59G (71%, 可用 17G)`，可用内存 `1.3Gi`，`preflight-prod.sh` **`failures=0 warnings=0`**。
- 未执行项：`subset-icons.py --check`（本机默认 `python3` 未装 `fontTools`，本轮未改图标）、线上登录态浏览器逐页点击及 `git commit`/`push`。

## 2026-12-23 · 总览仪表盘多端切换与中文标签升级生产发布 · verified

- 生产发布（`supdance-prod` / `43.133.253.76`，路径 `/home/wwwroot/AI/domain/cundangqi.supdance.com/web/stack`）：备份双库与被覆盖源码至 `backups/admin-dash-upgrade-20261223T034520Z`（`cundangqi_admin.dump` 562K、`cundangqi_v3.dump` 658K，含 `SHA256SUMS` 与 `images-before.txt`），保留回滚标签 `cundangqi-cloud-admin-api:rollback-dash-upgrade-20261223T034520Z`（`afaef2585e00`）与 `cundangqi-cloud-admin-web:rollback-dash-upgrade-20261223T034520Z`（`4449f4b45157`）。
- 同步 10 个已本地验证文件（`apps/admin/src/Console.tsx`、`apps/admin/src/design/{Metrics,Panels,index,primitives}.tsx`、`packages/api-client/src/generated.ts`、`packages/contracts/src/index.ts`、`packages/domain/src/core/{read,v3-dashboard-metrics,v3-read}.ts`），未触碰 `.env`、`docker-compose.yml` 与 `user-api`，无新增数据库迁移。
- 顺序构建并切换新镜像：`cundangqi-admin-api`（`0a15c2097c16`，`healthy`）、`cundangqi-admin-web`（`9015ea7b22d2`，72/72 路由，`Ready in 204ms`）。容器内校验 API 编译产物（`ADMIN-DASH-001`/`channel`/`readV3DashboardMetrics`/`q.channel`）与 Web 源码及 `.next/static/chunks/`（`formatPlatform`/`formatUserStatus`/`dashboardChannels`/`全部平台`/`微信小程序`/`用户总数（`/`该端暂无注册用户`）全部为 `true`。
- 探活与收尾：`https://todo.supdance.com` 的 `/`、`/login`、`/look-login`、`/dashboard`、`/dashboard?channel=web`、`/users`、`/api/v1/client/legal/current` 及 `https://www.supdance.com/api/health/ready` 均返回 `200`；`/api/v1/admin/auth/me` 与 `/api/v1/admin/dashboard?channel=web` 返回 `401`。执行 `docker builder prune -af`（回收 `4.592GB`）、清理临时上传包并移除已被替代的 `rollback-admin-slim-20261222T141120Z` 标签后，根分区维持 `40G/59G (71%, 可用 17G)`，可用内存 `1.2Gi`，`preflight-prod.sh` **`failures=0 warnings=0`**（21/21 迁移校验一致，2 名超管在册，TLS 至 2027-03-13）。
- 未执行项：线上登录态浏览器点击回归、移动端 `390x844` 标题补丁后截图复拍、右下角 `待处理事项` 状态中文化（`pending`/`open`）及 `git commit`/`push`。

## 2026-12-22 · 管理后台瘦身版生产发布与服务器深度清理 · verified

- 生产发布（`supdance-prod` / `43.133.253.76`，路径 `/home/wwwroot/AI/domain/cundangqi.supdance.com/web/stack`）：备份双库至 `backups/admin-slim-20261222T141120Z`（`cundangqi_admin.dump` 560K、`cundangqi_v3.dump` 634K，含 SHA-256 与被覆盖源码备份），保留回滚标签 `cundangqi-cloud-admin-api:rollback-admin-slim-20261222T141120Z` 与 `cundangqi-cloud-admin-web:rollback-admin-slim-20261222T141120Z`。
- 同步 45 个洁净变更文件（含缺失的 `database/16-app-share-covers.{up,down}.sql`、`nav.ts`、`ConsoleQueryProvider.tsx`、`AuthScreen.tsx`、本地字体子集与 `logo-128.webp`、`cardList` 单次 `MATERIALIZED` CTE、`v3-read.ts` 轻量职业筛选项与 `tab=10..16`、`social-auth.ts` `requestUnionId` 默认关闭及既有 `admin-password8`/`admin-session`/`QQ-WeChat` 资料字段），未触碰 `.env`、`docker-compose.yml` 与 `user-api`。
- 顺序构建并切换新镜像：`cundangqi-admin-api` (`afaef2585e00`, `healthy`, ~92MiB)、`cundangqi-admin-web` (`4449f4b45157`, ~55MiB)。容器内逐项核验全部新特性为 `true`；`preflight-prod.sh` **0 失败 0 警告**（21/21 迁移校验和与仓库一致，2 名超管在册，TLS 至 2027-03-13）；`https://todo.supdance.com` 全路由探活通过，错误密码返回 `401 邮箱或密码不正确`，`www.supdance.com` / `canvas.supdance.com` 均 `200`。
- 服务器拥堵根因修复与深度清理：定位到挂死自 12-03 的 `docker logs --tail 30 y-supdance-canvas-web-1`（PID `3980145`）与 BuildKit 残留期间 `dockerd` 持续空转消耗 **101% CPU**（`303 ticks/3s`）且 `fwupd` 占 **209MB Swap**、`snapd` 峰值 **439.8MB RAM**。已终止挂死进程、停用并禁用 `fwupd`/`fwupd-refresh.timer`/`udisks2`/`upower`/`snapd`（确认 `certbot` 为 apt 包且 `lxd` 0 容器）、删除 4 个被取代的 `cundangqi` 旧回滚镜像及重复标签 `v5-candidate`、执行 `docker builder prune -af`（释放 `5.576GB`）、`docker image prune -f`（释放 `306.5MB`）、清理 `/tmp` 历史构建残留、`apt-get clean` 与 `journalctl --vacuum-size=50M`（释放 `20.8MB`）。
- 清理结果：`dockerd` 实时 CPU 从 `101%` 降至 **`0.3%`**（`1 tick/3s`），1 分钟负载从 `2.41` 降至 **`0.74`**，根分区从 `49G/59G (87%, 可用 7.9G)` 降至 **`40G/59G (71%, 可用 17G)`**，已用内存 `2.6GiB -> 2.2GiB`（可用 `1.3GiB`），Swap `2.9GiB -> 2.7GiB`。保留策略三项只读校验（`verify_installation.py`、`retention.py`、`supdance-post-deploy-cleanup --dry-run`）全部通过。
- 保留与待确认：已保留 `one-refactor-web`（监听 `3410/3420`）与 `one-generation-audio-restore-web-67e0b554`（监听 `3431`）等全部活跃 `host` 网络上游、`policy.json` 保护的 6 个回滚镜像及 `mysqld`（AMH 面板库，占 303MB Swap）；`pure-ftpd`（0 个账号，开放 `21` 端口）、`/opt/google/chrome`（395M）、`/root/.qoder`（134M）、未挂载旧目录 `workbuddy-catalog-499496061`（126M）作为可选清理项列报。

## 2026-12-22 · 管理后台窄屏/内边距修复、侧栏收归与用户详情整合（本机） · verified

- UI 修复：核实 `SocialAuthConsole.tsx` 与 `SmtpConsole.tsx` 已外包 `<main className="flex-1 p-6 ...">`（桌面 `24px`、移动 `16px`），补齐 `SocialAuthConsole` 内层标签 `aria-current="page"`、`overflow-x-auto` 与 `390px` 卡片化堆叠（并将桌面 `12` 列比例调整为 `3/2/3/4` 使操作列在 `1440px`/`1280px` 单行对齐），补齐 `operations` 搜索框自适应与 `SmtpConsole` `min-w-0` / 顶栏按钮不换行；`design/index.tsx` 的 `DashboardControls` 筛选条改为小屏 `flex-wrap`、`sm:` 单行，消除 `390px` 右侧裁切与溢出。补全 `scripts/design/subset-icons.py` 中并发新增的 `sms` 图标并重建子集（`105` 图标，`21,176 B`）。
- 交互速度与双向用户联动：`ConsoleQueryProvider.tsx` 默认增加 `staleTime: 10_000` / `gcTime: 5 * 60_000` 减少切页与标签重复请求；`Console.tsx` 的 `chooseRow` 从整页 `location.assign` 改为 SPA `router.push`；全站含 `Root ID / 用户 / 源账户 / 目标账户` 的列表单元格支持一键跳转 `/users/<RootID>`（限具备 `ADMIN-USER-002` 权限）；用户详情顶部新增按 `Root ID` 过滤直达「安全事件 / 身份合并 / 禁用审核 / 用户工单 / AI 连接 / AI 调用日志」的「关联排查」条。
- 查询优化与权限收口：`packages/domain/src/core/policy.ts` 将 `cardList` 合并为单次 `WITH base AS MATERIALIZED (...)` CTE 查询（消除卡片列表的双倍扫描）；`packages/domain/src/core/v3-read.ts` 的 `ADMIN-USER-001` 职业筛选项改为直查 `user_profiles` / `user_professional_profiles`（V3 `/users` 由 3 次全量 `accounts` 扫描降至 1 次）；`Console.tsx` 按角色过滤用户详情顶栏（消除 `role_support` 等角色的死 403 标签）、隐藏无意义的单项子标签条，并从 `tab=1` 预热 `['summary', path]` 缓存（`staleTime: 60_000`）以消除切换标签时的重复摘要请求。
- 菜单瘦身与用户详情收归（保留全部 71 条路由 URL、原权限、`stepUp` 和既有 App 嵌套项）：`Shell.tsx` 侧栏将「用户与账户」显示为「用户管理」；`nav.ts` 将 `ADMIN-OPS-006`（用户工单）和 `ADMIN-AG-008`（用户连接管理）并入「用户管理」（`AI Agent Hub` 减至 `9` 个标签，`1280px` 零滚动）；对拥有 `ADMIN-USER-001` 的角色隐藏侧栏「业务管理」「财务与对账」，超级管理员主入口由 `27/9 组` 精简为 **`22/7 组`**（`26` 条 DOM 链接含 4 个既有 App 嵌套项），`role_support` 由 `11/5 组` 精简为 `8/3 组`，无 `ADMIN-USER-001` 的 `role_finance_auditor` 保留侧栏回退入口且直达 URL / `⌘K` 仍保留上下文标签栏。
- 用户详情后端与前端整合：`packages/contracts/src/index.ts` 将 `querySchema.tab` 扩展为 `'1'..'16'`（同步重新生成 `docs/admin/openapi.json` 与 `packages/api-client/src/generated.ts`），`read.ts` / `v3-read.ts` / `v3-reconciliation-differences.ts` 补齐精确按 `user_id` 过滤的客户管理(`10`)、职业资料库(`11`)、财务流水(`12`)、收款记录(`13`)、结算管理(`14`)、月度对账(`15`)、业务审计(`16`)并沿用原权限；`Console.tsx` 保持 `9` 个主标签并在「商务与客户」「财务与对账」「审计记录」内提供按权限过滤的子视图切换及「财务调整审计」链接（保留 `stepUp`）。
- 验证：OpenAPI 138 Admin + 1 client 与 `pnpm contract:check` 通过；`routes.mjs --check`、`sources.py --check`、`check.mjs`、`subset-icons.py --check`（105 图标，`21,176 B`）通过；`@cundangqi/domain`、`@cundangqi/api`、`.next` 与 `.next-e2e` 构建（72 路由）、`typecheck`、`eslint` 通过；`vitest` 8 文件（`nav`/`routes`/`core`/`qa`/`finance`/`perf-step2`/`runtime-role`/`release-preflight`）**44/44** 通过；根仓库 `tests/unified-bridge.test.mjs` **1/1** 在真实 V3 PostgreSQL 通过（含 `/users` 指标/职业筛选项与 `tab=10..16`）；隔离 Playwright（复用系统 Chrome）`user-detail-verify` 1/1（`role_support` 仅见 6 个有权限标签，`tab=1 -> tab=7` 零重复摘要请求）、`cross-links` 1/1、`app-share-covers` 1/1、`browser.spec.ts` 7/7（`support` 复跑 6.4s 通过）、`z-flows.spec.ts` 5/5、`visual.spec.ts` 66 页 / 132 张全通过（`0` 溢出，侧栏恒 `240px`，顶栏恒 `64px`，`114` 张原型对照均差 `sidebar 7.33%` / `top 3.08%` / `body 5.03%`）；最新 `sheet-final-user-detail.png` 桌面与移动端目视通过。
- 未执行 / 风险：未动线上（生产发布待批准）；`财务调整审计`（`ADMIN-FIN-006`）底层审批记录无直接 `user_id`/`root_code` 列，目前维持全量跳转并保留 `stepUp`；若需彻底取消 `role_finance_auditor` 侧栏「业务管理」「财务与对账」回退入口，需另行批准调整该角色 RBAC；工作区仍混有并发未提交改动（`MacClientConfig` / `SMS` / `ticket-attachments` 等，共 `21` 份迁移），上线前须统一核对发布范围与迁移权限。

## 2026-12-15 · 超管登录与敏感操作降低验证门槛 · verified

- `role_super_admin` 在 8 小时密码会话有效期内直接通过近期验证检查，访问敏感页面和操作时不再按 15 分钟窗口重复确认身份；其他角色仍保留 15 分钟口令确认、现有权限和双人审批。登录错误统一提示「邮箱或密码不正确」，单账号限流调整为 5 分钟 20 次，成功登录在同一事务内清零该账号失败计数。安全说明和系统指标同步更新，无数据库迁移。
- `pnpm build` 9 项、`pnpm typecheck` 16 项及后续 `tsc -p tests`、ESLint 和 135 项 OpenAPI / 71 页契约检查通过。`CDQ_TEST_RUNTIME_ROLE=1 pnpm test` 与默认 `pnpm test` 均为 15 个文件 64 项通过；`CDQ_ISOLATED_E2E=1 pnpm e2e tests/browser.spec.ts` 6 项通过，覆盖超管密码直登、会话内免 MFA、浏览器保存密码和改密后重新登录。
- 生产发布 `admin-session-20261215T063049Z`，候选归档仅包含 265 个 Admin 构建文件，发布前预检 0 失败、仅保留既有根分区 76% 警告。数据库备份已生成并校验 SHA-256，旧镜像保留为 `rollback-admin-session-20261215T063049Z`。发布过程中，容器标识口径、启动就绪竞态与探针缺少 Origin 头均导致脚本在断言处自动回滚，未留下半切换状态；修正后成功切换。
- 生产现网 Admin API `148d09234120`、Admin Web `61a739d6e37f` 已运行且无重启，用户 API `318fac6d069c` 和 16 份数据库迁移保持不变。HTTPS 复核 `/`、`/login`、`/look-login` 为 200，`/api/v1/admin/auth/me` 为 401，错误凭据返回 401「邮箱或密码不正确」；活动超管会话 1 个，密码验证时间已超过旧 15 分钟窗口，容器内编译规则确认超管 8 小时会话仍通过、普通角色 16 分钟拒绝。本次未读取或修改账户密码。
- 切换后预检一度因本次多阶段构建产物使根分区升至 85%，只删除本次两个悬空 builder 镜像 `101cd12de97b`、`cd37d1e1e323`，保留现网、回滚及其他项目镜像，最终降至 82%。发布后预检 0 失败、1 条既有磁盘容量警告，容器、最小权限、16 份迁移校验和与 5 项 HTTPS 探活全部通过。

## 2026-12-15 · QQ 官方 SDK 登录与跨端身份统一 · verified

- 根因：QQ Connect `/oauth2.0/me` 在应用未开通 UnionID 权限且请求携带 `unionid=1` 时返回错误码 `100048`，原实现只读取单次响应，导致 `openid` 和 `unionid` 均为空并提示「无法获取 QQ 账号标识」。按 QQ 互联审核反馈与官方 OpenID/UnionID 文档，未获权限时不应请求 `unionid=1`。
- 服务端效率优化：QQ token 交换请求加入官方 `need_openid=1`，优先从 `/oauth2.0/token` 响应一次取得 `openid`，不再默认额外调用 `/oauth2.0/me`；仅当 token 响应不含 `openid`，或管理员明确开启 UnionID 时才调用 `/me`。普通登录使用 `openid` 作为 `qq_subject` 标识。
- 跨端防重复：新增迁移 `035-qq-unionid.{up,down}.sql` 扩展身份凭证类型；QQ 权限获批后可在 Admin 第三方登录配置打开「启用 UnionID 请求」，服务端会同时保存 `qq_subject`（OpenID）与 `qq_unionid`，优先按 UnionID 识别已有用户、绑定缺失标识，并兼容旧 `qq_subject` 中保存的 UnionID 升级，发现不同存档期账户占用同一 QQ 身份时返回冲突而不是新建重复账号。该开关默认关闭，未获 QQ 权限前不会发送 `unionid=1`。
- 官方 SDK 登录体验：`POST /api/v1/client/auth/social/qq/sdk-session` 复用现有 OAuth state、浏览器绑定 Cookie、协议版本和设备校验；登录页加载 `https://res.connect.qq.com/jssdk/index.js`，桌面端通过 `QQLogin.init` 在弹层内嵌官方扫码/快捷/账密登录组件，支持 `app:page_loaded`、`app:page_error`、`login:success`、关闭销毁、加载超时、重试与跳转授权回退；移动端宽度 ≤640px 或 SDK 加载失败自动回退现有 `/auth/social/qq/start` 流程。
- 隔离验证：`services/user-api` 构建 6/6、类型检查 10/10、ESLint、单测 8 文件 26 项、QQ 专项集成 2/2（`need_openid=1`、`/me` 回退、SDK 会话、UnionID 双标识与跨应用同用户）、`001..035` 迁移往返、跨服务桥接 1/1；Admin 构建 9/9、类型检查 16/16 + 测试类型、ESLint、第三方登录配置专项 1/1；OpenAPI 109 条且根目录副本同步；仓库密钥扫描 709 文件通过。
- 浏览器验证：Playwright 在 1440×900 验证官方组件初始化参数、`show()`、关闭 `destroy()`、未勾选协议拦截、错误提示与回退跳转、English 切换和真实 `QQLogin 1.0.6` 脚本生成 `https://graph.qq.com/connect/` iframe；390×844 验证页面无横向溢出且 QQ 自动回退授权跳转；截图保存于 `/Volumes/品牌屋/服务器维护/generated_images/qq-sdk-login-desktop-1440.png`、`qq-sdk-login-error-1440.png`、`qq-login-mobile-390.png`。真实 QQ 账号授权由外部服务完成，未在本地执行。
- 生产发布：`qq-login-sdk-20261215T070522Z` 已发布。用户库应用 `035-qq-unionid.up.sql`（35 份迁移），User API `28513506c96e`、Admin API `7342b3e97353`、Admin Web `e06fc41c0d27` 已切换，Web 登录页与 `account-login.js` 已同步。发布前备份 `cundangqi_v3` 与 `cundangqi_admin` 并保留回滚镜像；首次切换因发布脚本捕获提示文本导致镜像 ID 比对失败自动回滚，修正后复用同版本镜像成功发布。生产 HTTPS 复核 `/login` 200、`account-login.js` 200、QQ SDK 会话探针 400、Admin `/auth/me` 401；真实 Chrome 加载 `QQLogin 1.0.6` 并显示 `graph.qq.com/connect/` 官方快捷/扫码/账密登录组件，未出现错误（截图 `qq-sdk-prod-login-1440.png`）。
- 发布后宿主机校验：`verify_installation.py` 通过，保留策略 dry-run 通过，`supdance-post-deploy-cleanup --dry-run` 成功；`preflight-prod.sh` 仅因根分区 92% 报 1 项磁盘失败，其余容器/备份/TLS/权限/迁移/HTTPS 探活均通过。当前剩余：真实 QQ 账号授权与真实跨 QQ 应用 UnionID 联调 `blocked`，分别等待账号持有人扫码/登录与 QQ 互联 UnionID 权限。
- 头像/昵称补修（本地 `verified`，生产待授权）：核对官方 `get_user_info` 文档与生产 QQ 用户资料，QQ 头像字段可能返回 `http://*.qlogo.cn`，原地址校验仅接受 HTTPS，导致头像未落库且昵称为空。现已支持 QQ 头像 CDN 的 HTTP→HTTPS 自动升级，优先使用 100×100 头像并回退 40×40，且在资料昵称为空时写入 QQ 昵称、不覆盖用户上传头像或已有昵称；`services/user-api` 构建、类型检查、ESLint 与 QQ 定向集成测试 2/2 通过。生产 User API 尚未更新，已有 QQ 用户需发布后重新登录以回填头像和昵称。

## 2026-12-15 · 普通登录页无描边重构与品牌 Logo 替换 · verified

- 普通 Web 登录页使用正式品牌 Logo `apps/web/assets/site-logo.png` 替换通用日历图标；删除主卡片、输入框、二维码框、社交登录按钮、法务弹窗和分隔线的静态描边，改为表面填充、间距和阴影层级。键盘焦点态使用背景色、下划线和透明度反馈，不再绘制 outline 或 ring。
- 修复标签切换覆盖图标对齐类导致微信图标错位的问题；移除手机号输入框预填但会被校验拒绝的示例号码；修复二维码文案在状态、倒计时和遮罩中重复显示的问题，并统一为简洁文案；修复取消勾选协议后二维码轮询仍继续的问题，重新勾选会恢复轮询；修复 Toast 定时器互相覆盖。
- 本地 Chromium 在 320、390、1440 像素宽度下验证无横向溢出，所有元素的静态边框与焦点 outline 均为 0；输入框默认/聚焦/错误背景、微信图标对齐、QQ/动态图标、授权轮询暂停恢复及二维码过期文案均通过。生产发布 `login-clean-20261215T051752Z`，线上 `index.html` 与 `account-login.js` 哈希已核对；真实 Chrome 确认 Logo 加载、无描边、二维码正常生成、单一微信入口、QQ 可用且抖音仍显示暂未开放。备份保留在 `stack/backups/login-clean-20261215T051752Z`。

## 2026-12-15 · 普通登录页品牌图标与微信入口去重 · verified

- 普通 Web 登录页只保留顶部「微信扫码登录」标签，并在标签内使用标准微信双气泡 SVG 图标；底部不再生成第二个微信入口。
- QQ 按钮替换为标准企鹅 SVG，抖音按钮使用带青色/红色重影的音符 SVG；未开放的渠道仍由真实 `/api/v1/client/auth/social/providers` 结果决定禁用状态。
- 生产发布 `login-icons-20261215T045342Z`，线上 `index.html` 与 `account-login.js` 哈希已核对。Chrome 生产页面确认微信入口只有 1 个、QQ 可点击、抖音显示「暂未开放」；本地 Chromium 在 390 与 1440 视口无横向溢出，图标均按 16px 正常渲染。
- 线上 `/login` 已改用 `account-login.js?v=ffa4994bbcba`。发布前备份保留在 `stack/backups/login-icons-20261215T045342Z`，本次未改动管理员后台或用户 API。

## 2026-12-15 · 浏览器保存后台密码与普通登录入口 · verified

- Admin 登录表单以原生 FormData 读取浏览器自动填入的字段。超管密码登录成功后，通过浏览器支持的 Credential Management API 请求保存，失败登录、尚待完成 MFA 的会话和敏感操作身份确认不发起保存请求。密码存储由浏览器管理。
- 普通 Web 登录页始终显示 QQ 登录、抖音登录。可用状态由真实 `/api/v1/client/auth/social/providers` 决定，启用后复用现有授权入口与协议确认流程。发布时生产回读 `region=cn`、微信扫码开启、第三方列表为空；随后 QQ 已启用，抖音仍待开放。
- 隔离 Admin 构建 9 项和 Playwright 浏览器专项 6 项通过，覆盖无输入事件的自动填充、仅在登录成功后调用保存接口、MFA、改密与无脚本输入保护。普通登录页 Chromium 实测 390 和 1440 像素下的禁用状态、配置失败回退，以及有配置时两个渠道的协议校验和授权起跳参数。授权接续由测试夹具模拟。ESLint、JS 语法检查、密钥扫描和补丁检查通过。Chrome 实际保存弹窗和生产部署状态 `not_run`。

## 2026-12-15 · 超管邮箱更正与真实邮件重置 · accepted

- 经账号持有人明确授权，生产超管的登录和找回邮箱从 `supprot@supdance.com` 更正为 `support@supdance.com`。保留同一账号、角色和原密码，撤销该账号的旧会话与未用的找回请求。审计编号 `admin-auth-20261215T031701Z-email-correction`，状态 `success`。
- 使用原密码和新邮箱通过生产登录，`login` 与 `me` 均返回 HTTP 200。真实邮件请求 `9861876f-a4c8-4607-855c-d734b45575e8` 返回 200，目标收件箱确认收到本次邮件，账号持有人也确认收件。验证码兑换 `50965cd7-2db1-4da5-b9bb-1cf2e435784d` 返回 200，使用原密码作为重置后的密码，原会话返回 401，同一验证码再提交返回 401。最终重新登录和进入工作台均返回 200，库内有效重置码为 0，活跃超管仍为 2 名。
- 本机权限为 `0600` 的登录文件使用正确邮箱。本次验收覆盖生产账号更正、原密码登录、真实邮件投递、密码重置、会话撤销和验证码防重放。本轮无应用代码变更。

## 2026-12-15 · 超管认证生产发布 · verified

- 用户已授权生产迁移及发布。候选 `admin-auth-20261215T031701Z` 基于 `c915c89d39fe`，仅包含 Admin 构建上下文。发布前现网预检 0 失败 0 警告，15 份 Admin 迁移校验和与运行源一致，用户 API 健康。
- 已封存生产 Admin 备份并校验 SHA-256，归档包含 99 个表数据项。用恢复的隔离库应用迁移 15 后已有 16 份迁移，2 名超管可用，运行角色具备新会话字段的写入权限。备份、镜像构建日志和回滚脚本在生产 `stack/backups/admin-auth-20261215T031701Z`。
- 生产已应用 `15-admin-password-sessions.up.sql`。Admin API 镜像 `d9a728640f3e`、Web 镜像 `c41ae4dced70`，原用户 API 镜像保持运行。预检确认 16 份迁移校验和、5 条公网探活和运行权限边界通过，0 失败，磁盘占用 76% 触发 1 条警告。宿主机保护验证、保留和清理 dry-run 均通过。
- 生产超管密码登录、会话回读及工作台均返回 200，登录结果 `mfaRequired=false`。自助改密 HTTP 200，两个原会话均变为 401，旧密码返回 401，新密码登录成功。测试结束恢复并验证原密码，退出后会话 401。两次改密审计请求为 `51a10c09-d9f3-4abf-9038-cbb7c9fea098`、`2d1d3e4b-19d4-4a28-82ae-cc114221e0b3`。
- 切换当时生产邮件请求 `19bf2d9d-686b-41c4-9fca-c6a14f028f66` 返回 HTTP 503，未留下有效验证码。企业邮箱的 TLS、SMTP AUTH 和发件地址均通过，SMTP 拒收 `supprot@supdance.com`（550），接受 `support@supdance.com`（250）。随后已更正，并通过真实邮件重置，见上方验收记录。

## 2026-12-15 · 超管密码认证 · verified

- 复用既有登录页、Nest 守卫、数据库角色、scrypt 和邮件通道。按角色独立记录密码与动态口令验证，添加登录后的改密入口，向后兼容既有密码哈希。为财务、权限和其他敏感操作沿用 15 分钟确认窗口和现有审批。迁移 15 与历史迁移独立。本节记录发布前验证，生产实测见上方记录。
- 影响范围包括 Admin API、Web、认证契约、管理员登记、生产预检和隔离验收用例。相邻客户端仍使用其原有会话和认证接口。见[风险、回滚与约束](admin/SECURITY.md#2026-12-15--超管密码认证)。
- 独立 `pnpm test` 最终输出为 15 文件 64 项通过，包含密码直登、旧 MFA 会话拒绝、并发改密、重置码重放拒绝及会话吊销。另以受限数据库角色运行认证和 SMTP 专项，2 文件 7 项通过。回环 SMTP 从真实 Admin API 获取重置码，验证只能兑换一次，密码更换后旧会话返回 401。真实邮箱送达 `not_run`。
- `pnpm test:unified` 1 项通过，验证超管密码登录后仍走双人审批及端间凭据隔离。`pnpm build` 9 个任务、`pnpm typecheck` 16 个任务、lint 和 135 项 Admin OpenAPI 契约检查通过。`pnpm db` 验证 16 项迁移应用、重复执行、降级与重新应用。
- `CDQ_ISOLATED_E2E=1 CDQ_TEST_RUNTIME_ROLE=1 pnpm e2e` 11 项通过，覆盖两类账号、超管改密、审批业务及 132 次双视口页面捕获，其中 114 次使用原始原型对照。认证页面依据注册表中的功能清单和设计系统进行实际截图检查。`pnpm check` 的源档、路由和迁移配对通过，`pages.json` 原型元数据与基线存在三处既有差异，详细范围见 [已知限制](KNOWN_ISSUES.md)。
- 实测发现深色下认证表单标签对比度不足，已复用现有深色文本样式修复。重新构建后独立 `pnpm e2e tests/browser.spec.ts` 5 项通过，确认深色找回标签、390 像素改密布局及双桌面视口截图。

## 2026-12-15 · 生产超管凭据恢复 · verified

- 仅恢复 `supprot@supdance.com`。在一个事务中更换密码与 TOTP 种子、吊销旧会话、作废旧恢复码和待用邮件重置码、签发 8 个新恢复码。两条成功审计的请求编号为 `b608387e-98b1-4b85-80d6-4a3b5e4f5bba`。生产回读仍有 2 名启用 MFA 的超级管理员。凭据通过 Mac 本机权限为 `0600` 的文件交付。
- 直接验证生产 HTTPS：`login 200 → me 401 → mfa 200 → me 200 → logout 200 → me 401`。独立 Chromium 会话验证登录表单、动态口令、工作台渲染和重置表单可见，登出后 `me 401`。数据库复核剩余恢复码 8 个，活跃会话和待用邮件重置码均为 0。独立测试 `pnpm exec vitest run tests/security.test.ts tests/mailer.test.ts --no-file-parallelism` 通过 2 个文件共 7 项。
- 邮件找回页及非账户探测返回 HTTP 200。目标邮箱的实际投递和收件待验，状态 `not_run`。现行系统强制 MFA，缺少仅对指定 Mac 生效的豁免。若继续调整认证策略，下一步先确认设备范围和是否涉及另一超管账号。

## SMTP 邮件服务管理入口与控制面板 · verified

在系统管理分组新增 `SMTP 邮件服务`（`ADMIN-SYS-011`，`/system/smtp`）入口与控制面板，补充迁移 `14-admin-smtp.{up,down}.sql`（`admin_smtp_settings` 单例表，AES-256-GCM 密文落库并支持环境变量回退）、`cdq_admin_runtime` 最小权限授权以及 `/api/v1/admin/smtp/{settings,verify,test-send}` 管理接口（强制 `settings:edit` 与 15 分钟内 MFA 二步验证并全链路写入 `admin_audit_events`）。


## 微信资料同步 · implemented

生产用户库 030 已应用，用户 API、Admin API 与 Web 工作台静态入口已切换。发布前备份 `profile-030-20261214T083639Z` 已完成并验证归档索引。发布后两个 API 健康，匿名资料读取返回 401，扫码渠道保持启用，四个 Web 资产的线上 SHA-256 与候选源一致。Admin 只读角色可读头像和脱敏电话，仍不可读加密身份原文。真实手机号授权需微信体验版复测。

存档期 V3 用户库是资料来源。新增迁移 030，Admin 用户详情沿用原访问权限，只读头像及当前有效手机号凭证的脱敏值。旧版客户端继续读取原响应。已开启的扫码登录通道保持原样。部署顺序为备份、用户 API 迁移、续授现有只读角色的列权限、发布用户与 Admin 服务，随后发布小程序体验版。必要时回滚应用版本并保留追加迁移，避免删除新资料。
2026-12-12 P0 建立 pnpm + Turbo 工作区、apps 和 packages 边界、只读 ZIP、15 份规范及身份增量、SQL 空库基线、路由和稽核脚本。见 evidence/phase0.txt。未运行浏览器和 DB。后续 P1 安全、P2 画面。

P1 管理端身份、会话和权限。apps/api/src/security、contracts/auth、database/01 与 tests/security.test.ts。独立进程测试临时 PG 19.0，登录、二次因子、会话、双人审批和权限专项加路由共 6 项通过。迁移演练包含并行开发的 02–07 草案，后续按最终文件重验。远程 CI 未运行，邮件和企业 SSO 未接通。下一步接通 React 页面和真实接口。

P2 在 apps/admin/src 生成 71 个真实 page.tsx，API client、表格、抽屉和操作表单共享，设计细节见 admin/DESIGN_PORT.md。9 个构建任务通过，pnpm lint、类型检查和 57 个原型源提取核对通过。Playwright 登录、MFA、用户详情九个 Tab、深色主题、403 与 404 已通过。原型对照单独记录，暂不标视觉通过。下一步接入用户数据与审批。

P3 users、dashboard、身份、会话和数据请求。database/02-core 与 03 幂等写入，packages/domain/src/core 与测试，包含 P4 共用的财务查询、保护和调整代码，避免拆断调用。验证见 phase3-core.txt、QA.md、CORE.md。下一步对账和导出。

P4 追加 database/04-finance、core/statements、操作 DTO 和用户资料分栏。按用户时区的档期月份、指定发款方、单币种结算生成不可变快照，覆盖导出授权、批复版本检查与一次性消费。证据见 domain-tests.txt 之 finance.test.ts 六项、business-browser.txt 之用户和 501.25 调整场景。未自动向客户发单或结清。下步发布记录。

P5 database/05-apps、domain/products。五端登记、最低版本、发布与回滚记录、灰度与白名单、维护配置。QA.md、domain-tests.txt 和 business-browser.txt 覆盖审核冲突、白名单重检、回滚和人工登记回读。未对接应用商店或让真实终端应用配置。下步公告工单和指标。

P6 database/06-ops 和 domain/operations。公告草稿和审核版本绑定，授权与渠道配额同事务校验，协议版本、工单归属、六类真实聚合。注册周按上海时区，D1/3/7/14/30 留存按每位用户注册日与登录日的日历差，在整组观察期结束前留空。feature 渗透率分母为近 30 天产生事件的独立根用户。专项 12 项通过，见 phase6-analytics.txt 和 QA.md。未接外部推送和微信网关。下步 AI 治理。

P7 database/07-agent、domain/agent、index 和 API 审批范围校验。平台和工具等 11 类页面各有真实查询，工具沙箱只校验声明和 Scope，工具定义登记不发起生产调用。OAuth 修改撤销令牌。真实越权与过期审批回归见 security-review.test.ts、domain-tests.txt。下步系统安全和回归。

P8 新增 database/08-system、domain/system、管理员线下激活、七动作权限矩阵、系统设置和恢复请求。补充真实浏览器、双视口、跨角色回归及 pnpm verify 门禁。安全问题修复和备份演练见 admin/SECURITY.md。独立 QA 确认 528 个 GET 访问组合。测试截图使用临时账户。下一个断点为完整门禁和本地运行验证。未获产品验收、远程 CI 或部署授权。

2026-12-12 P8 复测。[完整门禁输出](evidence/verify.txt) 确认 pnpm verify 退出 0。9 个构建任务、16 个类型及依赖任务、lint、OpenAPI 132 项、迁移 00–08 往返、Vitest 8 文件 46 项、首批 Playwright 6 个用例通过。随后补测已验证的合并、注销二人复核和 15 天冷静期，[第 7 个 E2E](evidence/privacy-browser.txt) 单独通过。补足分析及 AI 汇总后再跑 2 文件 12 项（属于上述测试的复测，不重复累计）、类型、专项 lint、构建、[7 个页面双宽度实测](evidence/metrics-browser.txt) 通过。没有把分开运行的结果当成单次全量执行。测试关闭时存在 exit-hook 提示，测试服务已结束。

本机开发环境独立启动，真实浏览器实测 /dashboard 转 /login、企业 SSO 未接入提示和 API 匿名访问 401，见 [local-smoke.txt](evidence/local-smoke.txt)。开发库不带入测试账号，管理员由持有人使用 pnpm provision 配置 MFA。CLI 在独立目录验证初次登记、配置权限、重启、拒绝重复登记和第二管理员。没有操作相邻数据库、生产、Git 远端及真实发布。

最近提交定位用 git log --oneline。阶段主提交依次为 P0 8331393、P1 f129e12、P2 32f2315、P3 d911c19、P4 bedcf78、P5 ad30238、P6 2dfd1b3、P7 5491a44、P8 ea43287。阶段之间共享实现，运行和回归以集成后的当前 HEAD 为准。

## 2026-12-12 · Phase 9–10

- 沿用 feat/admin-v2 及 06dc96d，开工时工作树干净。只读核验本机 Admin PostgreSQL 19.0 的版本与 9 个迁移 SHA-256。现有开发项目和两套数据库均保留。
- Phase 9 补上专属筛选、上一级返回状态、财务原币种展示及受限 URL 参数。回归发现登录页脚本未就绪时可能走默认 GET，修复表单 HTML 和就绪状态。完整门禁通过 48 项 Vitest 和 8 个浏览器场景，含 JavaScript 关闭时的表单以及 66 个控制台路由的 132 个视口。证据见 [全量运行](evidence/phase9-verify-before-focused.txt)。期间补足 AI 调用三个窗口、生产日志分布和 TOP 5，临时真实库上的 13 项专项复测通过。[专项输出](evidence/phase9-agent-analytics.txt)
- Phase 10 在本机查到旧 Prisma 预览库并逐字段审计。另用独立 PostgreSQL 16.16 演练 9 份迁移往返及已有用户业务表的基线拦截。主外键、Root ID、缺失来源和回退方案见 [数据库差异](admin/PHASE10_DATABASE_COMPATIBILITY.md)。本阶段代码和证据提交 d6f98db。
- 最新筛选、结算显示及 AI 周期切换浏览器专项 4 项通过，USER-006、AG-010、FIN-004 两档宽度共六组对照已保存。下一轮继续核准其他页面的控件和真实业务数据条件。[专项记录](evidence/phase9-focused-e2e.txt)

## 2026-12-12 · Phase 9 和 Phase 11

- USER-005 按原型还原风控双栏，按真实安全事件和成功执行的禁用审计展示。修正客服能力清单与既有后端角色限制不一致，保留客服的事件查看能力。隔离 Chromium 通过 8 个浏览器场景及已执行审计的双视口再测。逐页产品验收仍在进行。[本轮验收](admin/PHASE9_ACCEPTANCE.md)
- 新版小程序 Nest API 与 Admin 共用一套临时 PostgreSQL，验证档期和跟进跨端回读、跨账户隔离、角色与令牌边界、禁用后刷新和访问受限、财务月结快照、导出与注销冷静期。待办、客户、收款及注销同意由临时库夹具提供，微信上游仅用进程内替身。[演练范围和输出](admin/PHASE11_SHARED_API.md)

## 2026-12-12 · Phase 12–14

- Phase 12 本地权限版本复验通过。应用登记、版本审批、灰度与回滚，多端及 AI 模块的管理用例继续通过受限数据库角色回归。终端分发、外部 OAuth 和实际平台连接仍待现场证明。[验收分层](admin/PHASE14_RELEASE_ACCEPTANCE.md)
- Phase 13 添加独立运行角色授权、HTTPS 入口与环境样例、只读配置/角色/迁移预检及备份恢复和回退流程。隔离 PostgreSQL 16.16 验证迁移与 ACL，临时 TLS 代理实际验证认证。代码提交 6ad454c。[发布准备](admin/PHASE13_RELEASE_READINESS.md)
- Phase 14 保存受限账号的本地预演。最终 Vitest 54 项通过，生产构建 9 项、Playwright 8 个场景通过。66 个控制台路由共 132 个视口和 114 组原型对照未见横向溢出。目标服务器、真实证书、生产备份验证、权威业务数据库和逐页验收仍待处理。[证据与待验项](admin/PHASE14_RELEASE_ACCEPTANCE.md)

## 2026-12-12 · Phase 12 用户侧发布配置

- 新增独立的用户侧配置接口与 OpenAPI，将管理端已审批的版本、维护窗口和灰度决定交给用户认证后的网关。实例以应用和环境绑定，配置在单个数据库快照下计算。独立只读连接不读取管理员身份或写入规则。
- 复用相邻小程序的已构建 Nest API 和实际 UserAuthGuard，在隔离共库演练 pending 隔离、最低版本、已登记版本回退、灰度定向与回滚、维护撤回和会话失效。正式客户端未部署。54 项受限角色自动化测试与 Admin 版本灰度浏览器专项通过。[接口和验收记录](admin/PHASE12_CLIENT_RELEASE.md)

## 2026-12-12 · Phase 9 应用详情

- APP-001 显示最新登记版本。APP-002 六标签保留原型结构，版本、发布、维护和开关使用真实记录，附精确应用筛选和原列表角色权限。页眉沿用原型的当前应用名表达。两档原型对照、Web 发布历史实物截图、55 项自动化、原有共库演练及浏览器业务专项已留证。[复测结果](admin/PHASE9_ACCEPTANCE.md)

## 2026-12-12 · Phase 9 环境筛选与灰度申请

- APP-005 环境选择与 APP-002 的应用和环境范围联动。可在卡片预览比例并发起审批，审批通过后沿用原规则的白名单；拒绝旧版本和发起人自审。回滚直接联动原审批链。[灰度交互证据](admin/PHASE9_ACCEPTANCE.md)
- 受限角色 Vitest 56 项、生产构建 9 项、两个浏览器专项，以及隔离小程序的配置消费均通过。当前 Admin OpenAPI 133 项，用户侧配置操作 1 项。数据库迁移与原有认证流程保持不变。

## 2026-12-12 · Phase 9 与 Phase 12 维护模式

- APP-006 恢复按应用和环境的维护卡片申请、公告、预计恢复时间和已有会话策略。APP-002 维护标签链接到同一应用和环境。批准后向维护历史追加版本，拒绝过期申请与本人自审。
- 受限角色 Vitest 57 项和两个浏览器专项通过。隔离 PostgreSQL 16.16 的迁移 09 往返、旧记录保存、历史防改和小程序配置回读均通过。保留本机验收服务。下一步核验逐页交互与权威用户网关消费。[维护验收证据](admin/PHASE9_ACCEPTANCE.md)

## 2026-12-12 · Phase 10 V3 业务源候选

- 增补 V3 小程序仓库审计。隔离 PostgreSQL 中分别应用仓库原生迁移、重复应用 V3、双向验证跨谱系基线拦截。保存两端字段、主外键、索引、触发器、结算视图及兼容边界。后续按 V3 真实接口推进一份业务数据双端联调，权威服务及备份仍待核验。[V3 审计](admin/PHASE10_DATABASE_COMPATIBILITY.md#v3-小程序工作树核验)

## 2026-12-12 · Phase 9 与 Phase 11 会话管理

- USER-004 补齐按根用户选择的全端会话撤销、行内撤销与审计回读。Playwright 验证平台筛选、混选阻止、权限和只影响目标用户；Vitest 58 项通过。共库实测续期拒绝并定位旧访问令牌边界。原型对照与两档有数据截图已归档，本机预览继续使用原版本。[会话专项](admin/PHASE9_ACCEPTANCE.md#登录会话与撤销)

## 2026-12-12 · Phase 11 V3 真实业务回读

- V3 原生接口创建账户、档期、待办、客户、跟进、收款及对账快照，Admin 独立 MFA 与 RBAC 下读取同一业务源。V3 只读角色使用逐列授权并拒绝过度授予；联调模式关闭业务写入及旧来源的数据回退。旧版部署入口继续使用原连接。下一断点是 V3 业务写入、已签发会话立即撤销的跨端验证和权威环境核验。[回读证据](admin/PHASE11_SHARED_API.md#v3-小程序端写入与-admin-回读)

## 2026-12-12 · Phase 11 V3 用户导出

- 使用 V3 只读身份投影、Admin 双人审批、15 分钟的一次性授权和命令审计完成管理端用户导出。双数据库同 UUID、并发消费、失败回滚、实际文件下载和原模式回归均留证。下一断点为 V3 会话撤销、注销与权威环境核验。[专项验收](admin/PHASE11_SHARED_API.md#v3-用户脱敏导出)

## 2026-12-12 · Phase 11 V3 会话撤销

- Admin 受限会话连接读取 V3 撤销回执，可撤销所选会话或同根账户的多端会话。实际 V3 网关立即拒绝目标访问和刷新令牌。跨库本地审计故障可用相同请求键补记，V3 执行回执保持单份。采用独立可停用的权限脚本，下一断点为 V3 用户注销、财务审批与权威环境核验。[验证记录](admin/PHASE11_SHARED_API.md#v3-原生会话撤销)

## 2026-12-12 · Phase 11 V3 注销预检

- USER-007 读取 V3 用户提交的注销申请和实时在途、未定价、待收、待审调整、对账差额。原型筛选与已有详情抽屉接入真实业务状态，合同核查与申请专属二次身份记录的来源缺口明确显示。打通冷静期前仍需能验证的用户核验及确认记录。[业务预检](admin/PHASE11_SHARED_API.md#v3-注销申请预检)

## 2026-12-12 · Phase 11 V3 财务调整

- 结算表的差额调整经 Admin 发起及独立复核后，写入 V3 原生审批、调整与审计。两端分别核验操作者权限，使用同一账务锁重查版本和余额。临时库验证了扣减、加班增加、旧版本拦截、失败重试以及对既有流水和快照的保护。下一断点为 Admin 发起 V3 月结、用户注销与权威环境核验。[财务联调](admin/PHASE11_SHARED_API.md#v3-财务调整复核)

## 2026-12-12 · Phase 11 Admin 发起 V3 月结

- 既有结算入口支持完整 V3 分组，经独立复核写入原生快照。两端确认复用同一账务版本和对账单。隔离联调验证了用户时区跨月边界、反向复用已有快照、部分选中和未结差额拦截及审计重试。下一断点为用户注销、用户侧数据交付和权威环境核验。[月结记录](admin/PHASE11_SHARED_API.md#admin-发起-v3-月结)

## 2026-12-12 · Phase 12 V3 用户发布网关

- V3 原生会话在独立控制库读取已审批的版本、维护和灰度结果。规则按真实用户来源隔离，V3 白名单在 V3 业务库核验，旧用户源继续使用原受众分支。迁移 10 保留已有规则，历史出现 V3 规则后阻止有损降级。正式 V3 宿主挂载与客户端消费仍待验收。[V3 网关记录](admin/PHASE12_CLIENT_RELEASE.md#v3-原生用户发布网关)

## 2026-12-12 · Phase 12 V3 版本与维护访问

- 已验证批准版本约束作用于 V3 原生业务读写。连续维护使用首次开启时刻，放行条件由原生会话族首次签发时间决定，刷新保留资格。隔离 PostgreSQL 证明被拒写入未落库，并复测控制库失去授权时的响应。执行证据包含真实 V3 接口、Admin 浏览器及旧网关回归。正式启用前需接入客户端版本头、升级和维护提示。[测试与宿主要求](admin/PHASE12_CLIENT_RELEASE.md#v3-版本门槛与维护访问)

## 2026-12-12 · Phase 13 与 Phase 14 本地恢复及全量浏览器复测

- PostgreSQL 16.16 将物理基线与归档 WAL 恢复到独立实例，原库和恢复库分别核对恢复点前后数据及审计。全量 Playwright 9 项通过，保留 66 页两档布局的对照摘要。正式环境与逐页产品验收继续保留待核对状态。[验收记录](admin/PHASE14_RELEASE_ACCEPTANCE.md#v3-版本门槛提交后的复测)

## 2026-12-12 · Phase 9 与 Phase 11 用户增长分析

- DATA-001 的周期、每日分端序列、职业分布及明细取自同一数据库快照。通过 V3 原生登录生成注册数据，在 19 份原生迁移的隔离库验证与旧库隔离。浏览器复测周期、筛选及两档布局。后续核验 V3 迁移 019 新增的账户安全事件与可用审计字段。[增长验收记录](admin/PHASE9_ACCEPTANCE.md#用户增长周期与职业分布)

## 2026-12-12 · Phase 11 V3 账户安全时间线

- USER-005 已读到 V3 原生登录阻断、禁用、恢复、单会话和全端撤销。隔离 API 验证两名管理员的原生复核和状态落库，受限角色读取、后台越权和原复核资料隔离有实测。两档浏览器验证时间线及只读详情。下一断点为用户列表的首次注册端、V3 复核投影及实际隐私证据来源。[账户安全验收](admin/PHASE11_SHARED_API.md#v3-账户安全时间线)

## 2026-12-12 · Phase 10 V3 019 数据库谱系复核

- 在独立 PostgreSQL 19.0 里以两套安装器应用 Admin 11 份、V3 19 份迁移，重跑 V3 并验证双方的基线保护。保存只读字段、摘要和约束，核对会话族、安全事件索引与隐私证据缺口。[目录审计](admin/PHASE10_DATABASE_COMPATIBILITY.md#v3-019-迁移谱系复核)

## 2026-12-12 · Phase 11 V3 用户首次注册端

- USER-001、USER-002、用户审批导出和增长页共用原生首端规则。用户列表的四张统计卡已接上分页前的首端与职业筛选结果。用原生注册、后绑定和存在歧义的隔离样本复测 API，归档筛选与详情实物。下一断点为 V3 登录设备标识及受限复核审计。[首端验收记录](admin/PHASE11_SHARED_API.md#v3-用户首次注册端)

## 2026-12-12 · Phase 11 V3 登录设备尾号

- 登录会话与用户详情读取 V3 安装记录尾号，原生刷新前后对应同一安装。核验受限数据库角色、两档页面与旧数据源会话回归。下一断点为可核验的 V3 复核审计和用户注销证据。[设备验收记录](admin/PHASE11_SHARED_API.md#v3-登录设备脱敏标识)

## 2026-12-12 · Phase 11 V3 账户复核投影

- USER-009 回读 V3 原生审批，USER-005 关联独立复核与原生执行回执。隔离验证了待复核、拒绝、真实执行、缺失执行回执及读取权限撤销。审批正文保留在原库。下一断点为 V3 020 冷静期与证据读取。[原生复核验收](admin/PHASE11_SHARED_API.md#v3-原生账户复核队列)

## 2026-12-12 · Phase 11 V3 020 候选冷静期

- USER-007 可选读取原生冷静期及有效凭据状态，原生决定、审计及身份事件共同验证执行。保留 019 预检回退和 Admin 写入限制。候选运行使用真实 native API 和隔离证据夹具，凭据原文受源库权限保护。真实证据签发与注销后续动作仍需独立联调。[候选回读记录](admin/PHASE11_SHARED_API.md#v3-020-候选冷静期回读)

## 2026-12-12 · Phase 11 V3 用户操作审计

- USER-011 与用户详情标签已能读取原生资料、身份及隐私事件。V3 禁用操作可回查审批及前后账户状态。实测用户级隔离、未经授权角色拒绝、移除资料列权限后的回退，以及两档浏览器详情。[用户审计验收](admin/PHASE11_SHARED_API.md#v3-用户操作审计)

## 2026-12-12 · Phase 11 V3 工作台待办

- DASH-002 汇总本地 Admin 审批和原生 V3 隐私、账户复核待办，保留源记录跳转、权限和稳定分页。020 候选实测原生注销进入冷静期后退出待办。下一断点为核验 V3 原生财务差异和工单的当前状态来源。[待办验收](admin/PHASE11_SHARED_API.md#v3-工作台待办)

## 2026-12-12 · Phase 11 V3 原生对账差异

- 工作台和 FIN-005 共用 V3 当前差异投影。差异详情按精确组进入 FIN-004，已替代、无在用档期的记录退出待办。原生申报、原始账务凭证和已确认快照保留。下一断点为 V3 总览的原生统计及趋势。[对账差异验收](admin/PHASE11_SHARED_API.md#v3-原生对账差异)

## 2026-12-12 · Phase 11 V3 总览数据

- DASH-001 读取原生会话签发去重、近七日趋势、用户各端绑定和业务计数。财务金额沿用 V3 结算来源及页面权限。工作台文案与实际默认时间排序一致。019、020 候选与旧来源各自保留测试证据。[总览验收](admin/PHASE11_SHARED_API.md#v3-总览指标与趋势)

## 2026-12-14 · Phase 11 V3 原生对账差异双人复核销项

- 新增 `finance.difference.resolve` 操作（OpenAPI 扩展至 134 个 Admin 操作），对接 V3 不可变 `reconciliation_difference_resolutions` 表与 `open_reconciliation_differences` 视图。隔离环境完成 59 项受限角色测试、22 项 V3 回归以及 15 项真实 Admin Web 浏览器联调，同时修正注销预检统计未剔除已销项差异的问题。

## 2026-12-14 · Phase 11 V3 四张分析页接入与 Phase 13 生产初始化及 CI

- `ADMIN-DATA-002`（活跃与留存）、`ADMIN-DATA-003`（多端使用分析）、`ADMIN-DATA-004`（档期业务分析）与 `ADMIN-DATA-005`（财务业务分析）接入 V3 只读查询并补充 `business_followups.created_at` 只读列授权，缺少事件源的 `ADMIN-DATA-006` 维持 `503`。
- 新增 `provision.ts --bootstrap-first` 空库单次首位超级管理员初始化入口，统一仓库新增根目录 `.github/workflows/admin.yml`。独立主仓通过 25 项隔离 V3 联调及 59 项受限角色单测，统一云端仓通过 9 项 Playwright 交互回归与跨服务联合测试并已同步上线至 `supdance-prod`。

## 2026-12-14 · Phase 11 V3 身份合并审核只读接入与 Phase 13 生产库运行角色权限收紧

- `ADMIN-USER-008`（身份合并审核）接入 V3 原生 `user_merge_records` 只读队列及实时源账户业务计数（档期、客户、待办、流水、对账单），`merge` 写操作在 V3 只读联调下返回 `409` 拦截。隔离环境通过 17 项真实浏览器场景（含 `ADMIN-DATA-002..005` 与 `ADMIN-USER-008` 双视口渲染）及 25 项接口回滚检查。
- `cundangqi-cloud` 部署初始化脚本 `init-db.sh` 改为对 `cdq_admin_app` 应用 `runtime-grants.sql` 最小权限边界，撤销运行角色对审计表与历史账本的修改/删除权限，并在生产库实时刷新与验证。

## 2026-12-14 · Phase 12 统一用户 API 挂载发布配置接口

- `cundangqi-cloud/services/user-api` 独立挂载 `GET /api/v1/client/release-config`（客户端 OpenAPI 扩展至 90 条路径，保持与 Admin 包零代码耦合），经专用只读角色 `cdq_v3_client_release` 读取 `cundangqi_admin` 中已审批的版本门槛、维护窗口与按 V3 数据源隔离的灰度开关，并返回 `Cache-Control: private, no-store`。
- `tests/unified-bridge.test.mjs` 完整验证未认证 `401`、额外参数 `400`、Admin 双人审批（版本发布、最低版本、白名单灰度、维护模式）后 User API 实时生效，以及撤销只读权限后返回 `503 RELEASE_CONFIG_UNAVAILABLE` 的失效关闭行为。

## 2026-12-14 · Phase 12 统一用户 API 可选版本门槛与维护拦截守卫及 CI 端口稳定性修复

- `cundangqi-cloud/services/user-api` 接入 `ReleaseEnforcementGuard`（由 `RELEASE_ENFORCE_BUSINESS_REQUESTS=1` 显式启用，默认关闭以兼容未带 `X-Client-Version` 的既有客户端），并在 CORS 放行 `X-Client-Version` 请求头，保持与 `@cundangqi/admin*` 零代码耦合。
- `tests/unified-bridge.test.mjs` 实测默认兼容模式、开启强制守卫后的生命周期路由豁免（`/legal/current`、`/auth/refresh` 等）、缺少 `X-Client-Version` 返回 `400`、低于最低版本返回 `426 UPGRADE_REQUIRED`、维护拦截写入返回 `503 MAINTENANCE`（数据库零变更）、已有会话族刷新延续、维护公告更新保持开启时间与关闭重开重置边界，以及控制库失权返回 `503 RELEASE_CONFIG_UNAVAILABLE`。
- 修复 `scripts/database.mjs`（独立仓与统一仓 Admin/User API）使用未检测随机端口且吞掉 PostgreSQL 错误日志导致的 CI 偶发失败，改为操作系统分配空闲端口、端口占用重试与日志保留。

## 2026-12-14 · Phase 13 生产只读发布预检固化与现场核验

- 新增 `infra/deploy/preflight-prod.sh` 只读预检脚本并在 `supdance-prod` 现场执行。结果确认 5 个业务容器健康且仅绑定回环端口、每日 03:00 定时备份正常、TLS 证书有效至 `2027-03-13`、`cdq_admin_app` 全部 5 项最小权限边界通过、11 份 Admin 迁移校验和与仓库一致、5 项 HTTPS 探活达标；仅余 1 项磁盘警告（81%）与 1 项复核人不足阻断（当前 1 名已登记 MFA 超级管理员，双人复核至少需 2 名）。

## 2026-12-14 · Phase 11–14 66/66 路由 V3 全量覆盖、14 份迁移与生产收口

- 完成 `ADMIN-DATA-006`（V3 功能使用分析）、`ADMIN-BIZ-006`（职业资料密文隔离元数据）、`ADMIN-DASH-003` 与 `ADMIN-SYS-007`（双库探针与活跃会话）、`ADMIN-OPS-003`（V3 站内提醒监控）、`ADMIN-OPS-005`（V3 协议与真实同意人数）、`ADMIN-OPS-006`（`12-v3-tickets` 迁移与 V3 客服工单全链路及工作台实时待处理计数）、`ADMIN-AG-001/008/009/010`（`13-v3-agent-audience` 迁移与 V3 智能体连接/撤销/审计/分析隔离），实现 V3 模式下 66/66 受保护路由零 `503`。
- 生产环境已完成 3 条历史冒烟孤儿外键清理、第 2 名 MFA 超级管理员（`reviewer@supdance.com`）登记、Phase 12 `cdq_v3_client_release` 只读桥接上线及双库零错误恢复演练。

## 2026-12-15 · 生产全量上线验收：66/66 受保护 Admin API 路由 HTTPS 实测全通

- `cundangqi-cloud`（`e39b1f2`）已通过 GitHub Actions（运行 `49330593983`）并上线至 `supdance-prod`，应用 Admin 迁移 `12-v3-tickets` 与 `13-v3-agent-audience`（14 份校验和全匹配）及 V3 迁移 `032`，修正 `init-db.sh` 迁移日志版本号提示。
- 生产环境实测全部 **66/66 条受保护 Admin API 路由**（含动态参数详情页与全部 11 条新打通 V3 路由）经真实 HTTPS + MFA 会话访问均返回 `200`（`passed=66 skipped=0 failed=0`），登出后会话立即 `401` 失效；部署后双库隔离恢复演练（`20261214T162231Z`）零错误通过，宿主机 `verify_installation.py`、`retention.py`（`dry-run`）与 `supdance-post-deploy-cleanup --dry-run` 全部通过。

## 2026-12-15 · 统一用户 API 接入单次个人数据导出交付（033-personal-export）

- 从 V3.0 主线移植 `033-personal-export.{up,down}.sql` 与 `PersonalExportController` 至 `cundangqi-cloud/services/user-api`，新增 `POST /api/v1/client/privacy/exports/:id/grant` 与 `GET /api/v1/client/privacy/exports/:id/file`（`X-Export-Token` 单次消费、`Cache-Control: no-store`、双人审批核验、ZIP 内含 `personal-data.json` 与 `schedules.csv`、`profile_audit_events` 审计留痕），客户端 OpenAPI 同步扩展至 107 条路径。
- `services/user-api` 构建（6 包）、单测（26/26）、契约校验、仓库密钥扫描（687 文件）及 `tests/unified-bridge.test.mjs`（含未审批 `409 EXPORT_NOT_READY`、双人审批后签发 `200`、ZIP 下载 `200` 与令牌重放 `409` 拦截）全部通过。

## 2026-12-15 · 统一用户 API 补齐注销冷静期与待审批隐私申请撤回接口

- `cundangqi-cloud/services/user-api` 新增 `POST /api/v1/client/privacy/requests/:id/cancel`（零新增迁移，复用 `privacy_requests.status='cancelled'` 与 `cooling_until` 约束），支持本人撤回 `pending` 隐私申请及尚在冷静期内的 `approved` 注销申请，清空 `cooling_until` 并写入 `profile_audit_events`（`privacy.<kind>.cancelled`）；已过期冷静期返回 `409 COOLING_EXPIRED`，不可撤回状态返回 `409 REQUEST_NOT_CANCELLABLE`。客户端 OpenAPI 同步更新至 108 条路径。
- `services/user-api` 单测（26/26）、契约同步校验、`tests/unified-bridge.test.mjs` 与密钥扫描（687 文件）全部通过。

## 2026-12-15 · 注销 15 天冷静期到期合规自动匿名化作业（034-deletion-anonymization）

- 新增可回滚迁移 `034-deletion-anonymization.{up,down}.sql`（在 `protect_credential()` 中仅对已转为 `deleted` 且受事务级 `cdq.anonymizing_user` 守护的账户放行凭证擦除，并新增到期注销部分索引 `privacy_requests_due_deletion_idx`）与后台定时作业 `DeletionAnonymizationWorker`（注册于 `services/user-api/apps/api/src/main.ts`，按 60 秒间隔轮询，使用 `FOR UPDATE OF r SKIP LOCKED` 与用户级 advisory lock 防止并发冲突）。
- 严格按合规标准执行：仅对通过双人独立审批且满 360 小时（15 天）冷静期到期的注销申请生效；擦除个人资料（`user_profiles` PII 清空并保留时区/币种骨架以保障历史对账视图，`user_professional_profiles`/`user_body_profiles`/偏好/提醒删除）、登录凭证（`user_identity_credentials` 删除，存在已合并冲突外键引用时做不可逆哈希与密文覆写）与全部会话及临时登录凭据（`user_sessions`、`user_installations`、`weapp_fetch_tokens`、`wechat_qr_login_sessions`、`social_oauth_tickets`、`user_phone_verifications`、`personal_export_grants`、`export_jobs.content`）；完整保留脱敏 `Root ID`（`users.status='deleted'`、`reserved_codes` 永久占位）、财务流水与财务审计日志（`transactions`、`payment_records`、`financial_audit_events`、`reconciliation_*`）及不可变审计留痕（追加 `user_identity_events.account_anonymized` 与 `profile_audit_events.privacy.deletion.anonymized`，同步更新 `v3-user-audit.ts` 白名单）。
- 已通过 `services/user-api` 001..034 迁移往返演练、26 项单测、类型与 ESLint 检查、Admin 类型与 ESLint 检查、`tests/unified-bridge.test.mjs` 跨服务全链路合规验证（含活跃账户防删凭证、未审批与未到期拦截、13 张表擦除验证、旧令牌 401、财务流水与审计保留、Admin 详情/审计/注销队列读取）及 690 文件密钥扫描。

## 2026-12-15 · Web 工作台接入 Phase 12 版本头与发布配置消费

- 更新 `apps/web/config.js`（新增默认 `CLIENT_VERSION: "1.0.0"`）、`apps/web/src/api-client.js`（所有客户端请求自动携带 `X-Client-Version` 请求头并暴露 `releaseConfig()`）、`apps/web/src/workspace-entry.js`（登录后请求 `GET /api/v1/client/release-config`，按后台审批结果渲染强制升级弹窗、阻断维护弹窗或允许既有会话的维护横幅，正常态零样式侵入）与 `apps/web/workspace/index.html`（刷新静态脚本版本号）。
- 独立 Admin 主仓同步更新 `packages/domain/src/core/v3-user-audit.ts` 审计动作白名单并通过类型检查与 ESLint。

## 2026-12-15 · 管理后台接入原生 TLS SMTP 并移植 `www.supdance.com` 邮件配置

- 新增零依赖原生 TLS/STARTTLS SMTP 发信模块 `services/admin/apps/api/src/security/mailer.ts`，接入 `POST /api/v1/admin/auth/reset/request` 管理员密码重置流程（保留 `ADMIN_MAIL_URL` + `ADMIN_MAIL_TOKEN` 兼容回退），并在 `infra/deploy/docker-compose.yml` 与 `release-preflight.mjs` 补齐 `ADMIN_SMTP_*` 配置透传与校验。
- 新增本地模拟 SMTP 测试 `services/admin/tests/mailer.test.ts`，通过依赖边界检查、单测、ESLint、类型检查与 692 文件密钥扫描；并在 `supdance-prod` 服务端原位移植 `www.supdance.com` 腾讯企业邮 SMTP（`smtp.exmail.qq.com:465`，TLS，`support@supdance.com`）至 `cundangqi` 生产 `.env`（全程不落盘明文日志），上线后通过 `verifySmtpConnection()` 真实 TLS + SMTP AUTH 握手核验。

## 2026-12-19 · App 管理菜单与微信分享封面配置 · verified（本机）

- 按用户确认的三级树在「App管理」下新增同级「App统一管理 / 小程序管理 / iOS管理 / 安卓管理」导航；「分享封面管理」是小程序下唯一三级项。页面沿用 Admin 设计系统，包含好友转发、朋友圈 HTTPS 地址、预览、变更原因及审计。
- Admin 迁移 `16-app-share-covers` 新建单例配置并预置 revision 0；Admin API 对齐 `ADMIN-APP-002` 角色边界和 `apps:edit` 二次验证，拒绝非 HTTPS、查询参数和陈旧 revision，成功写入审计。V3 客户端只读授权仅能读取封面列。
- 用户 API 新增公开 `GET /api/v1/client/app-share-covers`，匿名读取当前公开图地址；配置桥不可用时返回 503，客户端缓存或回退内置封面。小程序在启动、前台恢复或分享页重新显示时刷新（每进程 60 秒 TTL），好友分享与朋友圈分享分别消费此配置。
- 本机验证：Admin `typecheck`、OpenAPI/71 页权限覆盖检查、Next 构建；Admin 隔离 API（查看/编辑角色、URL 校验、陈旧 revision 冲突、审计）；Admin 数据库 00–16 上行/重入/回退至基线/重放；User API 类型与 OpenAPI 检查、公开只读双库桥集成 4 项；Mini 类型检查、分享缓存/回退/didShow/60 秒刷新 5 项 + HTTPS 契约 1 项、微信构建（55 路由）；Playwright `tests/app-share-covers.spec.ts` 1/1 通过，含三级菜单、保存与 390px 首开标签可见/无横向溢出。截图： [桌面 1440](evidence/app-share-covers/desktop-1440.png)、[窄屏 390](evidence/app-share-covers/mobile-390.png)。
- 状态：Admin 配置页/API/用户只读接口已在生产部署并验证；小程序源码本机构建通过但体验版/正式版未上传，真实好友转发与朋友圈分享仍未验收。封面图片需托管在小程序合法域名下的公开 HTTPS 地址；当前没有对象存储上传入口。

## 2026-12-19 · App 管理与分享封面生产部署 · verified（Admin/API）

- 生产数据库在切换前以 `pg_dump -Fc --no-owner --no-acl` 备份，两个 dump 的 `pg_restore --list` 与 SHA-256 均通过。Admin 迁移 `16-app-share-covers.up.sql` 事务应用，校验历史增至 17 条；`cdq_admin_app` 仅获配置字段 SELECT、INSERT(id) 和所需列 UPDATE，`cdq_v3_client_release` 仅获 id、两张图地址和更新时间 SELECT。`SET ROLE` 实测读/冲突插入路径成功并回滚；配置为 NULL/NULL、revision 0。迁移摘要 `a345e5697fe6f7c5b2876aa8517c8593c4d59992e3484f8d41821399292d4295`。
- 第一次切换的 R1 镜像因生产启动 controller 清单遗漏而自动回滚；之后检测到并保留并发发布的 `admin-password8-20261219T080130Z`。R3 重新基于当时真实运行的 Admin API `b06ed147…` 和 Admin Web `017bf10e…` 构建，保留八位密码改动；独立 QA 复核通过。当前运行镜像：User API `ba5611c2868a`、Admin API `bc64ed242947`、Admin Web `6dcaf94e1918`。
- 路由根因修复在 `apps/api/src/main.ts` 将默认及生产 `start()` 共用同一 `adminControllers` 注册表，包含 `AppShareCoversController`。本机 `pnpm exec turbo run build --filter=@cundangqi/api --concurrency=3` 通过（6/6 tasks），`pnpm exec vitest run tests/app-share-covers.test.ts` 通过（1 file / 1 test）；远端 R3 Admin API 与 Web 构建均成功。独立 QA 核验 controller、权限边界、密码八位基线、镜像 ID 与 71 条路由构建。
- 生产 HTTPS 验收：`GET /api/v1/client/app-share-covers` 为 200、`Cache-Control: no-store`，两地址与更新时间为空；匿名 `GET /api/v1/admin/app-share-covers` 为 401（证实受保护路由已注册）；`/apps/mini_program?appTab=sharing`、`/apps`、`/look-login` 均为 200。五个业务容器健康，Admin 迁移校验 17/17、最小权限及双超管检查通过。
- 发布后 `preflight-prod.sh` 0 失败、2 提醒（根分区 82%；以 root 检查时看不到 ubuntu 的 backup cron）；`verify_installation.py` 通过。`retention.py` 默认 dry-run 成功、actions=[]、protected paths 均保留；`supdance-post-deploy-cleanup --dry-run` 成功、actions=[]、docker_prune={}。未执行全局 prune。
- 两次候选/公网匿名 Admin 封面路由探测按现有 `AdminAuthGuard` 规则写入了 2 条 `AppShareCoversController|get|denied` 安全审计（request IDs `2558f85e-e3d1-4b5c-b6c9-46d47a5d9313`、`671f1eea-c74b-4797-9a03-d1d247ced50f`）；配置仍为 NULL/NULL、revision 0，没有封面设置被保存。对应短时 rate-limit bucket 已过期。
- 小程序源码端分享配置消费已通过本机 TypeScript、5 项缓存/回退/didShow 测试、1 项 HTTPS 契约和 55 路由构建；当前 `dist/common.js` 包含新 endpoint。但 0.1.8 上传任务 `confirmation_upload_9538be3c-d2bd-44e1-bf7f-5c41f126fefa` 的记录时间为 12:17，分享源码 14:07 才修改、dist 14:26 才构建，不能证明该 pending 上传快照包含新代码。按 wechatide-skill 规则不重复发起上传；需先由账号持有人在微信开发者工具处理旧 task，再上传本次候选。当前线上小程序仍使用内置封面，真实好友/朋友圈分享 `not_run`；正式提审/发布未执行。发布 receipt 和 HTTP/预检证据保存在生产 `stack/backups/app-share-covers-20261219T073825Z/`。产品签收 `accepted` 待业务负责人。

## 2026-12-19 · 管理员密码重置与 8 位规则

- 生产账号 `support@supdance.com` 已按账号持有人要求重置密码，事务写入 `password_reset_operator` 审计，原有效会话和重置码均为 0。生产 HTTPS 登录、超管身份回读和退出均返回 200；密码未写入项目或证据。
- 本机新密码共享契约、Web 改密/重置、管理员开通脚本和 OpenAPI 改为至少 8 字符、最长 128；按只保留长度限制的要求移除原有常见口令列表，保留非空、原有登录限流、会话、MFA 与哈希处理。现网规则仍为 15 位，规则发布等待批准。
- 修正两项测试对旧版 16 个迁移的断言，并明确校验本工作树既有的 `16-app-share-covers.up.sql`；全量 Vitest 16 文件 66 项通过。浏览器在 390、1280、1440 宽度验证改密/重置与 8 位密码登录，类型、Lint、构建和 OpenAPI 检查通过。基于现网 Admin 镜像源码构建了不含其他未发布改动的本机候选。
- 项目 `pnpm check` 的原型元数据偏差仍未通过；现有三个业务页面列名与原设计源不一致，未覆盖。独立 QA 人员签收、认证页面原型对照和生产 8 位规则发布均未完成，故本轮尚非 `accepted`。[执行证据及断点](evidence/password-policy-20261219/README.md)

## 2026-12-19 · 管理员 8 位密码规则生产发布 · verified

- 用户明确批准后发布 `admin-password8-20261219T080130Z`。先等待并发分享封面发布释放管理后台及全站维护锁；随后基于实际运行镜像制作最小增量，备份并校验 Admin 数据库，保留 API/Web 原镜像回滚标签，仅切换 Admin 两个容器。切换前后均为 17 份 Admin 迁移，用户 API 镜像未变，本次无数据库迁移。
- 候选容器测试通过后切换。生产 HTTPS 登录、超管身份、7 字符拒绝、8 字符通过格式校验但因故意错误的旧密码被拒绝、退出和会话失效均通过；真实 Chrome 验证改密和重置页面在 390/1440 宽度显示最少 8 位且账号可登录。完整 8 位改密成功路径在本机隔离数据库与浏览器验证，未在线上再次更改用户密码。
- 宿主机安装保护、保留策略 dry-run 和部署后清理 dry-run 均成功，没有执行清理。[生产部署、浏览器和保留策略输出](evidence/password-policy-20261219/README.md)。原型元数据检查、独立 QA 及认证页原型视觉终验仍未关闭，故项目总体尚非 `accepted`。
