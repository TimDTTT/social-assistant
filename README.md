# 社媒助理

给跨境卖家用的海外社媒系统：放商品，AI 写一周内容，卖家看中文点确认，系统按时发到 Facebook、Instagram、TikTok，再收留言、看结果。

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

- 一台**海外**服务器（要能访问 Facebook、TikTok、OpenAI 和 DeepSeek），建议 2 核 4G，装好 Docker。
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

### 3. 申请平台权限

三个平台都会看这几个网址（系统自带，先填好公司名和邮箱，并请人看过内容）：

- 隐私政策 `https://你的域名/privacy`
- 服务条款 `https://你的域名/terms`
- 数据删除说明 `https://你的域名/data-deletion`

| 平台 | 回调地址 | 需要的权限 |
|---|---|---|
| Facebook | `https://你的域名/auth/facebook/callback` | `pages_show_list` `pages_manage_posts` `pages_read_engagement` `pages_read_user_content` `pages_manage_engagement` `read_insights` |
| Instagram（选 Instagram Login） | `https://你的域名/auth/instagram/callback` | `instagram_business_basic` `instagram_business_content_publish` `instagram_business_manage_comments` `instagram_business_manage_insights` |
| TikTok（Login Kit + Content Posting API，打开 Direct Post） | `https://你的域名/auth/tiktok/callback` | `user.info.basic` `video.publish` `video.list` |

**Meta**：审核前，只有在应用里加了角色的人能连接，先用自己的账号测试。给其他卖家用，需要企业认证和应用审核（Advanced Access）。

**TikTok**：审核前，只能发到设为私密的账号、只能选“仅自己可见”，每天最多 5 个人。图文必须验证域名：在 TikTok 后台选 URL prefix `https://你的域名/m/`，如果它要求在该路径下放验证文件，把下载的 txt 放进素材目录；如果是根路径，放进验证目录：

```bash
sudo docker compose cp tiktok你的文件.txt app:/data/media/
```

```bash
sudo docker compose cp tiktok你的文件.txt app:/data/verify/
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
- AI 只拿到卖家认可的卖点。文案里出现没有依据的数字，会重写一次，仍有就提醒卖家。这个检查只针对数字，文字描述仍要卖家自己看。
- TikTok 的可见范围必须每条自己选，互动和推广开关默认关闭，这是平台审核要求。所以没有“一键全部通过”。
- 每张业务表都带店铺编号，每次读写都要核对。

## 目前的限制

- TikTok 不开放留言读写，留言要去 TikTok 里回。
- 不支持私信、广告、YouTube，没有邮件提醒，也没有在线支付。
- 一个店铺一个登录账号，每个平台连接一个账号。
- 数据库是单机 SQLite，适合一台服务器。

## 代码位置

`src/core.js` 业务规则，`src/worker.js` 定时任务，`src/platforms.js` 三个平台接口，`src/ai.js` 提示词和 AI 接口，`src/aikey.js` 卖家的 AI 密钥，`src/google.js` Google 登录，`src/server.js` 接口，`public/app.js` 界面。
