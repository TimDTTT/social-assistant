# 社媒助理

给跨境卖家用的海外社媒系统：放商品，AI 写一周内容，卖家看中文点确认，系统按时发到 Facebook、Instagram（含 Reels）、TikTok、YouTube Shorts 和 X，再收留言、看结果。

## 先看看效果（演示模式）

需要 Node.js 22 或以上，以及 ffmpeg（只有上传视频时用到）。

```bash
npm ci
```

```bash
npm run demo
```

打开 http://localhost:3000 。演示模式不连接任何平台，也不调用 AI，文字是固定句式。

## 正式部署

### 1. 准备

- 一台**海外**服务器（要能访问 Facebook、TikTok、YouTube、X、OpenAI 和 DeepSeek），建议 2 核 4G，装好 Docker。
- 一个域名，解析到这台服务器，开放 80 和 443 端口。
- 不用准备 AI 密钥：每个卖家在“设置”里接自己的 DeepSeek 或 ChatGPT，费用由他们直接付给 AI 公司。

### 2. 安装

先把域名解析到服务器，再登录服务器执行（Ubuntu 22.04 或 24.04）：

```bash
git clone https://github.com/TimDTTT/social-assistant.git
```

```bash
cd social-assistant
```

```bash
sudo bash install.sh
```

按提示填域名、联系邮箱、公司名。装好后会显示网址和邀请码。

平台密钥以后再填，没填的平台会显示“还没开通”。编辑设置：

```bash
sudo nano .env
```

改完设置后重新启动：

```bash
sudo docker compose up -d
```

`.env` 里有密钥，不要上传到仓库，也不要发给别人。

### 更新到新版本

```bash
git pull
```

```bash
sudo bash install.sh
```

### 3. 开通平台（在网页上点按钮）

**第一个注册的账号自动是管理员。** 用它登录，打开“设置”，最上面有“开通管理”，每个平台都有一步一步的向导，做完马上生效，不用改文件，也不用重启。Google 登录、你自己的 AI 接口、公司信息也在这里填。卖家看不到这一块，没开通的平台只会显示“即将开放”。

网页上填的优先于 `.env`，密钥用 `APP_SECRET` 加密存放，不会再显示。`.env` 里已经填好的照常能用。要换管理员：

```bash
sudo docker compose exec app npm run make-admin -- 新管理员的邮箱
```

下面是各平台的详细要求，向导里看不明白时再查。

各平台都会看这几个网址（系统自带，先填好公司名和邮箱，并请人看过内容）：

- 隐私政策 `https://你的域名/privacy`
- 服务条款 `https://你的域名/terms`
- 数据删除说明 `https://你的域名/data-deletion`

| 平台 | 回调地址 | 需要的权限 |
|---|---|---|
| Facebook | `https://你的域名/auth/facebook/callback` | `pages_show_list` `pages_manage_posts` `pages_read_engagement` `pages_read_user_content` `pages_manage_engagement` `read_insights` |
| Instagram（选 Instagram Login） | `https://你的域名/auth/instagram/callback` | `instagram_business_basic` `instagram_business_content_publish` `instagram_business_manage_comments` `instagram_business_manage_insights` |
| TikTok（Login Kit + Content Posting API，打开 Direct Post） | `https://你的域名/auth/tiktok/callback` | `user.info.basic` `video.publish` `video.list` |
| YouTube Shorts | `https://你的域名/auth/youtube/callback` | `https://www.googleapis.com/auth/youtube.force-ssl` |
| X（Web App，机密客户端） | `https://你的域名/auth/x/callback` | `tweet.read` `tweet.write` `users.read` `media` `offline.access` |

**Meta**：审核前，只有在应用里加了角色的人能连接，先用自己的账号测试。给其他卖家用，需要企业认证和应用审核（Advanced Access）。

**TikTok**：审核前，只能发到设为私密的账号、只能选“仅自己可见”，每天最多 5 个人。图文必须验证域名：在 TikTok 后台选 URL prefix `https://你的域名/m/`，如果它要求在该路径下放验证文件，把下载的 txt 放进素材目录；如果是根路径，放进验证目录：

```bash
sudo docker compose cp tiktok你的文件.txt app:/data/media/
```

```bash
sudo docker compose cp tiktok你的文件.txt app:/data/verify/
```

**YouTube Shorts**：和 Google 登录在同一个后台。

1. 在 https://console.cloud.google.com/apis/library/youtube.googleapis.com 点 Enable。
2. 在 Google Auth Platform 的 Data Access 里加上表格里的权限。
3. 在 Client 的 Authorized redirect URIs 里加上表格里的回调地址。
4. 把 Client ID 和 Client secret 填进 `.env` 的 `YOUTUBE_CLIENT_ID` 和 `YOUTUBE_CLIENT_SECRET`。可以和 `GOOGLE_CLIENT_ID` 那一组相同。

这个权限能管理频道，Google 审核通过前，卖家授权时会看到“未经验证”的提示，而且这个项目一共只能授权 100 个用户，名额不能重置。应用停在 Testing 状态时，授权 7 天就失效，要点 Publish app。每个项目默认每天能上传 100 个视频，所有卖家共用。用完后系统会自动推迟到名额恢复（美国太平洋时间零点），按原定时间先后发出；等满一周仍发不出去才算失败。长期不够用时，向 YouTube 申请提额：https://support.google.com/youtube/contact/yt_api_form

**X**：在 https://console.x.com 建应用，打开 User authentication，选 Web App，权限选 Read and write，填回调地址，再把 OAuth 2.0 的 Client ID 和 Client Secret 填进 `.env`。

