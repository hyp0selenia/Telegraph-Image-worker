# Telegraph-Image

部署在 Cloudflare Workers 上的文件分享工具。上传后可获得文件直链，默认存储在 Telegram，也可切换到 Cloudflare R2。

## 项目功能

- **批量上传**。支持选择、拖拽和粘贴文件，逐个显示上传进度。一键复制单个或全部文件的 URL、Markdown、BBCode 或 HTML 链接。
- **文件预览**。浏览器支持的图片、视频、音频和 PDF 可通过直链打开，R2 文件支持分段读取。HTML、SVG 和 XML 按附件提供。
- **存储与短链接**。通过 `STORAGE_PROVIDER` 切换新文件的存储位置。保留原存储配置和 KV 绑定后，历史直链和短链接仍可访问。短链接可单独开启。
- **上传认证与后台**。可开放上传，也可要求上传验证。启用上传验证时，上传专用账号和管理员账号均可上传。配置后台账号可保护管理接口。后台支持搜索、分页、重命名、收藏、黑白名单和删除记录。
- **可选的图片审查与防盗链**。支持 Workers AI 图片审查、仅公开白名单文件，以及按 Referer 域名限制外站引用。
- **站点外观与部署自检**。新版首页支持自定义站点名称、标题和背景。首页会显示缺少的变量或绑定以及补齐位置。

## 部署到 Cloudflare Workers

### 更新已有 Worker

1. 沿用现有 Worker 和连接的生产分支。[wrangler.jsonc](wrangler.jsonc) 中的 Worker 名称应与控制台一致，KV 命名空间 ID 和 R2 存储桶名称应指向原资源。
2. 继续使用控制台中的运行时变量和机密。`keep_vars: true` 保留控制台管理的普通变量。部署前按实际生产设置核对域名与路由、`workers.dev`、兼容性标志、日志和触发器。 [Wrangler 配置说明](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth)
3. 在 Worker 的「设置 → 构建」将根目录设为仓库根目录，构建命令留空，部署命令填 `npx wrangler deploy`。推送到已连接的生产分支后触发部署。 [Workers Builds 配置](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)

新部署时，先将 Wrangler 配置中的 Worker 名称和资源标识换成自己的值，再根据下文配置存储和运行时变量。Worker 入口是 `src/worker.js`，静态资源位于 `public/`。

也可以从本地部署。使用 Node.js 24 并登录有部署权限的 Cloudflare 账号。

```bash
npm ci
npx wrangler login
npx wrangler deploy --env="" --dry-run
npx wrangler deploy --env=""
```

正式发布后打开首页查看部署自检，或读取 `GET /api/config`。自检检查变量和绑定是否配置。上传一个小文件并打开生成的链接，可以进一步验证存储连通性。

### 选择存储

