# AI 问答云端中转（Cloudflare Worker · DeepSeek）

用于在不暴露 `DEEPSEEK_API_KEY` 的前提下，让网站访客（老师、同学）免配置直接使用「地图问答」，并支持你**随时一键开关**。

## 1. 部署到 Cloudflare Worker（支持直接从 Git 仓库导入）

### 方式 A：从 Git 仓库导入（推荐）
先将本仓库最新代码推送到 GitHub（确保仓库里有 `ai-proxy/wrangler.toml` 和 `ai-proxy/cloudflare-worker.js`），然后：
1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Import a repository**（From Git repository）。
2. 连接 GitHub 并选择仓库 `2008ccy/three_maps`。
3. 按如下填写构建设置：
   - **Project / Worker name**：`three-maps-ai`
   - **Root directory**：`ai-proxy`（点开 Build configuration / Path 设置）
   - **Build command**：留空
   - **Deploy command**：`npx wrangler deploy`（保持默认）
4. 点 **Save and Deploy**，部署完成后记下 Worker 访问地址，例如：`https://three-maps-ai.<你的子域>.workers.dev`。

### 方式 B：直接在线粘贴代码
在 **Workers & Pages** → **Create** → **Start with Hello World!** → **Deploy** → **Edit code**，粘贴 [`cloudflare-worker.js`](./cloudflare-worker.js) 并再次 **Deploy**。

## 2. 配置 DeepSeek Key 与总开关

在 Worker 页面进入 **Settings → Variables and Secrets**，添加以下变量并保存（`wrangler.toml` 已开启 `keep_vars = true`，后续 Git 推送不会覆盖你在控制台修改的开关）：

| 名称 | 类型 | 值 | 说明 |
| --- | --- | --- | --- |
| `DEEPSEEK_API_KEY` | **Secret**（加密） | 你的 DeepSeek API Key | 加密保存，不进仓库、不暴露给浏览器 |
| `AI_ENABLED` | **Text**（普通变量） | `true` | **总开关**：`true` 开放，`false` 立即关闭 |
| `ALLOWED_ORIGINS` | **Text**（可选） | `https://2008ccy.github.io` | 限制仅允许你的站点跨域调用（不填默认允许 GitHub Pages 和本地预览） |
| `RATE_LIMIT_PER_MIN` | **Text**（可选） | `8` | 单 IP 每分钟最多提问次数（默认 8 次） |

> 建议在 DeepSeek 后台为本次展示单独新建一条 Key 并设置消费上限（如 2–5 元）。

## 3. 把 Worker 地址接入网站

- **线上 GitHub Pages**：打开 GitHub 仓库 `2008ccy/three_maps` → **Settings → Secrets and variables → Actions → Variables** → 新建变量：
  - Name: `NEXT_PUBLIC_AI_PROXY_URL`
  - Value: `https://three-maps-ai.<你的子域>.workers.dev`（你的 Worker 地址，**不是** API Key）
  - 推送一次代码或在 **Actions** 页面手动点 **Run workflow** 触发重新部署即可。
- **本地预览**：在 `website/.env.local` 中添加 `NEXT_PUBLIC_AI_PROXY_URL=https://three-maps-ai.<你的子域>.workers.dev` 后重新构建。

## 4. 展示结束后如何随时关闭（无需改网站）

任选以下方式之一，**秒级生效**，网页端会自动显示「AI 问答当前未开放」：

1. **最方便（可随时再开）**：Cloudflare Worker → **Settings → Variables and Secrets** → 把 `AI_ENABLED` 改成 `false` 并保存。
2. **彻底作废**：删掉 `DEEPSEEK_API_KEY`，或在 DeepSeek 控制台停用/删除该展示专用 Key。
