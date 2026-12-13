# 存档期 Admin｜分阶段实际实施计划

| 阶段 | 实施范围 | 验收门禁 |
|---|---|---|
| Phase 0 | ZIP/仓库审计、71 路由注册、57/14 页面差异、设计 Token | 71/71 路由清单完整，现有代码无覆盖 |
| Phase 1 | Monorepo、Admin Auth、MFA、RBAC、审计 | 登录/MFA/403/权限测试通过 |
| Phase 2 | Admin Shell、Design System、57 页还原、14 页补齐 | 页面视觉对照和交互验收 |
| Phase 3 | Dashboard + Users | 多端身份、注销/合并/导出/审计真实可用 |
| Phase 4 | Business + Finance | 财务口径、只读监管、调整审批正确 |
| Phase 5 | Apps + Releases + Feature Flags | 多端配置、灰度、审批、回滚可用 |
| Phase 6 | Operations + Analytics | 公告、通知、协议、工单、真实指标 |
| Phase 7 | AI Agent Hub | 11 页、Scope、Sandbox、连接、审计可用 |
| Phase 8 | System + Security + Release | 71 页验收、安全测试、备份恢复 |

每阶段交付：Page ID、修改文件、API、Migration、截图对照、测试命令与结果、阻塞项、Git commit。
代码完成=IMPLEMENTED；测试通过=TESTED；产品验收=ACCEPTED。
