// 开通向导的内容。每一步只做一件事；cp 是要复制的内容，go 是要打开的网页
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const cp = (t, v) => `<div class="cpy"><div class="tight"><span class="m">${t}</span><b>${esc(v)}</b></div><button type="button" class="alt" data-a="copy" data-v="${esc(v)}">复制</button></div>`;
const go = (t, u) => `<div><a class="btn alt" href="${u}" target="_blank" rel="noopener">${t}</a></div>`;
const ol = (...l) => `<ol class="ol">${l.map(x => `<li>${x}</li>`).join('')}</ol>`;
const m = t => `<p class="m">${t}</p>`;
const perms = l => `<ul class="ol">${l.map(x => `<li>${x}</li>`).join('')}</ul>`;
const META = 'https://developers.facebook.com/apps/';

export const NAME = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube Shorts', x: 'X', google: 'Google 登录' };
export const NEED = { facebook: '免费，大约 15 分钟', instagram: '免费，大约 15 分钟。先开好 Facebook 会更快', tiktok: '免费，大约 20 分钟', youtube: '免费，大约 10 分钟', x: '按条收费，大约 10 分钟', google: '免费，大约 10 分钟。让卖家不用记密码' };
/** 编号和密钥在各平台后台里叫什么 */
export const LABEL = { facebook: ['App ID', 'App secret'], instagram: ['Instagram app ID', 'Instagram app secret'], tiktok: ['Client key', 'Client secret'], youtube: ['Client ID', 'Client secret'], x: ['OAuth 2.0 Client ID', 'OAuth 2.0 Client Secret'], google: ['Client ID', 'Client secret'] };
/** 开通以后，给别的卖家用还差什么 */
export const AFTER = {
  facebook: '现在只有你自己能连。先用自己的主页发一条试试。要给其他卖家用，还要在 Meta 后台做企业认证，并提交应用审核。',
  instagram: '现在只有你和你加的测试账号能连。要给其他卖家用，还要在 Meta 后台做企业认证，并提交应用审核。',
  tiktok: '通过 TikTok 审核前，账号要先设为私密，并且只能发“仅自己可见”。试好以后，在 TikTok 后台提交审核。',
  youtube: 'Google 审核前，连接时会看到“未经验证”的提示，点“高级”再继续就行。审核前最多 100 个用户能连。',
  x: '每发一条，X 会从你的余额里扣钱，记得留意余额。',
  google: '登录页已经出现“用 Google 登录”的按钮。',
};
export const STEPS = {
  facebook: s => [
    ['先准备一个 Facebook 主页', m('发内容要用主页，个人号不行。已经有了就直接下一步。') + go('去创建主页', 'https://www.facebook.com/pages/create')],
    ['创建一个应用', go('打开 Meta 开发者后台', META) + ol('用管理主页的那个 Facebook 账号登录，第一次来要按提示注册开发者', '点 <b>Create App（创建应用）</b>，名字和邮箱照实填', '问你要做什么时，选 <b>Manage everything on your Page（管理主页的一切）</b>', '一路下一步，直到创建完成')],
    ['打开需要的权限', ol('在应用里点左边的 <b>Use cases（用例）</b>', '点刚才那一项旁边的 <b>Customize（自定义）</b>', '找到下面这 6 个，逐个点 <b>Add（添加）</b>') + perms(['pages_show_list', 'pages_manage_posts', 'pages_read_engagement', 'pages_read_user_content', 'pages_manage_engagement', 'read_insights'])],
    ['填回调地址', ol('在左边找到 <b>Facebook Login</b>，点里面的 <b>Settings（设置）</b>', '找到 <b>Valid OAuth Redirect URIs</b>，把下面这行贴进去', '点页面底部的 <b>Save changes（保存）</b>') + cp('回调地址', s.apps.facebook.callback)],
    ['填隐私政策', ol('点左边的 <b>App settings（应用设置）</b>，再点 <b>Basic（基本）</b>', '把下面两个网址贴到对应的位置，保存', '先别关这个页面，下一步要用') + cp('Privacy Policy URL（隐私政策）', s.url + '/privacy') + cp('Data deletion（数据删除说明）', s.url + '/data-deletion')],
    ['最后，贴上编号和密钥', m('就在刚才的 <b>Basic（基本）</b> 页面最上面。密钥要点 <b>Show（显示）</b> 才看得到。')],
  ],
  instagram: s => [
    ['先换成专业号', m('只有专业号能自动发内容，免费，随时能换回来。已经是了就直接下一步。') + ol('在手机上打开 Instagram 的设置', '找到 <b>账户类型和工具</b>，切换为专业账户', '类型选 <b>商家</b>')],
    ['给应用加上 Instagram', go('打开 Meta 开发者后台', META) + ol('点开你给 Facebook 建的那个应用。没有的话，点 <b>Create App</b> 新建一个', '点 <b>Use cases（用例）</b>，再点 <b>Add use cases（添加）</b>', '选 <b>Manage messaging & content on Instagram</b>') + m('如果提示不能加到这个应用，就单独新建一个应用。')],
    ['打开需要的权限', ol('点这一项旁边的 <b>Customize（自定义）</b>', '选 <b>API setup with Instagram login</b>，别选成 Facebook login', '把下面 4 个权限都加上') + perms(['instagram_business_basic', 'instagram_business_content_publish', 'instagram_business_manage_comments', 'instagram_business_manage_insights'])],
    ['把自己加为测试账号', ol('点左边的 <b>App roles（应用角色）</b>，再点 <b>Roles</b>', '点 <b>Add people</b>，选 <b>Instagram Tester</b>，填你的 Instagram 用户名', '到 Instagram 网页版的设置里，找到 <b>应用和网站</b>，在测试邀请里点接受') + go('打开 Instagram 的应用和网站', 'https://www.instagram.com/accounts/manage_access/')],
    ['填回调地址', ol('回到 <b>API setup with Instagram login</b> 页面', '找到 <b>Set up Instagram business login</b>，点 <b>Set up</b>', '把下面这行贴到 <b>Redirect URL</b>，保存') + cp('回调地址', s.apps.instagram.callback)],
    ['最后，贴上编号和密钥', m('在 <b>API setup with Instagram login</b> 页面最上面。Instagram 有单独的一组，和 Facebook 的不一样。')],
  ],
  tiktok: s => [
    ['创建一个应用', go('打开 TikTok 开发者后台', 'https://developers.tiktok.com/apps/') + ol('注册并登录', '点 <b>Connect an app（连接应用）</b>，填名字和图标', '平台勾选 <b>Web</b>，把下面三个网址贴进去') + cp('网站', s.url) + cp('服务条款', s.url + '/terms') + cp('隐私政策', s.url + '/privacy')],
    ['先建一个测试环境', m('审核通过前，用测试环境（Sandbox）就能试。') + ol('在应用页面上方切到 <b>Sandbox</b>，点 <b>Create Sandbox</b>', '在 <b>Target users</b> 里加上你自己的 TikTok 账号', '后面几步都在这个测试环境里做')],
    ['加两个功能', ol('点 <b>Add products（添加产品）</b>', '加上 <b>Login Kit</b>', '加上 <b>Content Posting API</b>，并打开里面的 <b>Direct Post</b> 开关', '在 <b>Scopes</b> 里加上下面 3 个') + perms(['user.info.basic', 'video.publish', 'video.list'])],
    ['填回调地址', ol('在 <b>Login Kit</b> 里找到 <b>Redirect URI</b>，选 <b>Web</b>', '把下面这行贴进去，点 <b>Add a URI</b>', '点页面上方的 <b>Save（保存）</b>') + cp('回调地址', s.apps.tiktok.callback)],
    ['证明网站是你的', ol('在后台点 <b>URL properties</b>，选 <b>URL prefix</b>，贴上下面的网址', '下载它给你的 txt 文件，不要改名', '在这里上传，再回去点 <b>Verify（验证）</b>') + cp('网址', s.url + '/m/') + '<label class="up" style="min-height:84px"><span>上传 txt 文件</span><input type="file" accept=".txt,text/plain" data-c="ttfile"></label>'],
    ['最后，贴上编号和密钥', m('在应用页面的 <b>Credentials（凭证）</b> 里。用测试环境时，要复制 Sandbox 里的那一组。')],
  ],
  youtube: s => [
    ['打开 YouTube 功能', go('打开 Google 后台', 'https://console.cloud.google.com/apis/library/youtube.googleapis.com') + ol('看一下左上角，选对你的项目。没有就新建一个', '点蓝色的 <b>Enable（启用）</b>')],
    ['加上权限', go('打开权限页面', 'https://console.cloud.google.com/auth/scopes') + ol('点 <b>Add or remove scopes（添加或移除范围）</b>', '拉到最下面的输入框，贴上下面这行，点 <b>Add to table</b>', '点 <b>Update</b>，再点 <b>Save</b>') + cp('权限', 'https://www.googleapis.com/auth/youtube.force-ssl')],
    ['填回调地址', go('打开客户端页面', 'https://console.cloud.google.com/auth/clients') + ol('点开已有的客户端。没有就点 <b>Create client</b>，类型选 <b>Web application</b>', '在 <b>Authorized redirect URIs</b> 点 <b>Add URI</b>，贴上下面这行', '点 <b>Save（保存）</b>') + cp('回调地址', s.apps.youtube.callback)],
    ['正式发布应用', go('打开受众页面', 'https://console.cloud.google.com/auth/audience') + ol('点 <b>Publish app（发布应用）</b>，再点确认') + m('不点的话，每 7 天就会掉线一次。')],
    ['最后，贴上编号和密钥', m('在刚才的客户端页面里。如果看不到完整的密钥，点 <b>Add secret</b> 新建一个。')],
  ],
  google: s => [
    ['填应用信息', go('打开 Google 后台', 'https://console.cloud.google.com/auth/branding') + ol('没有项目就新建一个', '应用名称和邮箱照实填，用户类型选 <b>External（外部）</b>', '把下面两个网址贴进去，保存') + cp('首页', s.url) + cp('隐私政策', s.url + '/privacy')],
    ['创建客户端', go('打开客户端页面', 'https://console.cloud.google.com/auth/clients') + ol('点 <b>Create client</b>，类型选 <b>Web application</b>', '在 <b>Authorized redirect URIs</b> 点 <b>Add URI</b>，贴上下面这行', '点 <b>Create</b>，先别关弹出的窗口') + cp('回调地址', s.apps.google.callback)],
    ['正式发布应用', go('打开受众页面', 'https://console.cloud.google.com/auth/audience') + ol('点 <b>Publish app（发布应用）</b>，再点确认') + m('不点的话，只有你加过的测试账号能登录。')],
    ['最后，贴上编号和密钥', m('就是创建客户端后弹出的那两行。如果看不到完整的密钥，点 <b>Add secret</b> 新建一个。')],
  ],
  x: s => [
    ['创建一个应用', go('打开 X 开发者后台', 'https://console.x.com') + ol('用你的 X 账号登录，按提示注册开发者', '点 <b>Create App（创建应用）</b>，填名字和用途')],
    ['设置登录方式', ol('在应用里找到 <b>User authentication settings</b>，点 <b>Set up</b>', '权限选 <b>Read and write（读和写）</b>', '类型选 <b>Web App</b>', '把下面两行贴进去，保存') + cp('Callback URI（回调地址）', s.apps.x.callback) + cp('Website URL（网站）', s.url)],
    ['充值', ol('在后台找到 <b>Billing（账单）</b>，充一点余额', '设一个每月花费上限，避免意外多花') + m('2026 年 12 月的价格：发一条约 0.015 美元。以 X 后台显示的为准。')],
    ['最后，贴上编号和密钥', m('保存登录方式后会弹出来，也可以在 <b>Keys and tokens</b> 里找到。要 <b>OAuth 2.0</b> 那一组，不是 API Key。')],
  ],
};
