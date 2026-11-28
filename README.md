# Telegraph-Image

Telegraph-Image 是一个部署在 Cloudflare Workers 上的文件分享工具，支持 Telegram Bot API 和 Cloudflare R2 存储。上传后可获得文件直链，也可以在后台管理记录。

## 页面入口

| 路径 | 用途 |
| --- | --- |
| `/` | 新版上传页，支持批量选择、拖拽、粘贴和复制 URL、Markdown、BBCode、HTML 链接。 |
| `/index-nuxt` | 旧版上传页，支持单文件选择、拖拽和粘贴。 |
| `/index-md` | 带 Markdown 复制功能的旧版上传页。 |
| `/admin` | 图片管理后台，可搜索、分页、加入黑白名单或删除记录。 |
| `/admin-imgtc`、`/admin-waterfall` | 网格管理与瀑布流视图。 |

新版首页通过 `SITE_BACKGROUND` 设置自定义背景。未设置时使用 Bing 壁纸，壁纸不可用时显示渐变背景。旧版页面使用默认 Bing 壁纸。

## 部署到 Cloudflare Workers

### 更新现有 Worker

1. 沿用现有 Worker 及其连接的 Git 分支。Worker 的入口、兼容日期和资源绑定在 [wrangler.jsonc](wrangler.jsonc) 中配置。
2. 保留生产资源的标识。`img_url` 应指向原 KV 命名空间的 ID，`img_r2` 应指向原 R2 存储桶。这样历史后台记录和短链接仍可读取。
3. 沿用已配置的生产变量与机密。`keep_vars: true` 会保留控制台管理的普通变量，机密由 Cloudflare 管理。若 Worker 配有自定义域、兼容性标志、日志或触发器，请以现有生产设置核对相应配置。若原来关闭了 `workers.dev`，在 Wrangler 生产配置中保留 `workers_dev: false`。 [Wrangler 配置文档](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth)
4. 将生产分支的部署命令设为 `npx wrangler deploy`。使用 Workers Builds 时，根目录选择仓库根目录，构建命令可以留空。推送到已连接的生产分支将触发部署。

若部署到新账户或新的 Worker，请先将 `wrangler.jsonc` 的 Worker 名称和资源标识换成目标环境的实际值，再配置变量与机密。

### 从本地部署

需要 Node.js 22.12 或更高版本，以及有权部署该 Worker 的 Cloudflare 登录。

```bash
npm ci
npx wrangler deploy --dry-run
npx wrangler deploy
```

`--dry-run` 验证配置并打包。正式发布后，访问首页或 `GET /api/config` 检查存储及后台绑定状态。

## 存储

### Telegram

