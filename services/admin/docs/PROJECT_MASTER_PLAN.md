# 存档期 Admin V2.0

2026-12-12。以 docs/admin/MASTER_ADMIN_DEVELOPMENT_PROMPT.md、ADMIN_PHASED_EXECUTION_PLAN.md、ADMIN_ACCEPTANCE.md 为目标。仅开发 Admin，用户端目录为空边界。先用 ZIP、路由和权限三方校验及 CI 固定范围，再搭建身份、会话、审计、数据库，接入 57 份 HTML 与 14 个缺页。随后按用户、财务、产品、运营分析、AI、系统分阶段接入真实服务。每阶段保留一次以上本地提交，独立 QA 和开发分离。未取得人工验收不标记 accepted。

## 接管审计
当前目录起初无 .git、AGENTS.md、源码、TASK_STATE、历史测试、数据库 URL 或本地 PostgreSQL CLI。遵守本会话 AGENTS 指令。相邻小程序仓库 main e14216a 有未提交改动，仅读取其 27 表 SQL 契约和历史文档，历史用例不计入 Admin。其 MASTER_DEVELOPMENT_PROMPT.md 描述小程序首发，非本端阶段依据。此工作区新建独立 feat/admin-v2 分支，无远端。保留原文件，设计包副本只读。00-baseline 仅为空库准备，取自相邻仓库 database/migrations/0001_init.sql，移除不必要的 pgcrypto 扩展声明。禁止在已有业务库盲目重放。未连接生产或远端服务。

## 风险和实施顺序
- 以 SOURCE_ADMIN_71 标题和正式路径为准。与 TURBOREPO 双重校验，页面同时检查允许角色和权限，多个键以第一个决定页面准入，写操作另验。财务调整、维护、角色权限和全局设置对超级管理员在登录会话内免重复验证，其他角色保留 15 分钟确认窗口。
- 管理员身份独立。根据 2026-12-15 的用户决定，超级管理员以密码认证，其他角色以密码加 TOTP 认证并支持单次恢复码。继续使用密码哈希、Host-only Cookie 和写请求来源校验。所有受保护 API 通过 Nest 守卫和 Domain 校验，审批和执行同事务，拒绝自批。审计追加写入，无外部 WORM 承诺。[认证与发布边界](admin/SECURITY.md#2026-12-15--超管密码认证)
- 按编号增量 SQL，独立事务和摘要检查，禁止 ORM 自动同步。降级先备份并在隔离副本验证，不能丢业务或审计数据，线上迁移与恢复须另行授权。
- 原型脚本只用于分析。业务数据一律经 Admin API，未连接的账号、平台、监控、发布服务不得呈现假成功。页面、业务、权限、视觉、迁移与备份分别验收。
