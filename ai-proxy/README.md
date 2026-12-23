# Cloudflare 统一后端（Worker + D1：AI 问答 + 公开反馈）

将「AI 问答中转（DeepSeek）」与「公开反馈数据库（Cloudflare D1）」全部统一在同一个 Cloudflare Worker 中管理，彻底脱离 WorkBuddy。

## 一、Worker 路由总览

- `GET /`、`GET /status`：返回 `{ enabled, model, feedback }`（AI 问答与 D1 反馈库是否就绪）
- `POST /ask`：DeepSeek AI 问答中转（受 `AI_ENABLED` 与 `DEEPSEEK_API_KEY` 控制，带来源校验与限流）
- `GET /feedback`：公开反馈列表（支持 `map` / `type` / `status` 筛选与游标分页，每页 20 条）
- `GET /feedback/FB-...`：单条公开反馈详情
- `POST /feedback`：访客提交反馈（白名单校验、幂等防重、每分钟每 IP 限 5 条）

## 二、创建并绑定 Cloudflare D1 数据库（约 2 分钟）

1. 在 [Cloudflare 控制台](https://dash.cloudflare.com/) 左侧进入 **Storage & Databases → D1 SQL Database** → 点 **Create**：
   - 数据库名称填：`three-maps-db` → 点 **Create**。
2. 进入建好的 `three-maps-db`，点 **Console**（控制台），把 [`d1-schema.sql`](./d1-schema.sql) 里的建表 SQL 粘贴进去点 **Execute**。
3. 复制该数据库概览页里的 **Database ID**（一串 UUID，不是密钥，可安全写入配置）。
4. 在本仓库根目录的 [`../wrangler.toml`](../wrangler.toml)（以及 [`wrangler.toml`](./wrangler.toml)）取消底部 `[[d1_databases]]` 注释，把 `database_id` 填进去并推送到 GitHub：
   ```toml
   [[d1_databases]]
   binding = "FEEDBACK_DB"
   database_name = "three-maps-db"
   database_id = "你的-D1-Database-ID"
   ```
5. 推送后 Cloudflare 会自动重新部署 `three-maps` Worker；访问 `https://three-maps.chenchangyi2008.workers.dev/status`，看到 `"feedback": true` 即绑定完成。

## 三、在 GitHub Pages 接入 Cloudflare 后端

打开 GitHub 仓库 → **Settings → Secrets and variables → Actions → Variables**，配置这 3 个公开变量（均不含任何密钥）：

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_AI_PROXY_URL` | `https://three-maps.chenchangyi2008.workers.dev` |
| `NEXT_PUBLIC_FEEDBACK_API_BASE_URL` | `https://three-maps.chenchangyi2008.workers.dev` |
| `NEXT_PUBLIC_FEEDBACK_SERVICE_VERIFIED` | `true` |

保存后在仓库 **Actions → Website checks and GitHub Pages → Run workflow** 重跑一次部署，即可在线上网站同时使用 AI 问答与公开反馈。

## 四、日常管理方式

### 1. 随时开关 AI 问答
- 进入 Cloudflare Worker `three-maps` → **Settings → 顶部 Variables and Secrets**：
  - 将 `AI_ENABLED` 改为 `false` 保存 → 网页端立刻显示「AI 问答当前未开放。」
  - 展示前改回 `true` 保存 → 立刻恢复。

### 2. 在 Cloudflare 后台查看、回复、修改或删除反馈
- 进入 **Storage & Databases → D1 SQL Database → `three-maps-db` → Tables → `feedback`**，可直接编辑单元格，或在 **Console** 执行 SQL：
  ```sql
  -- 回复并更新状态
  UPDATE feedback
  SET status = '已完成',
      reply = '感谢指出，已修正该节点的说明。',
      resolution = '更新了概念解释与来源链接。',
      release_version = 'v2.3'
  WHERE id = 'FB-xxxxxxxx-xxxx-4xxx-xxxx-xxxxxxxxxxxx';

  -- 隐藏某条不公开的反馈
  UPDATE feedback SET is_public = 0 WHERE id = 'FB-...';

  -- 删除测试数据
  DELETE FROM feedback WHERE id = 'FB-...';
  ```