X 按次收费，从你的开发者账户扣，不是卖家付。2026 年 12 月的价格：发一条 0.015 美元，正文带链接 0.20 美元，读一条 0.005 美元，读一个用户资料 0.010 美元。所以系统默认不在 X 正文放链接，数据只在发布后 7 天内每天读一次。建议先在后台设好每月花费上限。

旧版本装的 `.env` 没有这几行，自己加上：

```
YOUTUBE_CLIENT_ID=
YOUTUBE_CLIENT_SECRET=
X_CLIENT_ID=
X_CLIENT_SECRET=
```

### 开通 Google 登录（可选）

1. 打开 https://console.cloud.google.com ，新建一个项目。
2. 在 Google Auth Platform 里填应用名称、联系邮箱，用户类型选 External。首页填 `https://你的域名`，隐私政策填 `https://你的域名/privacy`。
3. 新建 Client，类型选 Web application，在 Authorized redirect URIs 填：`https://你的域名/login/google/callback`
4. 把得到的 Client ID 和 Client secret 填进服务器的 `.env`。旧版本装的没有这两行，自己加上：

```
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
```

5. 重新启动，再到后台的 Audience 页点 Publish app。

```bash
sudo docker compose up -d
```

系统只取邮箱和账号编号，不需要申请敏感权限。没做品牌验证前也能登录，只是授权页不显示你的名称和图标。第一次登录仍要填邀请码。同邮箱已用密码注册过的，要先用密码登录，再到“设置”里绑定。

### 4. 卖家接入 AI

卖家在“设置 → AI”里选一家，粘贴密钥。系统会先真的调用一次，通过了才保存。

- DeepSeek：在 https://platform.deepseek.com/api_keys 创建，先充值。
- ChatGPT：在 https://platform.openai.com/api-keys 创建，先充值。ChatGPT 会员和接口是两笔钱。OpenAI 不支持的地区请不要用，名单见 https://developers.openai.com/api/docs/supported-countries 。

**用你自己的 AI 接口**：如果你运营着 OpenAI 格式的中转接口，可以让卖家向你买密钥。在 `.env` 里填：

```
AI_RELAY_URL=https://你的接口域名/v1
AI_RELAY_NAME=显示给卖家的名字
AI_RELAY_KEY_PAGE=https://卖家充值和拿密钥的网页
AI_RELAY_MODELS=标准版=deepseek-flash,高级版=另一个模型名
AI_RELAY_ONLY=
```

也可以在网页的“开通管理”里填。卖家改不了地址。`AI_RELAY_MODELS` 里排第一的是默认模型，最好选能看图片的；看不了图片的也能用，系统会改为只发文字。`AI_RELAY_ONLY=1` 会隐藏 DeepSeek 和 ChatGPT，已经接好的卖家不受影响。收费和余额由你的接口管理，本系统不收款。接入页和隐私政策会写明这项服务由你提供。

密钥用 `APP_SECRET` 加密存放，页面上只显示最后 4 位。商品图片、资料和客户留言会发给卖家选的那一家。

## 日常

备份（数据库、图片视频都在里面；`.env` 要另外保存）：

```bash
sudo docker compose stop app && sudo docker compose cp app:/data ./backup && sudo docker compose start app
```

卖家忘了密码：

```bash
sudo docker compose exec app node src/cli.js reset-password 对方邮箱
```

看运行记录：

```bash
sudo docker compose logs --tail 100 app
```

跑测试：

```bash
npm test
```

## 设计上的几条硬规则

- 只有卖家点“通过”才会产生发布任务。通过后再改，要重新确认。
- 发出后没收到平台回应时，不自动重发，交给卖家核对，避免重复。
- 每条内容按已连接的平台分别写，风格要求在 `src/ai.js` 的 `VOICE` 里。没写成的平台先用通用版，卖家可以在确认页点“按平台写”。
- AI 只拿到卖家认可的卖点。文案里出现没有依据的数字，会重写一次，仍有就提醒卖家。这个检查只针对数字，文字描述仍要卖家自己看。
- TikTok 的可见范围必须每条自己选，互动和推广开关默认关闭，这是平台审核要求。所以没有“一键全部通过”。
- YouTube 的数据不和别的平台相加，30 天内刷新或删除；断开 YouTube 或 X 会删掉从它们那里收到的留言和数据。这是平台规定。
- 每张业务表都带店铺编号，每次读写都要核对。

## Reddit 发帖助手

Reddit 不连接接口，也不要卖家的密码。卖家粘贴社区规则，AI 先判断能不能发，再写草稿，由卖家自己去 Reddit 发，最后贴回帖子链接。禁止推广的社区不写草稿；其余草稿都要写明自己是卖家，不替卖家编经历。它不需要申请平台权限，更新后就能用。

## 目前的限制

- Reddit 不能自动发，也收不到留言和数据。
- TikTok 不开放留言读写，留言要去 TikTok 里回。
- YouTube 只发竖屏或方形视频（Shorts），不发图片和横屏视频。
- X 每条最多 280 字符，放不下的句子会整句去掉，确认页会提示。
- 不支持私信和广告，没有邮件提醒，也没有在线支付。
- 一个店铺一个登录账号，每个平台连接一个账号。
- 数据库是单机 SQLite，适合一台服务器。

## 代码位置

`src/core.js` 业务规则，`src/worker.js` 定时任务，`src/platforms.js` 各平台接口，`src/xtext.js` X 的字数计算，`src/reddit.js` Reddit 发帖助手，`src/ai.js` 提示词和 AI 接口，`src/aikey.js` 卖家的 AI 密钥，`src/google.js` Google 登录，`src/server.js` 接口，`public/app.js` 界面。
