# 存档期 Admin｜完整应用验收清单 V2.0

## 页面
- [ ] 71/71 Page ID 注册
- [ ] 57 HTML 逐页实现
- [ ] 14 缺 HTML 页面补齐
- [ ] 所有路由可访问
- [ ] 面包屑和侧栏高亮正确
- [ ] 动态参数校验
- [ ] 403/404
- [ ] 返回列表保留筛选分页
- [ ] 页面跳转闭环

## 视觉
- [ ] 1440×900 对照
- [ ] 1280px 适配
- [ ] 240px Sidebar / 64px Topbar
- [ ] Design Tokens 一致
- [ ] 深浅主题
- [ ] 表格横向滚动、底部滑动条、批量操作条
- [ ] Drawer/Modal 还原
- [ ] 空/加载/错误/无权限
- [ ] reduced motion

## 安全
- [ ] 管理员与普通用户账户分离
- [ ] MFA 和 step-up
- [ ] 8 角色、7 动作
- [ ] 后端强制 RBAC
- [ ] 未知权限默认拒绝
- [ ] 敏感字段默认脱敏
- [ ] 临时解密权限、工单、原因、审批、审计
- [ ] 无 Impersonation
- [ ] 高危双人审批
- [ ] 审计 append-only

## 业务
- [ ] 用户跨端按 user_id 去重
- [ ] 档期/待办/客户/商务跟进 API
- [ ] 报价/应收/实收/调整/支出分离
- [ ] 财务流水不可直接改写
- [ ] 对账快照不可变
- [ ] AI Hub 对象边界正确
- [ ] Tool 沙箱与生产隔离
- [ ] 未验证平台不显示已接入

## 工程
- [ ] OpenAPI 3.1
- [ ] Client/Admin API 隔离
- [ ] Migration 可回滚
- [ ] 外键/唯一约束/索引
- [ ] DTO 校验、分页、request ID
- [ ] 幂等写入
- [ ] lint/typecheck/unit/integration/build
- [ ] Playwright E2E
- [ ] Route coverage 71/71
- [ ] RBAC coverage
- [ ] dependency boundary
- [ ] secret scan
- [ ] 备份恢复演练
- [ ] dev/staging/prod 隔离