| 存储 | 配置 |
| --- | --- |
| Telegram | `STORAGE_PROVIDER=telegram` 或留空。用 [@BotFather](https://t.me/BotFather) 创建 Bot。用于频道时，将 Bot 加为管理员并允许发布消息。设置 `TG_Bot_Token` 和 `TG_Chat_ID`，后者可用聊天数字 ID 或公开频道的 `@频道用户名`。 |
| Cloudflare R2 | 在 `wrangler.jsonc` 的 `r2_buckets` 中将 `img_r2` 指向目标存储桶，然后设置 `STORAGE_PROVIDER=r2`。 |

切换存储只影响新上传的文件。历史 Telegram 链接需要保留原 Bot 令牌，历史 R2 链接需要保留原存储桶绑定，历史短链接需要保留原 KV。Telegram 上传和取回受 Bot API 的文件大小与速率限制。 [Telegram Bot API](https://core.telegram.org/bots/api#getfile)

### 绑定与运行时变量

| 绑定 | 用途 |
| --- | --- |
| `img_url`（Workers KV） | 保存后台记录、短链接和审查结果。 |
| `img_r2`（Cloudflare R2） | 保存和读取 R2 文件。 |
| `AI`（Workers AI） | 运行图片审查。需要 `img_url` 保存审查结果。 |

在 Worker 的「设置 → 变量和机密」配置下列变量。密码、Bot 令牌和 API 令牌应保存为机密。

| 变量 | 用途 |
| --- | --- |
| `BASIC_USER`、`BASIC_PASS` | 后台管理员账号和密码。使用后台时成对配置。若已绑定 KV 且未设置 `BASIC_USER`，后台会开放访问。 |
| `UPLOAD_BASIC_USER`、`UPLOAD_BASIC_PASS` | 上传专用账号和密码。两项均留空时开放上传，两项齐全时启用上传验证。启用后也可使用后台账号认证。 |
| `ENABLE_SHORT_URLS`、`SHORT_URL_LENGTH` | 绑定 KV 后，设 `ENABLE_SHORT_URLS=true` 即可生成短链接。长度默认 6，可设为 4–16。关闭生成后，已有短链接仍可访问。 |
| `ALLOWED_REFERERS` | 用逗号分隔允许引用文件的主机名，支持 `*.example.com`。同源请求和无 Referer 的直接访问仍可读取文件。 |
| `WhiteList_Mode` | 绑定 KV 后，设为 `true` 可仅公开白名单中的文件。 |
| `MODERATION_PROVIDER` | `cloudflare-ai` 启用图像审查，`none` 关闭。留空且存在 `AI` 绑定时自动选择 Workers AI。 |
| `MODERATION_AI_MODEL` | 可选。指定 Workers AI 视觉模型。留空时使用内置候选模型。 |
| `CF_ACCOUNT_ID`、`CF_API_TOKEN` | 可选。用于实时发现审查模型，令牌需有 Workers AI 读取权限。 |
| `SITE_NAME`、`SITE_TITLE`、`SITE_BACKGROUND` | 新版首页的站点名称、浏览器标签页标题和背景图 URL。背景支持站内路径或完整 URL。 |
| `HIDE_ADMIN_ENTRY` | 设为 `true` 可隐藏新版首页的后台入口。 |

Workers AI 在未取得审查结果的图片被访问时尝试审查，处理上限为 5 MiB。通过后台删除文件记录时，会同时移除相应的短链接映射。原文件仍由 Telegram 或 R2 管理。

## 页面与上传 API

| 路径 | 用途 |
| --- | --- |
| `/` | 新版上传页。未设置自定义背景时使用 Bing 壁纸，壁纸不可用时显示渐变背景。 |
| `/index-nuxt`、`/index-md` | 旧版单文件上传页，使用默认 Bing 壁纸。`/index-md` 提供 Markdown 复制。 |
| `/admin` | 管理后台。登录会话有效期为 8 小时，也可手动退出。 |
| `/admin-imgtc`、`/admin-waterfall` | 管理网格和瀑布流。管理网格也可上传文件。 |

`POST /upload` 使用 `multipart/form-data`，每次请求的字段 `file` 接收一个文件。启用上传验证后，使用 Basic Auth，下面的命令会提示输入密码。`uploader` 可换成后台账号。

```bash
curl -u uploader -F "file=@image.png" https://example.com/upload
```

开放上传时可省略 `-u uploader`。成功响应包含文件相对路径，可与站点域名拼成直链。

```json
[{ "src": "/file/AbC123" }]
```

## 本地开发与测试

```bash
npm ci
npm test
npm run start:r2
```

`npm run start:r2` 在 `http://localhost:8080` 启动本地 Worker，使用模拟的 KV 和 R2。本地后台测试账号为 `admin`，密码为 `123`。使用 `npm start` 可测试默认的 Telegram 存储，本地机密放在 `.dev.vars.local`。 [Wrangler 本地环境变量](https://developers.cloudflare.com/workers/local-development/environment-variables/)

运行浏览器端到端测试时，保持本地 R2 Worker 运行，在另一个终端执行以下命令。

```bash
npm install --no-save playwright
npx playwright install chromium
npm run test:e2e
```

测试可通过 `E2E_BASE_URL`、`E2E_CHROMIUM` 和 `E2E_OUT` 指定本地地址、Chromium 可执行文件和结果目录。

## 许可证与致谢

项目采用 [CC0 1.0 Universal](LICENSE)，基于 [cf-pages/Telegraph-Image](https://github.com/cf-pages/Telegraph-Image)。感谢 Hostloc 的 @feixiang、@乌拉擦 和上游项目的贡献者。
