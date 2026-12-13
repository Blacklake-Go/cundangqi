# 存档期 Admin｜`packages/admin-permissions` 权限常量与路由守卫契约

## 1. 角色枚举与权限动作模型

```ts
export const ADMIN_ROLES = {
  SUPER_ADMIN: 'role_super_admin',
  PRODUCT_ADMIN: 'role_product_admin',
  OPERATIONS: 'role_operations',
  CUSTOMER_SUPPORT: 'role_support',
  FINANCE_AUDITOR: 'role_finance_auditor',
  DEVOPS: 'role_devops',
  PRIVACY_AUDITOR: 'role_privacy_auditor',
  READONLY_AUDITOR: 'role_readonly_auditor',
} as const;

export type AdminRole = (typeof ADMIN_ROLES)[keyof typeof ADMIN_ROLES];

export type PermissionAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'disable'
  | 'export'
  | 'approve'
  | 'decrypt_sensitive';

export type AdminModule =
  | 'dashboard'
  | 'users'
  | 'sessions'
  | 'security'
  | 'privacy'
  | 'schedules'
  | 'todos'
  | 'clients'
  | 'followups'
  | 'assets'
  | 'biz_audit'
  | 'finance'
  | 'apps'
  | 'versions'
  | 'releases'
  | 'flags'
  | 'maintenance'
  | 'ops'
  | 'agreements'
  | 'tickets'
  | 'analytics'
  | 'analytics_finance'
  | 'admins'
  | 'roles'
  | 'audit'
  | 'sys_security'
  | 'monitoring'
  | 'backups'
  | 'settings';

export type PermissionKey = `${AdminModule}:${PermissionAction}`;
```

---

## 2. 路由守卫契约（`apps/admin` Next.js Middleware + Page Guard）

```ts
export interface RoutePermissionRule {
  pattern: string;
  screenId: string;
  requiredAny: PermissionKey[];
  requireMfaStepUp?: boolean;
}

export const ADMIN_ROUTE_RULES: RoutePermissionRule[] = [
  { pattern: '/dashboard', screenId: 'ADMIN-DASH-001', requiredAny: ['dashboard:view'] },
  { pattern: '/dashboard/tasks', screenId: 'ADMIN-DASH-002', requiredAny: ['dashboard:view'] },
  { pattern: '/dashboard/health', screenId: 'ADMIN-DASH-003', requiredAny: ['monitoring:view'] },
  { pattern: '/dashboard/operations', screenId: 'ADMIN-DASH-004', requiredAny: ['audit:view'] },
  { pattern: '/users', screenId: 'ADMIN-USER-001', requiredAny: ['users:view'] },
  { pattern: '/users/identities', screenId: 'ADMIN-USER-003', requiredAny: ['users:view'] },
  { pattern: '/users/sessions', screenId: 'ADMIN-USER-004', requiredAny: ['sessions:view'] },
  { pattern: '/users/security', screenId: 'ADMIN-USER-005', requiredAny: ['security:view'] },
  { pattern: '/users/data-requests', screenId: 'ADMIN-USER-006', requiredAny: ['privacy:view'] },
  { pattern: '/finance/adjustments', screenId: 'ADMIN-FIN-006', requiredAny: ['finance:approve'], requireMfaStepUp: true },
  { pattern: '/apps/maintenance', screenId: 'ADMIN-APP-006', requiredAny: ['maintenance:edit'], requireMfaStepUp: true },
  { pattern: '/system/permissions', screenId: 'ADMIN-SYS-004', requiredAny: ['roles:edit'], requireMfaStepUp: true },
  { pattern: '/system/backups', screenId: 'ADMIN-SYS-008', requiredAny: ['backups:view'] },
  { pattern: '/system/settings', screenId: 'ADMIN-SYS-009', requiredAny: ['settings:edit'], requireMfaStepUp: true },
];
```

**守卫执行顺序：**
1. 校验管理员 SSO 会话 Cookie（仅限 `admin.cundangqi.com` 域）及办公网 IP 白名单。
2. 校验 `hasAnyPermission(admin.role, rule.requiredAny)`；无权限返回 `403 Forbidden` 并隐藏无权菜单项。
3. 若 `rule.requireMfaStepUp === true`，校验 15 分钟内刚完成的 TOTP/WebAuthn 二次认证令牌。

---

## 3. 后端接口守卫契约（`apps/api` NestJS）

```ts
// 统一使用装饰器声明接口权限与审计行为，所有 /api/v1/admin/* 路由强制挂载 AdminAuthGuard
@UseGuards(AdminAuthGuard, PermissionGuard)
@UseInterceptors(AdminAuditInterceptor)
@Controller('api/v1/admin/finance')
export class AdminFinanceController {
  @Post('adjustments/:id/approve')
  @RequirePermission('finance:approve')
  @RequireDualApproval({ thresholdCny: 500 })
  @AuditAction({ module: 'finance', action: 'approve_adjustment', maskFields: ['bankAccount'] })
  approveAdjustment() {
    // 写入不可篡改 WORM 审计表（含变更前后 Diff 与复核人 ID）
  }
}
```

---

## 4. 敏感数据默认脱敏与临时解密契约

- **默认输出**：`phone` (`138****8024`)、`wxOpenId` (`wx_o9X***2kL`)、`bankAccount` (`6222 **** **** 8841`) 在列表与详情接口中默认脱敏返回。
- **临时解密**：仅当管理员具备 `*:decrypt_sensitive` 权限、提交关联工单号与调阅原因并通过合规校验后，才返回单次 15 分钟有效的解密视图，并在 `ADMIN-SYS-005` 操作审计中强制留痕。
- **绝对禁止**：`packages/admin-permissions` 与 `apps/api` 中不得存在任何「一键代登录用户端（Impersonation）」接口或权限键。
