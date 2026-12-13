# 存档期 Admin｜最新 UI 压缩包静态审计 V2.0

审计对象：`stitch_cundangqi_admin_console.zip`  
审计方式：读取 ZIP 目录、Markdown 规范、57 个 HTML 页面源码、页面标题、链接引用、表单控件和 JavaScript 特征。  
边界：这是源码静态审计，不代表已在浏览器运行、完成视觉回归或完成后端联调。

## 1. 文件审计结果
- HTML 页面：57
- Markdown 规范：8
- PNG 图片资源：5
- HTML 内部链接引用：3566
- 不同逻辑 href：65
- `addEventListener` 出现次数：1266
- `innerHTML` 出现次数：218
- `localStorage` 出现次数：114
- `fetch(`：0
- `XMLHttpRequest`：0

结论：
1. HTML 页面有较多原型交互，但没有真实 API 联调。
2. localStorage 是原型演示持久化，生产必须改成 API/数据库。
3. 不可信数据不得使用 innerHTML 拼接渲染。
4. 65 个逻辑 href 与 ZIP 实际文件夹路径不同，必须用正式路由注册表映射。
5. 所有操作必须实现真实服务端状态变更，不能只改按钮文案或前端状态。

## 2. 71 页规范与 57 页 HTML 差异
`admin_71.md` 定义 71 页：66 个控制台业务页 + 5 个独立认证/异常页。

当前 ZIP 有 57 个 HTML：
- 工作台 4
- 用户与账户 11
- 业务管理 7
- 财务管理 6
- 多端产品 6
- 产品运营 6
- 数据分析 6
- AI Agent Hub 11

缺少 HTML 的 14 页：
- ADMIN-SYS-001 至 ADMIN-SYS-009：9 页系统管理。
- ADMIN-AUTH-001 至 ADMIN-AUTH-005：5 页认证/异常页面。

处理：
- 57 个现有 HTML：严格还原。
- 14 个缺失页面：依据 Sitemap、Design System、RBAC 规范补齐。
- 不得因缺少 HTML 跳过页面。

## 3. 规范版本差异
- `admin_apps_admin.md` 提及 50 页。
- `admin_next.js.md` 提及 55 页。
- `admin_71.md` 定义最新 71 页完整路由。
- ZIP 实际包含 57 个 HTML。

正式路由以 `admin_71.md` 为准；视觉以 57 个 HTML 为准；设计 Token 以 `admin_design_system.md` 为准；权限以 `admin.md` 为基线。

## 4. 必须解决的规范冲突

### 4.1 用户注销路由
- `admin_71.md`：`/users/deletion-approvals`
- `admin_sitemap_um_001_011.md`：`/users/deletions`
采用 `admin_71.md` 正式路径；旧路径可重定向。

### 4.2 AI Agent Hub 权限键
`admin.md` 使用 `module:action`，动作是 view/create/edit/disable/export/approve/decrypt_sensitive；但原 AdminModule 未包含 agent_hub、agent_audit。AI Hub 文档另有 agent_hub:view、agent_audit:view 和 agent:overview:read 等形式。
必须统一为一套规范：扩充 AdminModule 的 agent_hub、agent_audit；将其他形式映射为统一 module:action，不允许双套权限判断。

### 4.3 角色矩阵
全局 8 个角色必须保留。AI Hub 文档中的 Super Admin、DevOps/SRE、Product/AI Ops、Support 是该模块的简化视图，不得取代全局角色体系。

### 4.4 管理员登录
实现独立管理员身份认证和强制 MFA；企业 SSO 作为可插拔 Provider。未配置 SSO 时不得显示虚假的扫码成功。

## 5. 设计系统
来自 `admin_design_system.md`：
- Primary `#5146D8`
- Background `#F6F7FB`
- Surface `#FFFFFF`
- Border `#E9EBF2`
- Success `#20A47A`
- Warning `#E9A23B`
- Danger `#E45B68`
- Info `#3B82F6`
- Slate-Navy 深色主题
- 桌面基准 1440×900，适配 1280px
- 左侧栏 240px，顶部栏 64px，内容边距 24px，12 栏布局
- Afacad Flux / Instrument Sans / Source Code Pro 字体层级
- 表格、Badge、Button、Card、Input Field 组件规范

设计文档提及 `@components/*.html` sticker sheets，但 ZIP 中没有 components 目录。必须从现有 HTML 提取组件样式建立本地组件库，不得假设组件文件存在。

左侧栏折叠宽度在不同规范中出现 64px/72px 两种值，开发前对照 HTML 实际设计统一为一个 Token，不允许并存。

## 6. 生产化要求
- 不使用 localStorage 作为生产数据源。
- 不使用 innerHTML 渲染不可信数据。
- 不把静态样例数据当生产数据。
- 不用前端模拟状态冒充后端成功。
- 前端隐藏按钮不等于权限控制。
- 不直接修改财务历史流水。
- 所有写操作经过 Admin API、Domain、权限、审计。
- 敏感字段默认脱敏，临时解密必须有权限、工单、原因、短时授权和审计。
- 未接入的监控/发布/AI 平台能力显示未接入，不得伪造在线。
