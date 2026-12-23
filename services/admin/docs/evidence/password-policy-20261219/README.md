# 管理员密码规则与生产重置 · 2026-12-19

## 状态与范围

- 账号持有人指定的生产密码重置：`verified`。只读核实 `support@supdance.com` 为 active 超级管理员；使用已有 Scrypt 格式更新其凭据，在同一事务撤销有效会话、使未到期重置码失效并追加 `password_reset_operator` 审计。事务实际影响旧会话 0、重置码 0。HTTPS `login=200`、超管 `me=200`、`logout=200`。密码原文没有写入本工作区、命令行参数或测试证据。
- 8 位规则：本机和生产均 `verified`。经用户明确批准，发布 `admin-password8-20261219T080130Z`，实际现网改密和重置页面的最小长度已为 8。
- 本机共享 `newPasswordSchema` 接入现有改密、邮件重置、管理员开通和哈希处理。规则为最少 8、最多 128 字符，拒绝纯空白，移除既有常见口令列表；保留原登录限流、会话撤销、MFA 及角色校验。降低密码门槛会增加弱口令被猜测的风险，尤其适用于密码直登的超管。
- 本轮不执行生产数据库迁移，不改生产服务配置。此前已有工作树改动均保留；基于当时运行的镜像源码仅叠加本次两处代码变化，用作候选构建并发布。

## 本轮修改文件

- 密码规则与界面：`packages/contracts/src/auth.ts`、`apps/admin/src/SignIn.tsx`、`scripts/provision.sh`。
- 验证：`tests/security.test.ts`、`tests/browser.spec.ts`、`tests/runtime-role.test.ts`、`tests/release-preflight.test.ts`。
- 契约和记录：`docs/admin/openapi.json`、`docs/admin/SECURITY.md`、`docs/TASK_STATE.md`、`docs/PROGRESS_LOG.md`、`docs/KNOWN_ISSUES.md` 与本证据目录。

## 实际验证

- `pnpm test`：16 个文件、66 个测试通过，见 [完整输出](unit-integration.txt)。起初有两项测试仍断言 16 个迁移；本机已有经过此前演练的 `16-app-share-covers.up.sql`，校正为 17 并增加该迁移存在性断言后全量复测。7 项认证专项覆盖 7/8 字符、Unicode 边界、8 字符重置及改密、旧会话撤销和登录。
- `pnpm typecheck`：16/16 个 Turbo 任务通过；之后修改测试文件，重新执行 `pnpm exec tsc -p tests` 通过。`pnpm lint` 和后续相关文件 ESLint 均通过。`pnpm build`：9/9 个任务通过。
- `pnpm contract:check`：[输出](contracts.txt) 显示 136 个 Admin 操作与 71 页契约检查通过。OpenAPI 仅同步改密与重置两个密码最小长度字段。
- [真实 Chrome E2E](e2e-chrome-final.txt)：隔离 PostgreSQL 和真实组件中，8 字符改密、退出后登录和重置页提示通过；390px 无横向溢出。首次使用默认 Chromium 失败是因本机未安装 Playwright 对应浏览器，随后使用系统 Chrome 重跑通过。
- 页面参考：发布前生产重置页 [390](production-reset-390.png)、[1280](production-reset-1280.png)、[1440](production-reset-1440.png)；本机重置页 [390](reset-390.png)、[1280](reset-1280.png)、[1440](reset-1440.png)；本机改密页 [390](change-390.png)、[1280](change-1280.png)、[1440](change-1440.png)。人工对照页面，除提示由 15 改为 8 外未见布局差异。这里的现网参考不是原型截图，不能替代原型视觉终验。
- [生产 API 与发布输出](production-deploy.txt)：真实账号登录及超管身份返回 200；7 位输入返回 400，8 位输入通过格式校验后因故意错误的当前密码返回 401；退出后旧会话返回 401。生产未实际更改为另一组 8 位密码，成功路径已在隔离环境验证。
- [生产 Chrome 输出](production-browser-final.txt)：真实账号登录、[改密页 390](live-change-390.png)、[改密页 1440](live-change-1440.png)、[重置页 390](live-reset-390.png)、[重置页 1440](live-reset-1440.png) 和退出均通过。页面截图不包含密码。
- [服务器保留策略输出](production-retention.txt)：`verify_installation.py`、`retention.py` dry-run、`supdance-post-deploy-cleanup --dry-run` 均成功，未删除文件。
- `pnpm check`：[失败输出](governance.txt)。源码和 71 条 Next 路由检查通过，设计提取比对 `pages.json` 时失败。只读对比确认 `ADMIN-DASH-001`、`ADMIN-USER-001`、`ADMIN-USER-007` 的业务列名与设计源存在此前已记录的差异；为保留现有功能未覆盖。独立 QA 人员签收与认证页原型视觉终验均为 `not_run`。项目整体验收不可标为 `accepted`。

## 发布与恢复断点

- 基线：切换前生产 API 镜像为 `sha256:7342b3e973535fbbfbf09cf31179571a047ac6215133bf2d61133cf11288b235`，Web 为 `sha256:e06fc41c0d279cd2b1583fcd1c8e53b749fa9f93ed5136f701704e095a13389e`；回滚标签均为对应镜像的 `rollback-admin-password8-20261219T080130Z`。发布后分别为 `sha256:b06ed14750489342933e1f8e246089f76f1e2f44780023e4d73529b835a15464` 与 `sha256:017bf10efe6c33edd7814b62403d2c9ff1b9733e8135f369b161fccf654f6ade`。
- 从现网 Web 镜像提取组件和包源码，在 `.local/password-policy-candidate-20261219` 仅叠加 `SignIn.tsx` 和共享契约改动，使用锁文件与 pnpm 供应链检查安装依赖并 [构建通过](candidate-build.txt)，未把工作区的分享封面等未发布改动带入候选。生产编译后的认证契约与候选的差异仅为 15→8 和移除常见口令列表；原有超管会话逻辑一致。
- 已在 `/home/wwwroot/AI/domain/cundangqi.supdance.com/web/stack/backups/admin-password8-20261219T080130Z` 保留 0600 Admin 数据库备份、校验和、构建日志和发布回执；两个候选均基于切换前镜像构建，并在切换前通过隔离验证。本次发布持有 `/run/lock/cundangqi-admin-release.lock` 与 `/run/lock/supdance-maintenance.lock`；并行分享封面操作留下的 17 份 Admin 迁移及用户 API 镜像在切换前后保持不变。
- 另一个分享封面待发布候选由旧后台镜像构建，尚未包含本次 8 位规则；后续发布该候选前必须合入本次规则、重新构建并验证，不能直接覆盖现网。
- 已按项目要求记录断点；被用户点名的 `$supdance-agent-control` 技能在本机未找到，按现有项目治理文件继续，没有声称使用该技能。
