# 存档期 Admin 完整应用开发提示词 V2.0

本包基于最新上传的 `stitch_cundangqi_admin_console.zip` 静态审计生成。它是开发规范，不代表应用已实现。

文件：
- MASTER_ADMIN_DEVELOPMENT_PROMPT.md
- ADMIN_IMPLEMENTATION_AUDIT.md
- ADMIN_ROUTE_REGISTRY.md
- ADMIN_API_DATABASE_BLUEPRINT.md
- ADMIN_ACCEPTANCE.md
- ADMIN_PHASED_EXECUTION_PLAN.md
- SOURCE_*.md（原始规范副本）

使用：将最新 UI ZIP 放入项目 `design-source/`，本包解压至 `docs/admin/`，将 MASTER 提示词交给 Codex。第一轮必须执行 Phase 0，先审计真实仓库，不得覆盖现有代码。

当前 UI ZIP 实际有 57 个 HTML；71 页 Sitemap 中有 14 页无 HTML（SYS 9 + AUTH 5），需按规范补齐。
