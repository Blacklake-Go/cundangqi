# 存档期 Web 用户端（快捷工作台）

## 本地运行

官网和登录页无需构建。短信登录需要同源代理将 `/api/v1/client/` 转发给统一 User API。

```bash
cd apps/web
python3 -m http.server 4173
```

打开 `http://localhost:4173`。

| 路径 | 用途 |
|---|---|
| `/` | 品牌官网 |
| `/login` | Web 用户手机号登录（云端路由，本地预览打开 `/auth/login/`） |
| `/workspace/` | 验证 Web 用户会话后打开工作台 |
| `/look-login` | Admin 独立登录，由云端反代接入 |

登录通过统一用户 API 请求短信挑战并提交动态码，服务端保存 Web 端身份和对应的统一用户 ID。短信需要配置腾讯云短信应用、签名和登录模板，配置字段见根目录的 `.env.example`。微信与抖音网页版入口保留，服务端授权接入待完成。

迁移 `027-web-phone-login` 只扩展验证码挑战的渠道约束。启用后可先回滚应用至旧版本并保留扩展约束及挑战记录。直接收窄约束会在库中已有 Web 挑战时拒绝执行，避免为回滚删除历史。

## 功能
- 工作概览：本月档期、待确认、已登记收入、待办。
- 档期：新增/编辑/列表/筛选/时间重叠即时检查。
- 日历：月视图、月份切换、日期档期速览。
- 待办：新增、完成/撤销完成、删除。
- 商务跟进：新增线索、阶段、预计金额、转档期预填。
- 客户：新增/编辑、客户搜索。
- 财务：收入/支出登记、流水、收支摘要。
- 个人资料：基础资料编辑。
- JSON 数据备份。

## 数据模式与重要限制
登录使用真实用户会话。工作台业务数据仍处于**浏览器本地演示模式**，按登录用户 ID 分区保存至 `localStorage`，尚无云端业务持久化或跨端同步。既有演示数据仍保留在原键名下。

当前档期冲突检测仅用于交互预览。正式版本必须调用统一 API 的 `POST /api/v1/client/schedules/check-conflicts`，并在服务端事务内再次校验，避免并发双重锁档。

不要将本演示版本直接部署为生产财务/个人资料系统。生产接入边界与未完成事项见 `docs/SOURCE_AUDIT_AND_WEB_SCOPE.md`。

## 项目结构

```text
cundangqi-web/
├── index.html
├── auth/login/index.html
├── workspace/index.html
├── src/
│   ├── styles.css
│   └── app.js
└── docs/
    ├── SOURCE_AUDIT_AND_WEB_SCOPE.md
    └── API_INTEGRATION_CONTRACT.md
```

## 视觉与品牌
继承存档期用户端设计 Token：主色 `#5146D8`、背景 `#F6F7FB`、白色表面、柔和边界与阴影；品牌可见名称仅使用「存档期」。
