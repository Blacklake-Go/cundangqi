# 官网隐私声明与服务条款断点

目标：使用用户指定《UI-第五版，变化比较大.zip》中 05_12_privacy_policy 和 05_11_terms_of_service 全部正文，适配官网并连接页脚，提供独立网址。

状态：implemented / verified；accepted=pending；生产部署=pending（按用户提供的治理第10条待明确批准）。

范围：新增 apps/web/privacy/index.html、terms/index.html、assets/legal.css；首页仅替换两个页脚按钮为链接。静态页面无需登录、无 API 依赖。保留既有静态 Web 架构与登录协议流程。未更改原文的加密等承诺，其真实性不属于本次正文搬运验收。

源码复用：直接复用两份原型的 main/section/article、文字、CSS tokens 和生成样式；移除小程序状态栏、菜单和会员模拟脚本，改为网站返回首页导航；宽屏容器最大896px，窄屏保留原有卡片和排版。

验证：node --test tests/web-legal.test.cjs，退出0，1/1通过。两页×390/1440视口，验证原文完全一致、HTTP200、无横向溢出、首页页脚导航、两页互跳、返回首页、无模拟脚本。node --check tests/web-legal.test.cjs、定向git diff --check均退出0。静态页面无TS或构建步骤；后端单测/集成、全仓typecheck/lint/build为not_run（未修改后端/TS）。视觉证据与原始测试输出在 .audit/web-legal/。独立 QA 逐段对比隐私26段、服务协议16段一致，并查看手机和桌面截图，无阻断；独立QA没有重复执行浏览器用例。

发布候选：.audit/web-legal/release/。基于本次HTTP读取的真实线上首页，只替换两个页脚按钮，避免带入其他工作树改动。候选摘要 release-sha256.json；线上原首页 production-index-before.html。

上线前：核验真实挂载与线上首页摘要未漂移；备份目标首页和已有目标路径；获批后仅发布4文件，不迁移数据库，不重启服务。首页最后替换。回滚恢复首页和先前目标文件。

目标公网地址（尚未上线）：https://todo.supdance.com/privacy/、https://todo.supdance.com/terms/。
本机预览：http://127.0.0.1:4179/privacy/、http://127.0.0.1:4179/terms/。
下一步：等待静态生产发布批准，部署后验证真实公网正文、页脚、手机桌面及登录入口。

## Production checkpoint 2026-12-21

User explicitly approved this release. Published exactly four static files after verifying homepage baseline SHA, container mounts and retention policy. No service restart or database changes. Homepage backup: /home/ubuntu/cdq-legal-release-20261221/rollback/index.html. Uploaded archive removed; rollback and deployment evidence retained.

Public HTTP: homepage, privacy/, terms/ and assets/legal.css return 200 and match candidate SHA256. Login entry returns 200. Independent QA verified all four public responses and both homepage footer links.

Public Chromium E2E: CDQ_LEGAL_BASE=https://todo.supdance.com node --test tests/web-legal.test.cjs; exit 0; 1/1 passed, duration 53936ms. Both pages at widths 390 and 1440 passed source text equality, no horizontal overflow, footer navigation, cross-document links and return-home checks. Evidence: .audit/web-legal/production/.

Status: implemented / verified / accepted for requested content and website navigation. Production published; Git commit not created. Real external login and full backend regression: not_run.

Post-deploy retention checks: verify_installation.py exit 0; retention.py default dry-run exit 0; supdance-post-deploy-cleanup --dry-run exit 0. Logs archived in .audit/web-legal/production/. No cleanup apply performed.

## Header and dark theme follow-up 2026-12-21

Request: match the current public website header and dark theme. Reused the live homepage header DOM, fonts, logo, navigation, locale menu, help/platform modals, brand gradient and surface styles. Narrow viewports collapse the language label. Navigation anchors point to homepage sections; legal copy stays Chinese when navigation language changes. Added scroll-state handling.

Modified: privacy/index.html, terms/index.html, tests/web-legal.test.cjs. Added shared assets/legal-header.js, legal-header.css, legal-dark.css. Local logo-144.webp mirrors an existing public asset and was not deployed.

Local verification: node --test tests/web-legal.test.cjs exit 0, 1/1 passed (22786ms); node --check and focused diff checks passed. Added tests for logo loading, 88px header, current #05060C background, gradient surface, dark cross-document button, language changes, help, mobile menu and scroll state. Independent QA passed both pages at 390/1440 widths. Evidence: .audit/web-legal-dark/. First run caught a background specificity issue, fixed and rerun. Visual inspection caught a light cross-document button, fixed and rerun.

