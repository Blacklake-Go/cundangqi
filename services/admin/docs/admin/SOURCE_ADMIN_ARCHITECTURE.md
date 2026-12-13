# 存档期 Admin｜Monorepo 架构与 `apps/admin` 边界定义

## 1. 核心架构原则

- **管理端与用户端彻底物理隔离**：`apps/admin` 是独立的 Next.js Web 管理应用，拥有独立域名（如 `admin.cundangqi.com`）、独立构建流水线、独立管理员会话（企业 SSO + 强制 MFA）与独立安全边界。
- **严禁混入小程序与用户端**：`apps/miniprogram`、`apps/web`、`apps/mobile` 中不得包含任何后台页面、管理员接口调用或 RBAC 权限逻辑；小程序端构建产物严禁出现管理后台路由或 `packages/admin-permissions` 依赖。
- **共享业务底座，隔离管理视图**：所有端通过 `apps/api`（NestJS）与 `packages/*` 共享统一身份、业务域模型、财务计算规则与设计 Token，但管理视图与用户视图完全解耦。

---

## 2. Monorepo 目录结构与职责划分

```text
cundangqi/
├── apps/
│   ├── admin/                  # 管理后台（Next.js App Router，独立部署）
│   │   ├── app/
│   │   │   ├── (auth)/         # 管理员登录与 MFA 校验
│   │   │   └── (console)/      # 统一控制台 Shell（7 大导航模块 / 50 个页面）
│   │   │       ├── dashboard/  # ADMIN-DASH-001 ~ 004
│   │   │       ├── users/      # ADMIN-USER-001 ~ 006
│   │   │       ├── business/   # ADMIN-BIZ-001 ~ 007
│   │   │       ├── finance/    # ADMIN-FIN-001 ~ 006
│   │   │       ├── apps/       # ADMIN-APP-001 ~ 006
│   │   │       ├── operations/ # ADMIN-OPS-001 ~ 006
│   │   │       ├── analytics/  # ADMIN-DATA-001 ~ 006
│   │   │       └── system/     # ADMIN-SYS-001 ~ 009
│   │   ├── components/         # 后台专用高密度表格、抽屉、审计 Diff 组件
│   │   └── middleware.ts       # 管理员会话、IP 白名单与环境标识校验
│   ├── api/                    # NestJS 统一后端（/client/* 与 /admin/* 路由隔离）
│   ├── web/                    # 用户 Web 端（Next.js，与 admin 完全分离）
│   ├── mobile/                 # iOS / Android 客户端
│   └── miniprogram/            # 微信小程序（仅用户端业务，零后台代码）
│
├── packages/
│   ├── domain/                 # 统一业务 Domain（用户、档期、待办、客户、财务）
│   ├── contracts/              # API 契约与 Zod/DTO 定义（区分 client 与 admin）
│   ├── api-client/             # 类型安全 SDK（独立导出 client 与 admin 入口）
│   ├── admin-permissions/      # 8 角色 RBAC 与模块×7 动作权限矩阵（仅 admin/api 可引用）
│   ├── design-tokens/          # 统一色彩、字体、间距与圆角 Token
│   └── money/                  # 统一精度计算、币种格式化与财务口径校验
│
├── database/                   # PostgreSQL Schema、迁移脚本与 WORM 审计表
├── docs/                       # 架构文档、接口规范与安全合规基线
└── infra/                      # Docker / K8s / Nginx 域名路由与环境隔离配置
```

---

## 3. 依赖边界与防混入规则（Guardrails）

| 约束规则 | 执行方式 |
| :--- | :--- |
| **禁止跨端页面引用** | `apps/miniprogram`、`apps/web`、`apps/mobile` 禁止引用 `apps/admin` 下任何模块 |
| **权限包仅限管理端与后端** | 通过 ESLint `no-restricted-imports` 与 Turborepo Tag 限制，`packages/admin-permissions` 仅允许被 `apps/admin` 与 `apps/api` 导入 |
| **API 路由前缀隔离** | NestJS 中统一划分 `/api/v1/client/*`（`UserAuthGuard`）与 `/api/v1/admin/*`（`AdminAuthGuard` + `PermissionGuard` + `AuditInterceptor`） |
| **环境与域名隔离** | `infra/` 中为 `apps/admin` 配置独立 Ingress / 子域名与办公网 IP 白名单，不与用户端共享 Cookie 域 |
| **财务口径统一** | 所有端统一调用 `packages/money`，严格区分「合作报价」「待收款业务余额」与「实际已入账净额」 |
