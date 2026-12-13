# 存档期 Admin｜Next.js App Router 路由骨架与权限组件清单

已依据 55 页全量目录与 RBAC 权限契约，在 Monorepo 中生成 `packages/admin-permissions` 与 `apps/admin` 的完整 Next.js App Router 骨架。

---

## 1. 权限共享包：`packages/admin-permissions`

- `src/index.ts`：定义 8 个标准后台角色（`ADMIN_ROLES`）、7 类细粒度动作（`PermissionAction`）、29 个业务模块（`AdminModule`），并提供 `hasPermission`、`hasAnyPermission` 与 `isMfaStepUpValid`（15 分钟高危操作二次认证窗口）。
- `src/routes.ts`：集中声明全量 **55 个页面** 的 `ADMIN_ROUTES` 元数据表（含 `screenId`、`path`、`group`、`requiredAny`、`public`、`requireMfaStepUp`、`showInSidebar`）与动态路由匹配器 `matchAdminRoute(pathname)`。

---

## 2. 管理后台应用：`apps/admin`

### 核心守卫与壳层组件
- `src/middleware.ts`：Next.js 全局路由守卫，按序执行：
  1. `matchAdminRoute` 匹配失败 → Rewrite 至 `/404`
  2. 非 `public` 路由未登录 → Redirect 至 `/login?redirect=...`
  3. `hasAnyPermission` 不通过 → Redirect 至 `/403?screenId=...&required=...`
  4. `requireMfaStepUp` 路由（财务调平、维护模式、权限矩阵、系统设置）未通过近期 MFA → Redirect 至 `/login/mfa?stepUp=1`
- `src/components/AdminShell.tsx`：统一 7 大业务分组左侧导航 + 顶部全局栏，自动按 `session.permissions` 过滤无权菜单项，支持侧边栏折叠与「退出 / 切换账号」跳转 `/login`。
- `src/components/PermissionGate.tsx`：页面内操作按钮级 RBAC 门控组件。
- `src/app/(console)/layout.tsx`：后台控制台统一布局壳层。
- `src/app/not-found.tsx`：全局 404 兜底页。

### 路由骨架分布（共 55 个 `page.tsx`）
- `src/app/(console)/dashboard/**`：4 页（`ADMIN-DASH-001` ~ `004`）
- `src/app/(console)/users/**`：6 页（`ADMIN-USER-001` ~ `006`，含 `[userId]` 动态路由）
- `src/app/(console)/business/**`：7 页（`ADMIN-BIZ-001` ~ `007`，含 `[id]` 动态路由）
- `src/app/(console)/finance/**`：6 页（`ADMIN-FIN-001` ~ `006`）
- `src/app/(console)/apps/**`：6 页（`ADMIN-APP-001` ~ `006`，含 `[appId]` 动态路由）
- `src/app/(console)/operations/**`：6 页（`ADMIN-OPS-001` ~ `006`，含 `[id]` 动态路由）
- `src/app/(console)/analytics/**`：6 页（`ADMIN-DATA-001` ~ `006`）
- `src/app/(console)/system/**`：9 页（`ADMIN-SYS-001` ~ `009`，含 `[id]` 动态路由）
- `src/app/(auth)/{login,login/mfa,reset-password,403,404}/page.tsx`：5 页（`ADMIN-AUTH-001` ~ `005`）