Published exactly five files under the existing authorization for these two pages. Homepage and login were not changed. Backup: /home/ubuntu/cdq-legal-dark-20261221/rollback/. Public responses for all five files match manifest.json; independent public HTTP QA passed. Uploaded archive removed. Production screenshots and browser outputs: .audit/web-legal-dark/production/.

Production browser E2E: exit 0; 1/1 passed; duration 48546ms. Both pages at 390/1440 passed content, layout, logo, scroll header, navigation, locale and modal tests. Task status: implemented / verified / accepted. No Git commit created; full backend and real external login tests not_run.

Post-deploy checks: verify_installation.py exit 0; retention.py default dry-run exit 0; supdance-post-deploy-cleanup --dry-run exit 0. Logs retained with the server deployment record and copied to production evidence. No cleanup apply executed.

## Borderless buttons follow-up 2026-12-21

Request scope: remove visible button strokes from both legal pages, including their shared header and dialogs. Only assets/legal-dark.css changed. Button borders are transparent in normal/hover/pressed states and button shadows removed. Keyboard focus-visible outline remains accessible. Document/card borders stay unchanged.

Local browser check: .audit/web-legal-borderless/check.cjs; exit 0; 60 button-state assertions passed across both pages at widths 390 and 1440, plus keyboard focus and cross-document links. Independent QA checked dialog buttons and retained card borders; passed.

Published the single CSS file after checking production baseline SHA. Rollback: /home/ubuntu/cdq-legal-borderless-20261221/legal-dark-before.css. Homepage is outside this change. Screenshots and logs: .audit/web-legal-borderless/. Git commit not created. Full backend regression not_run (CSS-only change).

Public browser validation: exit 0; 60 button-state checks passed at 390/1440 on both pages, including keyboard focus and cross-links. Status: implemented / verified / accepted for this CSS change.

Post-deploy retention checks: verify_installation, retention dry-run and cleanup dry-run all exit 0. Server evidence archived at .audit/web-legal-borderless/production/server-evidence.tar.gz.

## Homepage borderless follow-up 2026-12-21

User explicitly requested matching borderless buttons on the homepage and approved direct production deployment. Added only three CSS rules to the live homepage candidate; local apps/web/index.html receives the same rules without replacing its other changes. Selector covers all 20 native buttons and 5 button-style links, including menus/dialogs; preserves two interactive article-card borders and keyboard focus-visible outlines. No content or runtime changes.

Candidate vs live baseline: identical after removing the CSS addition. Local browser suite .audit/home-borderless/check.cjs passed 132 normal/hover/pressed checks across 390 and 1440 widths, menu and dialog interactions, keyboard focus, card borders and no JS errors. Independent QA passed all 25 button computed styles including hidden controls. Focused git diff --check passed.

Published only index.html after asserting production baseline SHA; backup: /home/ubuntu/cdq-home-borderless-20261221/index-before.html. Candidate manifest, baseline, screenshots and logs: .audit/home-borderless/. Full backend/real account login regression not_run (CSS-only change); no Git commit created.

Homepage production verification: public browser suite exit 0, 132 button-state assertions passed at 390/1440, menus/dialogs/keyboard focus/card borders/no JS errors all passed. Independent public QA: HTTP200, release SHA matches, all25 buttons transparent borders and no shadows. Homepage, legal pages and login entry return200. Post-deploy verify_installation, retention dry-run and cleanup dry-run all exit0. Server evidence archived in .audit/home-borderless/production/server-evidence.tar.gz. Status: implemented / verified / accepted.

## Git scope and reproducible checks

This task commits only the homepage footer links/button CSS, the two legal pages and their required assets, tests and evidence. Existing unrelated homepage font/image changes and all other worktree changes remain uncommitted. The homepage integration baseline already differs from production; this commit does not replace the existing homepage theme.

Original legal reference HTML is preserved under tests/fixtures/legal-reference. Browser tests require Playwright with Chrome available. Set CDQ_PLAYWRIGHT_MODULE to an existing Playwright package directory when it is not installed in the current checkout.

Commands (start the static server first):
```sh
python3 -m http.server 4178 --bind 127.0.0.1 --directory apps/web
node --test tests/web-legal.test.cjs
node tests/web-legal-borderless.cjs
node tests/web-home-borderless.cjs
```
For production checks use CDQ_LEGAL_BASE, CDQ_BORDERLESS_BASE or CDQ_HOME_BASE=https://todo.supdance.com respectively. Versioned production logs, independent QA reports and screenshots are in docs/evidence/legal-pages-20261221 relative to apps/web.

Commit verification: portable Playwright module setting and checked-in original reference HTML were exercised against production; node --test tests/web-legal.test.cjs passed 1/1, exit0, 39542ms. Three browser scripts and legal-header.js passed syntax checks; staged diff passed whitespace checks. Source-only trailing whitespace was normalized before commit; no additional production deployment was performed.