默认存储为 `telegram`。向 [@BotFather](https://t.me/BotFather) 发送 `/newbot` 创建机器人，将机器人设为频道管理员，并授予发布消息的权限。

| 变量 | 用途 |
| --- | --- |
| `TG_Bot_Token` | BotFather 发放的令牌，请保存在 Worker 机密中。 |
| `TG_Chat_ID` | 频道数字 ID。公开频道也可使用 `@频道用户名`。 |

批量上传受 Telegram 的发送速率约束。文件上传和公开取回分别受对应 API 方法的大小限制。 [Telegram Bot API](https://core.telegram.org/bots/api#getfile)

### R2

在 `wrangler.jsonc` 的 `r2_buckets` 中将 `img_r2` 绑定到目标存储桶，然后在 Worker 设置 `STORAGE_PROVIDER=r2`。这个选项决定新文件写入的位置。历史链接会按文件 ID 使用原存储，继续读取旧文件需要保留相应的 R2 绑定或 Telegram 凭据。

## 绑定与功能配置

| 绑定 | 类型 | 用途 |
| --- | --- | --- |
| `img_url` | Workers KV | 后台记录、短链接和审查结果。 |
| `img_r2` | R2 | R2 文件上传和读取。 |
| `AI` | Workers AI | 内置图片审查。 |

在 Cloudflare Worker 的「设置 → 变量和机密」中配置下列选项。密码和 API 令牌保存在机密中。

| 变量 | 用途 |
| --- | --- |
| `BASIC_USER`、`BASIC_PASS` | 后台登录账号和密码。配置这对值可保护 `/api/manage/*`。 |
| `UPLOAD_BASIC_USER`、`UPLOAD_BASIC_PASS` | 上传账号和密码。两项都设置后，新旧上传页会显示「上传验证」，`POST /upload` 使用 Basic Auth。两项均留空时为公开上传。 |
| `ENABLE_SHORT_URLS`、`SHORT_URL_LENGTH` | 绑定 KV 后，设 `ENABLE_SHORT_URLS=true` 可生成短链接。长度默认 6，可设为 4–16。 |
| `SITE_NAME`、`SITE_TITLE` | 新版首页站点名和浏览器标签页标题。 |
| `SITE_BACKGROUND` | 新版首页背景图 URL，可使用站内路径或完整 URL。 |
| `HIDE_ADMIN_ENTRY` | 设为 `true` 时隐藏新版首页上的后台入口。 |
| `ALLOWED_REFERERS` | 防盗链域名列表，以逗号分隔，支持 `*.example.com`。同源与无 Referer 的请求仍可读取文件。 |
| `WhiteList_Mode` | 绑定 KV 后，设为 `true` 可仅公开白名单中的文件。 |
| `MODERATION_PROVIDER` | 选择 `cloudflare-ai`、`moderatecontent` 或 `none`。留空时先检测旧版审查密钥，再检测 `AI` 绑定。 |
| `MODERATION_AI_MODEL` | 指定 Workers AI 视觉模型。留空时使用内置模型列表。 |
| `CF_ACCOUNT_ID`、`CF_API_TOKEN` | 可选的实时模型发现配置。令牌只需要 Workers AI 读取权限。 |
| `ModerateContentApiKey` | 旧版 ModerateContent 审查密钥，仅用于旧 Telegraph 文件。 |

后台删除操作移除 KV 记录及其短链接映射。存储中的原文件仍由 Telegram 或 R2 管理。配额与大小限制见 [Workers 限制](https://developers.cloudflare.com/workers/platform/limits/) 和 [Workers KV 限制](https://developers.cloudflare.com/kv/platform/limits/)。

## 上传 API

`POST /upload` 接收 `multipart/form-data`，文件字段为 `file`。

```bash
curl -F "file=@image.png" https://example.com/upload
```

启用上传鉴权时，`curl -u uploader` 会交互式提示输入密码。

```bash
curl -u uploader -F "file=@image.png" https://example.com/upload
```

上传成功返回包含相对路径的 JSON 数组。

```json
[{ "src": "/file/AbC123" }]
```

将 `src` 加到站点域名后即可访问。后台登录页使用 `BASIC_USER` 和 `BASIC_PASS`，会话有效期为 8 小时。退出后，下次访问后台需要重新登录。需要直接调用管理 API 的客户端可以继续使用 Basic Auth。

## 本地开发与测试

```bash
npm ci
npm test
npm run start:r2
```

`npm run start:r2` 在 `http://localhost:8080` 启动 Worker，使用本地模拟的 KV 和 R2。后台测试账号为 `admin`，密码为 `123`。`npm start` 使用默认 Telegram 存储，本地机密可通过 `.dev.vars` 设置。

浏览器端到端测试需要单独安装 Playwright。保持本地 Worker 运行，在另一个终端执行下面的命令。

```bash
npm install --no-save playwright
npx playwright install chromium
npm run test:e2e
```

测试覆盖新版背景与回退行为、批量和拖拽上传、旧版上传、文件取回及后台。可通过 `E2E_BASE_URL`、`E2E_CHROMIUM` 和 `E2E_OUT` 指定测试地址、Chromium 可执行文件和结果目录。

## 许可证与致谢

本项目采用 [CC0 1.0 Universal](LICENSE)，源自 [cf-pages/Telegraph-Image](https://github.com/cf-pages/Telegraph-Image)。感谢 Hostloc 的 @feixiang、@乌拉擦 以及上游项目的贡献者。
