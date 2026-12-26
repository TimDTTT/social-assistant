import { IC } from './icons.js';
import { AFTER, LABEL, NAME as APP, NEED, STEPS } from './setup.js';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'), $ = q => document.querySelector(q);
const ic = k => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${IC[k]}</svg>`;
const GG = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
const LOGO = '<div class="logo"><img src="/icon.svg" width="32" height="32" alt="">社媒助理</div>';
let shown = null, boot, S, R = null, view = 'today', sheet = null, tt, raw = '', cur = null, lang = 'zh', mode = 'login', creator = null, busy = false, tk = {};
const noTk = () => ({ on: {}, privacy: '', comment: false, duet: false, stitch: false, disclose: false, organic: false, branded: false, yt: { privacy: 'public', kids: false }, d: { ai: false, paid: false } });
// 同一个平台，发视频时换成它的短视频名字
const plab = (id, vid) => vid && id === 'instagram' ? 'Instagram Reels' : vid && id === 'facebook' ? 'Facebook Reels' : nameOf(id);
// 确认页：中文看意思，原文是最终会发出去的样子
const zhOf = (p, id) => (p.versions[id]?.lines || p.lines).map(l => l.zh).join('\n');
const ptext = (p, id, o) => `<div class="capt">${esc(lang === 'zh' ? zhOf(p, id) : id === 'youtube' ? ytText(p, o) : p.captions[id])}</div>`, pedit = id => `<button class="txt" data-a="sheet" data-v="edit:${id}">改这版</button>`;
const isShort = m => m?.kind === 'video' && m.width <= m.height;
const goes = (id, p, o) => id === 'tiktok' ? !!o.privacy && o.privacy !== 'no' : o.on[id] !== false && (id !== 'youtube' || isShort(mediaOf(p)[0])) && (id !== 'x' || !!p.captions.x);
const ytKey = p => (p.versions.youtube?.title || '') + p.captions.youtube; // YouTube 这版变了，才丢掉卖家手填的标题和说明
const ytTitle = (p, o) => o.yt.key === ytKey(p) && o.yt.title !== undefined ? o.yt.title : p.versions.youtube?.title || p.lines[0].text.replace(/[<>]/g, '').slice(0, 100), ytText = (p, o) => o.yt.key === ytKey(p) && o.yt.text !== undefined ? o.yt.text : p.captions.youtube;
const pick = {}; // 每条内容的平台选择，只存在这一页
const P = id => pick[id] ??= noTk();

async function api(path, body, form) {
  const r = await fetch('/api/' + path, body === undefined ? {} : { method: 'POST', body: form ? body : JSON.stringify(body), headers: form ? {} : { 'content-type': 'application/json' } }).catch(() => { throw new Error('网络不通，请检查后再试'); });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { boot.signedIn = false; S = null; sheet = null; draw(); }
  if (!r.ok) throw new Error(d.error || '出了点问题，请再试一次');
  return d;
}
function toast(msg, act) { clearTimeout(tt); $('#toast').innerHTML = esc(msg) + (act ? `<button data-a="${act[1]}" data-v="${esc(act[2] ?? '')}">${act[0]}</button>` : ''); tt = setTimeout(() => $('#toast').innerHTML = '', act ? 8000 : 4500); }
async function load(force) {
  const s = await api('state'), t = JSON.stringify(s), done = S ? s.jobs.filter(j => j.status === 'failed' && S.jobs.some(o => o.id === j.id && o.status === 'running')) : [];
  if (done.length) toast(done[0].error);
  if (t === raw && !force) return; raw = t; S = s;
  if (view === 'results') R = await api('results');
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && document.activeElement.type !== 'checkbox';
  if (force || (!typing && !sheet)) draw();
}
const act = async (fn, ok) => { if (busy) return; busy = true; document.body.style.cursor = 'progress'; try { const r = await fn(); if (ok) toast(ok); await load(true); return r ?? true; } catch (e) { toast(e.message); if (S) load(true).catch(() => {}); } finally { busy = false; document.body.style.cursor = ''; } };

/* ---------- 小工具 ---------- */
const wk = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const inTz = (t, tz) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).formatToParts(t).map(x => [x.type, x.value])); return { ...p, wd: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() }; };
const when = (t, tz = S.shop.tz) => { const p = inTz(t, tz); return `${wk[p.wd]} ${p.month}月${p.day}日 ${p.hour}:${p.minute}`; };
const marketZh = () => S.markets.find(m => m[0] === S.shop.market)[1];
const drafts = () => S.posts.filter(p => p.status === 'draft'), waiting = () => S.inbox.filter(c => c.status === 'new'), prod = id => S.products.find(p => p.id === id);
const mediaOf = p => p.media.map(i => prod(p.product_id)?.media.find(m => m.id === i)).filter(Boolean), thumb = p => { const m = mediaOf(p)[0]; return m ? `<img src="/m/${m.thumb}" alt="${esc(p.title)}">` : ''; };
const running = (k, ref) => S.jobs.some(j => j.kind === k && j.status === 'running' && (ref === undefined || j.ref === ref));
const linked = () => S.platforms.filter(p => p.status === 'ok'), ready = p => p.status === 'ready' && p.media.length && p.facts.some(f => f.status === 'ok'), asks = () => S.products.flatMap(p => p.facts.filter(f => f.status === 'pending' && f.question).map(f => ({ ...f, p })));
const trouble = () => S.posts.flatMap(p => p.targets.filter(t => ['failed', 'check'].includes(t.status)).map(t => ({ ...t, p })));
const late = (p, t) => t.status === 'pending' && t.error && t.next_at - p.at > 2 * 36e5, delayed = () => S.posts.flatMap(p => p.targets.filter(t => late(p, t)).map(t => ({ ...t, p })));
const nameOf = id => S.platforms.find(p => p.id === id).name;
const wait = (t, s) => `<div class="card row" role="status"><span class="spin"></span><div class="tight"><b>${t}</b><span class="m">${s}</span></div></div>`;
const pst = p => p.status === 'draft' ? ['待确认', 'w'] : p.targets.some(t => ['failed', 'check'].includes(t.status)) ? ['要处理', 'w'] : p.targets.length && p.targets.every(t => ['published', 'skipped'].includes(t.status)) ? ['已发布', ''] : p.targets.some(t => late(p, t)) ? ['已推迟', 'w'] : p.targets.some(t => t.status === 'working' || t.published_at) ? ['发布中', 'k'] : ['会按时发布', 'k'];

/* ---------- 页面 ---------- */
const banners = () => {
  const bad = S.platforms.filter(p => p.status === 'expired');
  return (S.pickPage ? `<div class="bn">${ic('warn')}<p><b>还差一步：选择 Facebook 主页</b></p><button class="go" data-a="sheet" data-v="page">去选择</button></div>` : '') +
    (bad.length ? `<div class="bn">${ic('warn')}<p><b>${bad.map(p => p.name).join('、')} 连接已失效</b><br><span class="m">重新连接后才能继续发布。</span></p><a class="btn go" href="/auth/${bad[0].id}">重新连接</a></div>` : '') +
    (S.ai && S.ai.status !== 'ok' ? `<div class="bn">${ic('warn')}<p><b>${esc(S.ai.error)}</b><br><span class="m">处理好之前，不能写新内容，也不能翻译留言。已确认的内容照常发布。</span></p><button class="alt" data-a="aicheck">处理好了，再试</button><button class="go" data-a="sheet" data-v="ai">换密钥</button></div>` : '') +
    delayed().slice(0, 3).map(t => `<div class="bn">${ic('clock')}<p><b>“${esc(t.p.title)}”推迟发到 ${nameOf(t.platform)}</b><br><span class="m">${esc(t.error)}。你这里 ${when(t.next_at, HERE)} 以后会自动发出，不用操作。</span></p><button class="alt" data-a="target" data-v="${t.id}:skip">不发了</button></div>`).join('') +
    trouble().slice(0, 3).map(t => `<div class="bn r">${ic('warn')}<p><b>“${esc(t.p.title)}”在 ${nameOf(t.platform)} ${t.status === 'check' ? '可能已发出' : '没发出去'}</b><br><span class="m">${esc(t.error)}</span></p>${t.status === 'check' ? `<button class="alt" data-a="target" data-v="${t.id}:sent">已经发出了</button><button class="alt" data-a="target" data-v="${t.id}:retry">没有，重新发送</button>` : `<button class="alt" data-a="target" data-v="${t.id}:skip">不发了</button><button class="go" data-a="target" data-v="${t.id}:retry">重新发送</button>`}</div>`).join('');
};
// 平台还没开通时：管理员看到“去开通”，卖家只看到“即将开放”
const soon = id => S.setup ? `<button class="go" data-a="sheet" data-v="set:${id}">去开通</button>` : '<span class="tag">即将开放</span>';
const adminCard = s => `<section class="card"><h2>开通管理</h2><p class="m">只有你能看到。每个平台只要开通一次，卖家就能自己点“连接”，不用做这些。建议用电脑操作。</p>${[...Object.keys(APP).map(k => [k, APP[k], s.apps[k].ready ? '已开通' + (s.apps[k].linked ? `，${s.apps[k].linked} 个店铺连着` : '') : NEED[k], s.apps[k].ready]), ['relay', '你自己的 AI 接口', s.relay ? `${esc(s.relay.name)}，${s.relay.models.length} 个模型` : '不开通也能用，卖家会接 DeepSeek 或 ChatGPT', !!s.relay], ['info', '公司信息', esc(s.company) + (s.contact ? '，' + esc(s.contact) : '，还没填联系邮箱'), !!s.contact]].map(r => `<div class="li"><div class="tight"><b>${r[1]}</b><span class="m">${r[2]}</span></div><button class="${r[3] ? 'alt' : 'go'}" data-a="sheet" data-v="${r[0] === 'relay' || r[0] === 'info' ? r[0] : 'set:' + r[0]}">${r[3] ? '修改' : r[0] === 'info' ? '去填写' : '去开通'}</button></div>`).join('')}</section>`;
const V = {
  today() {
    const n = drafts().length, c = waiting(), q = asks()[0], next = S.posts.find(p => p.status === 'approved' && p.at > Date.now()), ok = S.products.some(ready), reading = running('read');
    if (!S.ai || !ok || !linked().length) {
      const p = S.products[0];
      const step = [[S.ai, '接入 AI', `用你自己的 ${S.aiOffers.map(o => esc(o.name)).join(' 或 ')} 来写内容`, 'ai', '去接入'], [ok, '添加一个商品', '放商品链接，或上传图片写几个卖点', 'add', '添加'], [linked().length, '连接社媒账号', 'Facebook、Instagram、TikTok、YouTube、X，先连一个就行', 'link', '去连接']];
      return `<div class="pg nar"><div class="tight"><h1>三步就能开始</h1><p class="m">做完后，AI 会写好一周内容，等你确认。</p></div>${banners()}${reading ? wait('正在读你的商品', '通常不到一分钟') : ''}
      <section class="card steps">${step.map(s => `<div class="li"><div class="tight"><b>${s[1]}</b><span class="m">${s[2]}</span></div>${s[0] ? `<span class="tag k">完成</span>` : `<button class="${s === step.find(x => !x[0]) ? 'go' : 'alt'}" ${s[3] === 'add' && !S.ai ? 'disabled' : ''} data-a="sheet" data-v="${s[3]}">${s[4]}</button>`}</div>`).join('')}</section>
      ${p && p.status !== 'reading' && !ready(p) ? `<section class="st"><h2>还差一点</h2>${pcard(p)}</section>` : ''}</div>`;
    }
    const first = drafts()[0];
    return `<div class="pg"><h1>${n ? '先确认接下来的内容' : c.length ? `有 ${c.length} 位客户在等你回复` : '今天都处理好了'}</h1>${banners()}
    ${q ? `<section class="card st"><div class="tight"><h2>${esc(q.question)}</h2><p class="m">${esc(q.p.name)}：${esc(q.why || '资料里没写清楚')}</p></div><div class="row"><button class="alt" data-a="fact" data-v="${q.id}:1">是</button><button class="alt" data-a="fact" data-v="${q.id}:0">不是</button></div></section>` : ''}
    ${running('plan') ? wait('AI 正在写接下来一周的内容', '按平台分别写，大约两三分钟，可以先去做别的') : `<section class="card focus"><div>${n ? `<h2>${n} 条内容等你确认</h2><p class="m">一条一条看，大约 ${Math.max(1, Math.ceil(n / 2))} 分钟。你没点通过的，不会发布。</p><button class="go lg" data-a="review">开始确认</button>` : next ? `<h2>内容都排好了</h2><p class="m">下一条在${marketZh()}时间 ${when(next.at)} 发布：${esc(next.title)}。</p><button class="alt" data-a="nav" data-v="content">查看安排</button>` : `<h2>还没有安排内容</h2><p class="m">AI 会按你的商品写好 6 条，等你确认。</p><button class="go lg" data-a="plan">写一周内容</button>`}</div>${(first || next) ? thumb(first || next) : `<img src="/m/${S.products.find(ready).media[0].thumb}" alt="">`}</section>`}
    <section class="st"><h2>${c.length ? '客户留言' : '客户留言都回复了'}</h2>${S.inbox.filter(x => ['new', 'check'].includes(x.status)).map(cm).join('') || `<p class="m">${S.platforms.find(p => p.id === 'tiktok').status ? '新留言会出现在这里。TikTok 不开放留言接口，请在 TikTok 里回复。' : '有新留言会出现在这里。'}</p>`}</section></div>`;
  },
  content() {
    const n = drafts().length, up = S.posts.filter(p => p.at > Date.now() - 6 * 36e5 || p.status === 'draft'), old = S.posts.filter(p => !up.includes(p)).reverse(), can = S.products.some(ready) && !running('plan') && up.length < 6;
    const card = p => { const s = pst(p); return `<button class="pc" data-a="open" data-v="${p.id}">${thumb(p)}<span><span class="tag ${s[1]}">${s[0]}</span><h3>${esc(p.title)}</h3><span class="m">${when(p.at)}</span></span></button>`; };
    return `<div class="pg"><div class="row sp"><div class="tight"><h1>内容</h1><p class="m">${n ? `${n} 条待确认` : up.length ? '全部确认好了' : '还没有安排'}　时间为${marketZh()}时间</p></div><div class="row">${can ? `<button class="${n ? 'alt' : 'go'}" data-a="plan">${up.length ? '补满一周' : '写一周内容'}</button>` : ''}${n ? '<button class="go" data-a="review">逐条确认</button>' : ''}</div></div>${banners()}${running('plan') ? wait('AI 正在写内容', '按平台分别写，大约两三分钟') : ''}
    ${up.length ? `<div class="week">${up.map(card).join('')}</div>` : ''}${old.length ? `<h2>已经过去的</h2><div class="week">${old.slice(0, 12).map(card).join('')}</div>` : ''}
    <section class="card row sp"><div class="tight" style="flex:1 1 220px"><h2>Reddit 发帖助手</h2><p class="m">AI 对照社区规则写好帖子，你自己去 Reddit 发。</p></div><button class="alt" data-a="nav" data-v="reddit">打开</button></section></div>`;
  },
  reddit() {
    const l = S.reddit.items, can = S.ai && S.products.some(rdOk);
    return `<div class="pg nar"><div class="row sp"><div class="row" style="flex-wrap:nowrap"><button class="ico" data-a="nav" data-v="content" aria-label="返回内容">${ic('l')}</button><h1>Reddit 发帖助手</h1></div>${can ? `<button class="go" data-a="sheet" data-v="rnew">${ic('plus')}写一篇</button>` : ''}</div>
    ${can ? '' : '<div class="card empty"><h2>先准备好 AI 和商品</h2><p class="m">接入 AI，并确认至少一个商品的卖点，才能写帖子。</p><button class="go" data-a="nav" data-v="today">去首页准备</button></div>'}
    ${S.reddit.week >= 2 ? `<div class="bn">${ic('warn')}<p><b>7 天内已经发了 ${S.reddit.week} 篇</b><br><span class="m">发得太密，容易被当成垃圾信息。先去回复别人，过几天再发。</span></p></div>` : ''}
    ${l.map(rcard).join('') || (can ? '<div class="card empty"><h2>还没有帖子</h2><p class="m">选一个社区，把它的规则粘贴进来。不适合推广的社区，AI 会直接告诉你。</p></div>' : '')}</div>`;
  },
  review() {
    const list = drafts(), p = S.posts.find(x => x.id === cur && x.status === 'draft') || list[0];
    if (!p) return `<div class="rv"><div class="mid"><span class="ok">${ic('ok')}</span><h1>都安排好了</h1><p class="m">会按时发布，不用守着电脑。有客户留言时，会出现在首页。</p><button class="go lg" data-a="nav" data-v="today">回到首页</button></div></div>`;
    cur = p.id; const slide = shown !== cur; shown = cur; const ms = mediaOf(p), o = P(p.id), acc = S.platforms.filter(x => x.status === 'ok'), tkOn = acc.some(x => x.id === 'tiktok'), useTk = tkOn && o.privacy && o.privacy !== 'no', vid = ms[0]?.kind === 'video';
    if (tkOn && creator === null) { creator = {}; api('tiktok/creator').then(c => { creator = c; draw(); }).catch(e => { creator = { err: e.message }; draw(); }); }
    const PV = { PUBLIC_TO_EVERYONE: '所有人', MUTUAL_FOLLOW_FRIENDS: '互相关注的朋友', FOLLOWER_OF_CREATOR: '粉丝', SELF_ONLY: '仅自己可见' };
    const ck = (k, l, off) => `<label class="k"><input type="checkbox" data-c="tk" data-v="${k}" ${o[k] && !off ? 'checked' : ''} ${off ? 'disabled' : ''}>${l}${off ? '<span class="m">（账号已关闭）</span>' : ''}</label>`;
    const need = !acc.length ? '' : tkOn && !o.privacy && !creator?.err ? '先选择 TikTok 上谁能看' : o.disclose && !o.organic && !o.branded && useTk ? '请选择推广类型' : o.disclose && o.branded && o.privacy === 'SELF_ONLY' ? '替别人推广不能设为仅自己可见' : !acc.some(x => goes(x.id, p, o)) ? '至少选一个平台' : '';
    const has = id => acc.some(x => x.id === id), useYt = has('youtube') && goes('youtube', p, o), useX = has('x') && goes('x', p, o), noLen = has('x') && !p.captions.x, miss = acc.filter(x => !p.versions[x.id] && (x.id !== 'youtube' || isShort(ms[0])));
    const i = list.indexOf(p);
    return `<div class="rv"><div class="bar"><button class="ico" data-a="nav" data-v="today" aria-label="退出">${ic('x')}</button><div class="seg" role="img" aria-label="还有 ${list.length} 条">${list.map(x => `<i class="${x === p ? 'c' : ''}"></i>`).join('')}</div><button class="ico" data-a="step" data-v="-1" aria-label="上一条" ${i < 1 ? 'disabled' : ''}>${ic('l')}</button><button class="ico" data-a="step" data-v="1" aria-label="下一条" ${i >= list.length - 1 ? 'disabled' : ''}>${ic('r')}</button></div>
    <div class="rb ${slide ? 'in' : ''}"><div class="st">${vid ? `<video class="shot" controls playsinline preload="metadata" poster="/m/${ms[0].thumb}" src="/m/${ms[0].file}"></video>` : ms[0] ? `<img class="shot" src="/m/${ms[0].file}" alt="${esc(p.title)}">` : ''}${ms.length > 1 ? `<div class="ths">${ms.slice(1).map(m => `<span class="th"><img src="/m/${m.thumb}" alt=""></span>`).join('')}</div>` : ''}</div>
    <div class="st"><div class="row sp"><h2>${esc(p.title)}</h2><div class="sw"><button data-a="lang" data-v="zh" aria-pressed="${lang === 'zh'}">中文</button><button data-a="lang" data-v="en" aria-pressed="${lang === 'en'}">原文</button></div></div>
    ${acc.length ? '' : `<div class="cap">${p.lines.map(l => `<p>${esc(l[lang === 'zh' ? 'zh' : 'text'])}</p>`).join('')}</div>`}
    ${p.warn ? `<div class="bn">${ic('warn')}<p>${esc(p.warn)}</p></div>` : ''}
    <div class="row"><button class="alt" data-a="sheet" data-v="edit">${ic('edit')}全部修改</button><button class="alt" data-a="swap">${ic('swap')}换一条</button><button class="alt" data-a="sheet" data-v="pics">换图</button></div>
    <div><div class="ln">${ic('tip')}<span>${esc(p.why)}</span></div><div class="ln">${ic('clock')}<span>${marketZh()}时间 ${when(p.at)}<br><span class="m">你这里 ${when(p.at, HERE)}</span></span><button class="txt" data-a="sheet" data-v="time">改时间</button></div></div>
    ${miss.length ? `<div class="bn">${ic('warn')}<p><b>${miss.map(x => plab(x.id, vid)).join('、')} 还没有单独写</b><br><span class="m">现在用的是通用版。</span></p><button class="go" data-a="adapt">按平台写</button></div>` : ''}
    <div class="pfs">${acc.filter(x => x.id !== 'tiktok').map(x => x.id === 'youtube' && !isShort(ms[0]) ? `<div class="pf"><p class="m">YouTube Shorts 只能发竖屏或方形视频，这条不会发。</p></div>` : x.id === 'x' && noLen ? `<div class="pf"><div class="row sp"><p class="m" style="flex:1">第一句超过了 X 的字数上限，这条不会发到 X。</p>${pedit('x')}</div></div>` : `<div class="pf"><div class="row sp" style="flex-wrap:nowrap"><label class="k"><input type="checkbox" data-c="pf" data-v="${x.id}" ${o.on[x.id] === false ? '' : 'checked'}>${plab(x.id, vid)}<span class="m">${esc(x.account)}</span></label>${o.on[x.id] === false ? '' : pedit(x.id)}</div>${o.on[x.id] === false ? '' : ptext(p, x.id, o)}${x.id === 'x' && useX && p.xCut ? `<p class="m">X 最多 280 字符，最后 ${p.xCut} 句不会出现在 X 上。</p>` : ''}${x.id === 'youtube' && useYt ? `<div class="st"><label class="f">标题<input data-i="title" maxlength="100" value="${esc(ytTitle(p, o))}"></label><label class="f">谁能看到<select data-c="ytpriv">${[['public', '所有人'], ['unlisted', '有链接的人'], ['private', '仅自己']].map(([k, l]) => `<option value="${k}" ${o.yt.privacy === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="k"><input type="checkbox" data-c="kids" ${o.yt.kids ? 'checked' : ''}>这是专门给儿童看的</label><details><summary>修改说明文字</summary><textarea data-i="text" maxlength="4000" aria-label="YouTube 说明文字">${esc(ytText(p, o))}</textarea></details><p class="m" style="font-size:13px">By clicking “通过”, you certify that the content you are uploading complies with the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube Terms of Service</a> (including the <a href="https://www.youtube.com/howyoutubeworks/policies/community-guidelines/" target="_blank" rel="noopener">YouTube Community Guidelines</a>). Please be sure not to violate others' copyright or privacy rights.</p></div>` : ''}</div>`).join('')}
    ${useYt || useX ? `<div class="pf"><b>告诉 ${[useYt && 'YouTube', useX && 'X'].filter(Boolean).join(' 和 ')}</b><div class="sub"><label class="k"><input type="checkbox" data-c="say" data-v="ai" ${o.d.ai ? 'checked' : ''}>画面是 AI 生成的，或用 AI 大幅改过</label><label class="k"><input type="checkbox" data-c="say" data-v="paid" ${o.d.paid ? 'checked' : ''}>替别的品牌推广（有报酬）</label></div></div>` : ''}
    ${tkOn ? `<div class="pf"><div class="row sp"><b>TikTok</b><span class="m">${esc(creator?.name || '')}</span>${o.privacy === 'no' ? '' : pedit('tiktok')}</div>${o.privacy === 'no' ? '' : ptext(p, 'tiktok', o)}${creator?.err ? `<p class="err">${esc(creator.err)}</p>` : `<label class="f">谁能看到这条内容？<select data-c="priv"><option value="">请选择</option>${(creator?.privacy || []).map(v => `<option value="${v}" ${o.privacy === v ? 'selected' : ''}>${PV[v] || v}</option>`).join('')}<option value="no" ${o.privacy === 'no' ? 'selected' : ''}>这条不发 TikTok</option></select></label>`}
    ${useTk ? `<div class="sub">${ck('comment', '允许留言', creator.noComment)}${vid ? ck('duet', '允许合拍', creator.noDuet) + ck('stitch', '允许拼接', creator.noStitch) : '<p class="m">图片会由 TikTok 自动配乐。</p>'}</div><div class="sub"><label class="k"><input class="tg" type="checkbox" data-c="tk" data-v="disclose" ${o.disclose ? 'checked' : ''}>这是推广内容</label><p class="m">推广自己的商品或替品牌推广时，按 TikTok 规定需要打开。</p>${o.disclose ? ck('organic', '推广自己的品牌或商品') + ck('branded', '替别的品牌推广（有报酬）') + `<p class="m">会标注为“${o.branded ? 'Paid partnership' : 'Promotional content'}”。</p>` : ''}</div>` : ''}</div>` : ''}</div></div></div>
    <div class="foot">${useTk ? `<p class="cons">By posting, you agree to TikTok's ${o.disclose && o.branded ? '<a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener">Branded Content Policy</a> and ' : ''}<a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>. 点“通过”即表示同意，发布后可能要几分钟才显示。</p>` : ''}<div class="dock">${acc.length ? `<button class="go lg" data-a="pass" ${need ? 'disabled' : ''}>${need || (p.warn ? '核对过了，通过' : '通过')}</button>` : '<button class="go lg" data-a="sheet" data-v="link">先连接账号</button>'}</div></div></div>`;
  },
  products: () => `<div class="pg nar"><div class="row sp"><h1>商品</h1><button class="go" data-a="sheet" data-v="add">${ic('plus')}添加商品</button></div><p class="m">AI 只会用这里你认可的信息，不会自己编。</p>${S.products.map(pcard).join('') || '<div class="card empty"><h2>还没有商品</h2><p class="m">放一个商品链接，或上传图片写几个卖点。</p></div>'}</div>`,
  results() {
    if (!R) { api('results').then(r => { R = r; draw(); }).catch(e => toast(e.message)); return '<div class="pg nar"><h1>结果</h1></div>'; }
    const d = (k) => { const x = R.now[k] - R.before[k]; return R.before[k] || x ? `<span class="m">比上周${x > 0 ? '多 ' + x : x < 0 ? '少 ' + -x : '持平'}</span>` : ''; }, max = Math.max(1, ...R.topics.map(t => t.avg)), v = R.verdict;
    return `<div class="pg nar"><h1>${v ? `“${esc(v.best)}”最受欢迎` : R.ripe ? '数据还少，先不下结论' : R.top.length ? '刚发布，过两天再看' : '发布后这里会有结果'}</h1><p class="m">${v ? `${v.ratio ? `平均互动是“${esc(v.worst)}”的 ${v.ratio} 倍。` : ''}写下一周内容时，AI 会往这个方向多安排。` : '同一类内容发过两条以上，并且有足够互动，才会给出判断。'}</p>
    <section class="card stat">${[['posts', '发布'], ['comments', '留言'], ['clicks', '点进商品页']].map(([k, l]) => `<div><span class="m">${l}</span><b>${R.now[k]}</b>${d(k)}</div>`).join('')}</section><p class="m">最近 7 天。点击数来自系统生成的链接，已去掉常见机器人。</p>
    ${R.topics.length ? `<section class="card"><h2>每条平均互动</h2>${R.topics.map(t => `<div class="br"><span>${esc(t.topic)}</span><span class="bar2" style="width:${Math.max(2, t.avg / max * 100)}%"></span><b>${t.avg < 10 ? +t.avg.toFixed(1) : Math.round(t.avg)}</b></div>`).join('')}<p class="m">互动 = 点赞 + 留言 + 分享，只算发布满两天的。</p></section>` : ''}
    ${R.youtube.length ? `<section class="card"><h2>YouTube Shorts</h2><p class="m">数据来自 YouTube，按它的规定单独列出，不算进上面和下面的互动。</p>${R.youtube.map(t => `<div class="li"><span>${esc(t.title)}</span><span class="m">${t.views ?? 0} 次观看，${t.likes ?? 0} 赞，${t.comments ?? 0} 留言</span></div>`).join('')}</section>` : ''}
    ${R.top.length ? `<section class="card"><h2>单条表现</h2>${R.top.map(t => `<div class="li"><div class="tight"><span>${esc(t.title)}</span><span class="m">${esc(t.topic)}</span></div><span class="m">${t.views != null ? `${t.views} 次观看，` : ''}${t.engagement} 互动，${t.clicks} 点击</span></div>`).join('')}</section>` : ''}</div>`;
  },
  prefs: () => `<div class="pg nar"><h1>设置</h1>
    ${S.setup ? adminCard(S.setup) : ''}
    <section class="card"><h2>社媒账号</h2>${S.platforms.map(p => `<div class="li"><div class="tight"><b>${p.name}</b><span class="m">${p.account ? esc(p.account) + (p.status === 'expired' ? '，连接已失效' : '') : { facebook: '需要主页，个人号不行', instagram: '需要专业号；发视频就是 Reels', tiktok: '发图文和视频；留言需到 TikTok 里回', youtube: '发竖屏视频；账号要先有频道', x: '发图文和视频' }[p.id]}</span></div>${!p.ready ? soon(p.id) : p.status === 'ok' ? `<button class="alt" data-a="sheet" data-v="off:${p.id}">断开</button>` : `<a class="btn go" href="/auth/${p.id}">${p.account ? '重新连接' : '连接'}</a>`}</div>`).join('')}</section>
    <section class="card st"><h2>AI</h2>${S.ai ? `<div class="li"><div class="tight"><b>${esc(S.ai.name)}</b><span class="${S.ai.status === 'ok' ? 'm' : 'err'}">${S.ai.status === 'ok' ? (S.ai.model ? esc(S.ai.model) + '，' : '') + '密钥尾号 ' + esc(S.ai.hint) : esc(S.ai.error)}</span></div><div class="row">${S.ai.status === 'ok' ? '' : '<button class="alt" data-a="aicheck">再试一次</button>'}<button class="alt" data-a="sheet" data-v="ai">更换</button><button class="txt" data-a="airemove">移除</button></div></div>` : `<p class="m">写内容和翻译留言要用你自己的 ${S.aiOffers.map(o => esc(o.name)).join(' 或 ')}。</p><div><button class="go" data-a="sheet" data-v="ai">接入 AI</button></div>`}</section>
    <section class="card st"><h2>写作要求</h2><p class="m">每条内容都会遵守。你修改内容时提的长期要求也会记在这里。</p>${S.shop.rules.map((r, i) => `<div class="li"><span>${esc(r)}</span><button class="ico" data-a="unrule" data-v="${i}" aria-label="删除">${ic('x')}</button></div>`).join('')}<form class="row" data-f="rule"><input name="r" maxlength="80" placeholder="例如：语气轻松一点" aria-label="新要求" style="flex:1 1 200px;width:auto"><button class="alt">添加</button></form></section>
    <section class="card st"><h2>主页链接</h2><p class="m">除了 Facebook，其他平台的正文里都不放链接。把这个网址放进各平台的个人主页，客户就能从那里点进你的商品。</p><div class="capt">${esc(S.shop.bio)}</div><div class="row"><button class="alt" data-a="copy" data-v="${esc(S.shop.bio)}">复制</button><label class="row"><input class="tg" type="checkbox" data-c="bio" ${S.shop.bioReady ? 'checked' : ''}>我已经放好了</label></div><p class="m">打开后，文案会加上“链接在主页”。</p></section>
    <section class="card"><form class="st" data-f="shop"><h2>店铺</h2><label class="f">店铺名<input name="name" value="${esc(S.shop.name)}" maxlength="60" required></label><label class="f">主要市场<select name="market">${S.markets.map(m => `<option value="${m[0]}" ${m[0] === S.shop.market ? 'selected' : ''}>${m[1]}</option>`).join('')}</select></label><div><button class="alt">保存</button></div></form></section>
    <section class="card st"><h2>账户</h2><p class="m">${esc(S.email)}</p>${S.google === null ? '' : `<div class="li"><div class="tight"><b>Google 登录</b><span class="m">${S.google ? '已绑定，可以直接用 Google 登录' : '绑定后不用再输密码'}</span></div>${S.google ? '<button class="alt" data-a="gunbind">解除</button>' : '<button class="alt" data-a="gbind">绑定</button>'}</div>`}<div class="row"><button class="alt" data-a="sheet" data-v="pw">${S.hasPass ? '改密码' : '设置密码'}</button><button class="alt" data-a="logout">退出登录</button><button class="txt err" data-a="sheet" data-v="gone">删除店铺和全部数据</button></div></section></div>`,
};
const rdOk = p => p.status === 'ready' && p.facts.some(f => f.status === 'ok'), rd = id => S.reddit.items.find(d => d.id == id), rtext = d => d.body.map(l => l.text).join('\n\n');
function rcard(d) {
  const name = 'r/' + esc(d.community), sub = `<span class="m">${esc(prod(d.product_id)?.name || '')}</span>`, del = `<button class="txt" data-a="rdel" data-v="${d.id}">删除</button>`;
  if (d.status === 'writing') return wait(`正在写发到 ${name} 的帖子`, '先看社区规则，再动笔，大约一分钟');
  if (d.status === 'failed') return `<section class="card st"><h2>${name}</h2><p class="err">${esc(d.error)}</p><div class="row"><button class="go" data-a="redo" data-v="${d.id}">再试一次</button>${del}</div></section>`;
  if (d.status === 'posted') return `<section class="card row sp"><div class="tight" style="flex:1 1 220px"><b>${esc(d.title_zh)}</b><span class="m">${name}，${when(d.posted_at, HERE)}</span></div><div class="row"><a href="${esc(d.url)}" target="_blank" rel="noopener">去看看</a>${del}</div></section>`;
  const err = d.error ? `<p class="err">${esc(d.error)}</p>` : '', head = (t, c) => `<div class="row sp"><div class="tight"><h2>${name}</h2>${sub}</div><span class="tag ${c}">${t}</span></div>`;
  if (d.fit === 'no') return `<section class="card st">${head('不建议发', 'w')}${err}<p>${esc(d.reason)}</p><p class="m">硬发容易被删帖或封号，换一个社区更稳妥。</p><div>${del}</div></section>`;
  return `<section class="card st">${head(d.fit === 'ask' ? '发之前要先做一步' : '可以发', d.fit === 'ask' ? 'w' : 'k')}${err}
  <p>${esc(d.reason)}</p>${d.tips.length ? `<ul class="ol">${d.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
  ${d.warn ? `<div class="bn">${ic('warn')}<p>${esc(d.warn)}</p></div>` : ''}
  ${d.mod ? `<div class="rep"><b>先问管理员</b><span>${esc(d.mod.zh)}</span><span class="m">${esc(d.mod.text)}</span><div><a class="btn go" href="https://www.reddit.com/message/compose?to=${encodeURIComponent('r/' + d.community)}" target="_blank" rel="noopener" data-a="rmod" data-v="${d.id}">复制并联系管理员</a></div></div>` : ''}
  <div class="row sp"><h3>帖子</h3><div class="sw"><button data-a="lang" data-v="zh" aria-pressed="${lang === 'zh'}">中文</button><button data-a="lang" data-v="en" aria-pressed="${lang === 'en'}">原文</button></div></div>
  <div class="capt"><b>${esc(lang === 'zh' ? d.title_zh : d.title)}</b>\n\n${d.body.map(l => esc(lang === 'zh' ? l.zh : l.text)).join('\n\n')}</div>
  <div class="row"><a class="btn ${d.mod ? 'alt' : 'go'}" href="https://www.reddit.com/r/${encodeURIComponent(d.community)}/submit?title=${encodeURIComponent(d.title)}" target="_blank" rel="noopener" data-a="rgo" data-v="${d.id}">复制正文，打开 Reddit</a><button class="alt" data-a="rtitle" data-v="${d.id}">复制标题</button><button class="alt" data-a="sheet" data-v="redit:${d.id}">${ic('edit')}修改</button></div>
  <p class="m">到 Reddit 后粘贴正文。标题没自动填上，就用“复制标题”。复制的是原文，不是中文。</p>
  <div class="row"><button class="alt" data-a="sheet" data-v="rpost:${d.id}">我发好了</button>${del}</div></section>`;
}
function pcard(p) {
  if (p.status === 'reading') return wait('正在读商品', '通常不到一分钟');
  if (p.status === 'failed') return `<section class="card st"><h2>没读成功</h2><p class="err">${esc(p.error)}</p><div class="row"><button class="go" data-a="sheet" data-v="add">重新添加</button><button class="alt" data-a="dropP" data-v="${p.id}">删除</button></div></section>`;
  const pend = p.facts.filter(f => f.status === 'pending' && !f.question), q = p.facts.filter(f => f.status === 'pending' && f.question), ok = p.facts.filter(f => f.status === 'ok');
  return `<section class="card st"><div class="row sp"><div class="tight"><h2>${esc(p.name)}</h2><span class="m">${esc(p.price || '没有价格')}${p.link ? '' : '，还没有商品链接'}</span></div><button class="alt" data-a="sheet" data-v="prod:${p.id}">编辑</button></div>
  <div class="ths">${p.media.map(m => `<button class="th" data-a="sheet" data-v="med:${m.id}" aria-label="查看素材"><img src="/m/${m.thumb}" alt="">${m.kind === 'video' ? `<i>视频 ${Math.round(m.duration)}秒</i>` : ''}</button>`).join('')}<label class="up th" aria-label="添加图片或视频">${running('media', p.id) ? '<span class="spin"></span>' : ic('plus')}<input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" multiple data-c="files" data-v="${p.id}"></label></div>
  ${p.media.length ? '' : '<p class="err">至少放一张图，才能写内容。</p>'}
  ${pend.length ? `<div class="st"><h3>这些对吗？</h3><div>${pend.map(f => `<div class="li"><span>${esc(f.zh)}</span><button class="txt" data-a="fact" data-v="${f.id}:0">不对</button></div>`).join('')}</div><div><button class="go" data-a="confirm" data-v="${p.id}">都对，可以用</button></div></div>` : ''}
  ${q.map(f => `<div class="bn">${ic('warn')}<p><b>${esc(f.question)}</b><br><span class="m">${esc(f.why || '')}</span></p><button class="alt" data-a="fact" data-v="${f.id}:1">是</button><button class="alt" data-a="fact" data-v="${f.id}:0">不是</button></div>`).join('')}
  ${ok.length ? `<details><summary>已认可 ${ok.length} 条信息</summary>${ok.map(f => `<div class="li"><span>${esc(f.zh)}</span><button class="txt" data-a="fact" data-v="${f.id}:0">去掉</button></div>`).join('')}</details>` : ''}</section>`;
}
function cm(c) {
  const head = `<div class="row"><span class="av">${esc([...c.author][0])}</span><div class="tight" style="flex:1"><b>${esc(c.author)}</b><span class="m">${nameOf(c.platform)}，在“${esc(c.title)}”下</span></div>${c.kind ? `<span class="tag ${c.kind === '投诉' ? 'w' : ''}">${esc(c.kind)}</span>` : ''}</div>`;
  if (c.status === 'check') return `<article class="card st">${head}<p>${esc(c.zh || c.text)}</p><p class="err">${esc(c.error)}</p><div><button class="alt" data-a="cdone" data-v="${c.id}">我看过了</button></div></article>`;
  return `<article class="card st">${head}<div class="tight"><p class="say">${esc(c.zh || (S.ai?.status === 'ok' ? '正在翻译…' : '接好 AI 后会自动翻译'))}</p><p class="m">${esc(c.text)}</p></div>${c.error ? `<p class="err">${esc(c.error)}</p>` : ''}
  ${c.replies.length ? `<p class="m">${esc(c.source)}</p>${c.replies.map((r, i) => `<div class="rep"><span>${esc(r.zh)}</span><span class="m">${esc(r.text)}</span><div><button class="${i || c.kind === '投诉' ? 'alt' : 'go'}" data-a="reply" data-v="${c.id}:${i}">回复这句</button></div></div>`).join('')}` : ''}
  <div class="row"><button class="txt" data-a="sheet" data-v="own:${c.id}">自己写</button><button class="txt" data-a="cdone" data-v="${c.id}">不用回</button></div></article>`;
}

/* ---------- 弹层 ---------- */
const H = (t, b) => `<div class="sh"><div class="row sp" style="flex-wrap:nowrap"><h2>${t}</h2><button class="ico" data-a="close" aria-label="关闭">${ic('x')}</button></div>${b}</div>`;
const T = {
  add: () => H('添加商品', `<form class="st" data-f="add"><label class="f">商品链接<input name="url" type="url" placeholder="https://"></label><label class="up">${ic('up')}<span id="fn">上传图片或视频（可多选）</span><input type="file" name="files" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" multiple data-c="fn"></label><label class="f">名称、价格、卖点，中文就行<textarea name="text" maxlength="8000" placeholder="折叠露营灯，$24.99，低亮度能用 40 小时，防喷水"></textarea></label><p class="m">有链接时可以不写。有些平台会拦截读取，那就用图片加文字。</p><button class="go lg">开始读取</button></form>`),
  ai: () => { const of = S.aiOffers, x = of.find(o => o.id === tk.p), p = x.id, rel = p === 'relay', o = p === 'openai', page = rel ? x.page : o ? 'https://platform.openai.com/api-keys' : 'https://platform.deepseek.com/api_keys', who = rel ? esc(x.name) : o ? 'OpenAI' : 'DeepSeek';
    return H('接入 AI', `${of.length > 1 ? `<div><div class="sw" role="group" aria-label="选择 AI">${of.map(y => `<button data-a="aipick" data-v="${y.id}" aria-pressed="${y === x}">${esc(y.name)}</button>`).join('')}</div></div>` : ''}
    ${boot.demo ? '<p class="m">演示模式不会真的调用 AI，不用填密钥。</p>' : `<ol class="ol"><li>${page ? `<a href="${esc(page)}" target="_blank" rel="noopener">打开 ${who} 密钥页面</a>，登录并充值` : `向邀请你的人要一个 ${who} 密钥`}</li>${page ? '<li>新建一个密钥，复制</li>' : ''}<li>粘贴到下面</li></ol>${o ? '<p class="m">ChatGPT 会员不包含这笔费用，要单独充值。OpenAI 不对中国大陆和香港开放，在那里使用，账号可能被停。</p>' : ''}`}
    <form class="st" data-f="ai">${rel && x.models.length > 1 ? `<label class="f">模型<select name="model">${x.models.map(m => `<option value="${esc(m.id)}" ${S.ai?.model === m.name ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>` : ''}${boot.demo ? '' : `<label class="f">密钥<input type="password" name="key" autocomplete="off" spellcheck="false" ${rel && S.ai?.provider === 'relay' ? 'placeholder="只换模型就留空"' : 'placeholder="sk-" required'}></label>`}<p class="m">商品资料、图片和客户留言会发给 ${who} 处理，${rel ? `它由 ${esc(x.company)} 提供，可能转交给模型厂商，费用也由它收取。` : '费用由它直接向你收。'}${boot.demo ? '' : '密钥加密保存，不会再显示。'}</p><button class="go lg">${boot.demo ? '接入（演示）' : '检查并保存'}</button></form>`); },
  set: k => {
    const s = S.setup, a = s.apps[k], l = STEPS[k](s), n = tk.n, last = n === l.length - 1, twin = k === 'youtube' ? 'google' : k === 'google' ? 'youtube' : null, w = LABEL[k];
    if (tk.done) return H(`${APP[k]} 开通好了`, `<p>${AFTER[k]}</p>${tk.checked || boot.demo ? '' : '<p class="m">平台没有明确答复密钥对不对，连接一次就知道了。</p>'}${k === 'google' ? '<button class="go lg" data-a="close">完成</button>' : `<a class="btn go lg" href="/auth/${k}">现在连接我的账号</a><button class="txt" data-a="close">以后再说</button>`}`);
    return H(`开通 ${APP[k]}`, `<div class="tight"><div class="seg wz">${l.map((_, i) => `<i class="${i <= n ? 'y' : ''}"></i>`).join('')}</div><span class="m">第 ${n + 1} 步，共 ${l.length} 步</span></div>
    ${a.ready && !n ? `<div class="bn">${ic('warn')}<p>已经开通了，编号尾号 ${esc(a.hint)}。${a.linked ? `换成另一个应用后，${a.linked} 个店铺要重新连接。` : ''}</p>${a.web ? `<button class="txt err" data-a="setclear" data-v="${k}">停用</button>` : ''}</div>` : ''}
    <h3>${l[n][0]}</h3>${l[n][1]}
    ${last ? `${twin && s.apps[twin].ready ? `<div class="rep"><span>${APP[twin]} 已经开通，如果用的是同一个客户端，不用再填。</span><div><button class="go" data-a="setsame" data-v="${k}">直接沿用</button></div></div>` : ''}<form class="st" data-f="set" data-v="${k}"><label class="f">${w[0]}<input name="id" autocomplete="off" spellcheck="false" maxlength="300" required></label><label class="f">${w[1]}<input type="password" name="secret" autocomplete="off" spellcheck="false" maxlength="300" required></label><p class="m">我们会马上检查对不对。密钥加密保存，不会再显示。</p><div class="row wzb"><button type="button" class="alt lg" data-a="setstep" data-v="-1">上一步</button><button class="go lg">检查并开通</button></div></form>`
      : `<div class="row wzb">${n ? '<button class="alt lg" data-a="setstep" data-v="-1">上一步</button>' : ''}<button class="go lg" data-a="setstep" data-v="1">做好了，下一步</button></div>`}`);
  },
  relay: () => { const r = S.setup.relay, ms = r?.models || []; return H('你自己的 AI 接口', `<p class="m">填好后，卖家可以向你买密钥来用。没有自己的接口就不用管这里。</p><form class="st" data-f="relay"><label class="f">接口地址<input name="url" type="url" maxlength="300" placeholder="https://api.example.com/v1" value="${esc(r?.url)}" required></label><label class="f">给卖家看的名字<input name="name" maxlength="30" placeholder="例如：小店 AI" value="${esc(r?.name)}" required></label><label class="f">卖家充值、拿密钥的网页（可以不填）<input name="page" type="url" maxlength="300" placeholder="https://" value="${esc(r?.page)}"></label>
    ${[0, 1, 2].filter(i => i < 2 || ms[i]).map(i => `<div class="two"><label class="f">第 ${i + 1} 个模型${i ? '（可以不填）' : ''}<input name="mid${i}" maxlength="100" placeholder="模型名" value="${esc(ms[i]?.id)}" ${i ? '' : 'required'}></label><label class="f">显示成<input name="mname${i}" maxlength="20" value="${esc(ms[i]?.name ?? ['标准版', '高级版'][i])}"></label></div>`).join('')}
    <p class="m">模型名要和接口后台里的一模一样。第一个最好选能看图片的。</p><label class="row" style="flex-wrap:nowrap"><input class="tg" type="checkbox" name="only" ${r?.only ? 'checked' : ''}>只显示我的接口，隐藏 DeepSeek 和 ChatGPT</label><button class="go lg">检查并保存</button></form>${r?.web ? '<button class="txt err" data-a="setclear" data-v="relay">停用这个接口</button>' : ''}`); },
  info: () => H('公司信息', `<p class="m">会显示在隐私政策和服务条款里。各平台审核时会看。</p><form class="st" data-f="info"><label class="f">公司或产品名<input name="company" maxlength="60" value="${esc(S.setup.company)}" required></label><label class="f">联系邮箱<input name="contact" type="email" maxlength="200" value="${esc(S.setup.contact)}"></label><button class="go lg">保存</button></form>`),
  link: () => H('连接社媒账号', `<p class="m">会跳到官方页面登录，我们看不到你的密码。</p><div>${S.platforms.map(p => `<div class="li"><b>${p.name}</b>${!p.ready ? soon(p.id) : p.status === 'ok' ? '<span class="tag k">已连接</span>' : `<a class="btn go" href="/auth/${p.id}">连接</a>`}</div>`).join('')}</div>`),
  page: () => H('用哪个 Facebook 主页？', `<div>${(S.pickPage || []).map(p => `<div class="li"><b>${esc(p.name)}</b><button class="go" data-a="page" data-v="${esc(p.id)}">选这个</button></div>`).join('')}</div>`),
  edit: id => H(id ? `怎么改 ${nameOf(id)} 这版？` : '想怎么改？', `${id ? '' : '<p class="m">所有平台的版本都会一起改。</p>'}<div class="chips">${['短一点', '别提价格', '活泼一点', '换个开头'].map(x => `<button class="alt" data-a="chip" data-v="${x}">${x}</button>`).join('')}</div><form class="st" data-f="edit"><label class="f">或者用中文告诉 AI<textarea name="t" maxlength="500" placeholder="例如：重点讲适合送礼"></textarea></label><button class="go lg">按这个改</button></form>`),
  time: () => { const p = S.posts.find(x => x.id === cur), d = new Date(p.at - new Date(p.at).getTimezoneOffset() * 6e4).toISOString().slice(0, 16); return H('什么时候发？', `<form class="st" data-f="time"><label class="f">按你这里的时间填<input type="datetime-local" name="at" value="${d}" required></label><p class="m" id="tzp">${marketZh()}时间 ${when(p.at)}</p><button class="go lg">保存</button></form>`); },
  pics: () => { const p = S.posts.find(x => x.id === cur); return H('用哪些素材？', `<p class="m">选 1 到 4 张图片，或者 1 个视频。第一张是封面。</p><div class="ths">${prod(p.product_id).media.map(m => `<button class="th" data-a="mpick" data-v="${m.id}" aria-pressed="${tk.ids.includes(m.id)}"><img src="/m/${m.thumb}" alt="">${m.kind === 'video' ? '<i>视频</i>' : tk.ids.includes(m.id) ? `<i>${tk.ids.indexOf(m.id) + 1}</i>` : ''}</button>`).join('')}</div><button class="go lg" data-a="msave" ${tk.ids.length ? '' : 'disabled'}>用这些</button>`); },
  rnew: () => H('写一篇 Reddit 帖子', `<form class="st" data-f="rnew"><label class="f">商品<select name="product_id">${S.products.filter(rdOk).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label><label class="f">发到哪个社区<input name="community" maxlength="200" placeholder="例如 r/Camping" autocapitalize="off" autocomplete="off" required></label><div><button type="button" class="txt" data-a="rrules">打开这个社区，看规则</button></div><label class="f">社区规则（从社区介绍里复制，整段粘贴）<textarea name="rules" maxlength="8000" required></textarea></label><label class="f">你的真实经历或想问的（可不填，中文就行）<textarea name="note" maxlength="1500" placeholder="例如：第一批灯的挂钩总断，后来换成了钢的"></textarea></label><p class="m">AI 会写明你是卖家，也不会替你编经历。写得越具体，帖子越有用。</p><button class="go lg">对照规则，写一篇</button></form>`),
  redit: id => H('想怎么改？', `<form class="st" data-f="redit" data-v="${id}"><label class="f">用中文告诉 AI<textarea name="t" maxlength="500" placeholder="例如：短一点，多问一个问题" required></textarea></label><button class="go lg">按这个改</button></form>`),
  rpost: id => H('贴上帖子链接', `<form class="st" data-f="rpost" data-v="${id}"><p class="m">在 Reddit 打开你的帖子，点“分享”，复制链接。留言要去 Reddit 里看和回复。</p><label class="f">帖子链接<input name="url" type="url" maxlength="500" placeholder="https://www.reddit.com/r/…" required></label><button class="go lg">保存</button></form>`),
  post: id => { const p = S.posts.find(x => x.id == id); return H(esc(p.title), `<p class="m">${marketZh()}时间 ${when(p.at)}</p>${p.targets.length ? '' : `<div class="cap">${p.lines.map(l => `<p>${esc(l.zh)}</p>`).join('')}</div>`}<div>${p.targets.map(t => `<div class="li" style="flex-wrap:wrap"><b>${plab(t.platform, mediaOf(p)[0]?.kind === 'video')}</b>${t.permalink ? `<a href="${esc(t.permalink)}" target="_blank" rel="noopener">已发布，去看看</a>` : `<span class="m">${late(p, t) ? '推迟到你这里 ' + when(t.next_at, HERE) : { pending: '等待发布', working: '发布中', published: '已发布', failed: '没发出去', check: '需要核对', skipped: '不发' }[t.status]}</span>`}<p class="m" style="flex-basis:100%;white-space:pre-wrap">${esc(zhOf(p, t.platform))}</p></div>`).join('')}</div>${p.targets.every(t => t.status === 'pending') && p.at > Date.now() ? `<button class="alt" data-a="reopen" data-v="${p.id}">撤回修改</button>` : ''}`); },
  prod: id => { const p = prod(+id); return H('编辑商品', `<form class="st" data-f="prod" data-v="${p.id}"><label class="f">名称<input name="name" value="${esc(p.name)}" maxlength="60" required></label><label class="f">价格（带货币符号）<input name="price" value="${esc(p.price)}" maxlength="30"></label><label class="f">商品链接<input name="link" type="url" value="${esc(p.link)}" placeholder="https://"></label><label class="f">补充一个卖点（可不填）<input name="fact" maxlength="200" placeholder="例如：自重 1.1 公斤"></label><button class="go lg">保存</button></form><button class="txt err" data-a="dropP" data-v="${p.id}">删除这个商品</button>`); },
  med: id => { const m = S.products.flatMap(p => p.media).find(x => x.id == id); return H('素材', `${m.kind === 'video' ? `<video controls playsinline src="/m/${m.file}"></video>` : `<img src="/m/${m.file}" alt="" style="max-width:100%;border-radius:14px">`}<button class="alt" data-a="dropM" data-v="${m.id}">删除</button>`); },
  own: id => { const c = S.inbox.find(x => x.id == id); return H(`回复 ${esc(c.author)}`, `<p>${esc(c.zh || c.text)}</p>${tk.text ? `<div class="rep"><span>${esc(tk.zh)}</span><b>${esc(tk.text)}</b></div><div class="row"><button class="go" data-a="ownsend" data-v="${c.id}">发送</button><button class="alt" data-a="ownback">再改改</button></div>` : `<form class="st" data-f="own" data-v="${c.id}"><label class="f">用中文写，会翻成客户的语言<textarea name="zh" maxlength="500" required>${esc(tk.zh || '')}</textarea></label><button class="go lg">翻译看看</button></form>`}`); },
  off: id => H(`断开 ${nameOf(id)}？`, `<p>断开后，已经排好的内容不会再发到 ${nameOf(id)}。已发布的不受影响。</p><button class="go lg" data-a="off" data-v="${id}">断开</button>`),
  pw: () => H(S.hasPass ? '改密码' : '设置密码', '<form class="st" data-f="pw">' + (S.hasPass ? '<label class="f">现在的密码<input type="password" name="old" autocomplete="current-password" required></label>' : '') + '<label class="f">新密码，至少 8 位<input type="password" name="password" minlength="8" autocomplete="new-password" required></label><button class="go lg">保存</button></form>'),
  gone: () => H('删除全部数据？', '<p>商品、素材、内容、留言和账号连接都会立即删除，无法恢复。已经发到社媒上的内容不会被删。</p><form class="st" data-f="gone">' + (S.hasPass ? '<label class="f">输入密码确认<input type="password" name="password" autocomplete="current-password" required></label>' : '<label class="f">输入店铺名确认<input name="password" autocomplete="off" required></label>') + '<button class="alt err">确认删除</button></form>'),
};
const open = v => { const [k, a] = v.split(':'); if (k === 'pics') tk = { ids: [...S.posts.find(x => x.id === cur).media] }; if (k === 'own') tk = {}; if (k === 'set') tk = { n: Math.min(+localStorage['set:' + a] || 0, STEPS[a](S.setup).length - 1) }; if (k === 'ai') tk = { p: (S.aiOffers.find(o => o.id === S.ai?.provider) || S.aiOffers[0]).id }; sheet = [k, a]; drawSheet(); };
function drawSheet() { const d = $('#sheet'); if (!sheet) { if (d.open) d.close(); return; } let h; try { h = T[sheet[0]](sheet[1]); } catch { sheet = null; return drawSheet(); } d.innerHTML = h; if (!d.open) d.showModal(); }

function draw() {
  drawSheet(); const root = $('#root');
  if (!boot.signedIn || !S) {
    document.body.classList.remove('full'); const up = mode === 'signup';
    const g = boot.googleEmail, shopIn = `<label class="f">店铺名<input name="shop" maxlength="60" required></label><label class="f">主要市场<select name="market">${[['US', '美国'], ['GB', '英国'], ['CA', '加拿大'], ['AU', '澳大利亚'], ['DE', '德国'], ['FR', '法国'], ['ES', '西班牙'], ['IT', '意大利'], ['JP', '日本']].map(m => `<option value="${m[0]}">${m[1]}</option>`).join('')}</select></label>`, inv = boot.invite ? '<label class="f">邀请码<input name="invite" required></label>' : '', legal = '<a href="/terms" target="_blank">服务条款</a>和<a href="/privacy" target="_blank">隐私政策</a>';
    root.innerHTML = `${boot.demo ? '<div class="demo-bar">演示模式：内容是示例句式，不会真的发布</div>' : ''}<div class="auth">${g ? `<form class="card" data-f="gauth">${LOGO}<div class="tight"><h2>还差一步</h2><p class="m">已用 ${esc(g)} 登录，填一下店铺就能开始。</p></div>${shopIn}${inv}<button class="go lg">开始使用</button><button type="button" class="txt" data-a="gcancel">换个方式登录</button><p class="m">创建即表示同意${legal}</p></form>`
      : `<form class="card" data-f="auth">${LOGO}<h2>${up ? '创建店铺' : '登录'}</h2>${boot.google ? `<a class="btn gg" href="/login/google">${GG}用 Google ${up ? '注册' : '登录'}</a><div class="or">或者用邮箱</div>` : ''}${up ? shopIn : ''}<label class="f">邮箱<input type="email" name="email" autocomplete="email" required></label><label class="f">密码${up ? '，至少 8 位' : ''}<input type="password" name="password" ${up ? 'minlength="8"' : ''} autocomplete="${up ? 'new' : 'current'}-password" required></label>${up ? inv : ''}<button class="go lg">${up ? '开始使用' : '登录'}</button><button type="button" class="txt" data-a="mode">${up ? '已经有账号，去登录' : '第一次来，创建店铺'}</button><p class="m">${up ? '创建即表示同意' : ''}${legal}</p></form>`}</div>`;
    return;
  }
  const full = view === 'review'; document.body.classList.toggle('full', full); const n = drafts().length, c = waiting().length, b = (k, i, l, m = '', x = '') => `<button class="${x}" data-a="nav" data-v="${k}" ${view === k || (view === 'reddit' && k === 'content') ? 'aria-current="page"' : ''}>${ic(i)}${l}${m}</button>`;
  const y = scrollY, op = [...document.querySelectorAll('details[open] > summary')].map(d => d.textContent);
  root.innerHTML = `${boot.demo && !full ? '<div class="demo-bar">演示模式：内容是示例句式，不会真的发布</div>' : ''}<div id="app"><nav id="nav" aria-label="主导航">${LOGO}${b('today', 'home', '首页', c ? `<em>${c}</em>` : '')}${b('content', 'cal', '内容', n ? `<em class="q">${n}</em>` : '')}${b('products', 'box', '商品')}${b('results', 'chart', '结果')}<span class="grow"></span>${b('prefs', 'gear', '设置', '', 'o')}</nav><main><div id="top">${LOGO}<button class="ico" data-a="nav" data-v="prefs" aria-label="设置">${ic('gear')}</button></div><div id="v">${V[view]()}</div></main></div>`;
  document.querySelectorAll('details').forEach(d => d.open = op.includes(d.firstElementChild.textContent)); scrollTo(0, y);
}
const go = v => { clearTimeout(tt); $('#toast').innerHTML = ''; view = V[v] ? v : 'today'; if (v === 'review') { creator = null; shown = null; } if (v === 'results') R = null; history.replaceState(null, '', '#' + view); draw(); scrollTo(0, 0); };

/* ---------- 动作 ---------- */
const close = () => { sheet = null; drawSheet(); };
const A = {
  nav: go, sheet: open, close, mode() { mode = mode === 'login' ? 'signup' : 'login'; draw(); }, lang(v) { lang = v; draw(); },
  review() { cur = null; go('review'); }, open(v) { const p = S.posts.find(x => x.id == v); if (p.status === 'draft') { go('review'); cur = p.id; draw(); } else open('post:' + v); },
  step(v) { const l = drafts(); cur = l[l.findIndex(p => p.id === cur) + +v]?.id ?? cur; draw(); scrollTo(0, 0); },
  plan: () => act(() => api('plan', {})), swap: () => { toast('正在换一条，大约半分钟'); act(() => api(`posts/${cur}/swap`, {}), '换好了'); },
  chip: v => doEdit(v), adapt: () => { toast('正在按平台写，大约半分钟'); act(() => api(`posts/${cur}/adapt`, {}), '写好了'); },
  async pass() {
    const p = S.posts.find(x => x.id === cur), o = P(p.id), l = drafts(), i = l.indexOf(p);
    const body = { rev: p.rev, platforms: S.platforms.filter(x => x.status === 'ok' && goes(x.id, p, o)).map(x => x.id), disclose: o.d }; if (body.platforms.includes('tiktok')) { const { on, yt, d, ...t } = o; body.tiktok = t; }
    if (body.platforms.includes('youtube')) body.youtube = { title: ytTitle(p, o), text: ytText(p, o), privacy: o.yt.privacy, kids: o.yt.kids };
    const next = (l[i + 1] || l[0])?.id; if (await act(async () => { await api(`posts/${p.id}/approve`, body); cur = next === p.id ? null : next; })) { toast('已通过', ['撤回', 'reopen', p.id]); scrollTo(0, 0); }
  },
  reopen: async v => { close(); $('#toast').innerHTML = ''; if (await act(() => api(`posts/${v}/reopen`, {}))) { cur = +v; view = 'review'; draw(); } },
  target: v => { const [i, d] = v.split(':'); act(() => api(`targets/${i}/${d}`, {}), d === 'retry' ? '已重新安排，几分钟内发出' : ''); },
  fact: async v => { const [i, k] = v.split(':'), r = await act(() => api('facts/' + i, { ok: k === '1' })); if (r?.pulled) toast(`${r.pulled} 条已排好的内容退回，请重新确认`); },
  gbind: async () => { try { location.href = (await api('google/bind', {})).url; } catch (e) { toast(e.message); } }, gunbind: () => act(() => api('google/unbind', {}), '已解除'),
  gcancel: async () => { await api('signup-google/cancel', {}).catch(() => {}); boot.googleEmail = null; draw(); },
  aipick(v) { const k = $('#sheet [name=key]')?.value; tk.p = v; drawSheet(); if (k) $('#sheet [name=key]').value = k; }, aicheck: () => act(() => api('ai/check', {}), 'AI 可以用了'), airemove: () => act(() => api('ai/remove', {}), '已移除'),
  confirm: v => act(() => api(`products/${v}/confirm`, {}), '记住了'), dropP: async v => { if (await act(() => api(`products/${v}/delete`, {}), '已删除')) close(); }, dropM: async v => { if (await act(() => api(`media/${v}/delete`, {}), '已删除')) close(); },
  mpick(v) { const m = prod(S.posts.find(x => x.id === cur).product_id).media, one = m.find(x => x.id == v), vid = i => m.find(x => x.id === i)?.kind === 'video'; v = +v; if (tk.ids.includes(v)) tk.ids = tk.ids.filter(x => x !== v); else if (one.kind === 'video') tk.ids = [v]; else { tk.ids = tk.ids.filter(i => !vid(i)); if (tk.ids.length < 4) tk.ids.push(v); else toast('最多 4 张'); } drawSheet(); },
  msave: async () => { if (await act(() => api(`posts/${cur}/media`, { ids: tk.ids }))) close(); },
  reply: v => { const [i, k] = v.split(':'); act(() => api(`inbox/${i}/reply`, { text: S.inbox.find(c => c.id == i).replies[k].text }), '已回复'); },
  ownback() { tk.text = ''; drawSheet(); }, ownsend: async v => { if (await act(() => api(`inbox/${v}/reply`, { text: tk.text }), '已回复')) close(); }, cdone: v => act(() => api(`inbox/${v}/done`, {})),
  page: async v => { if (await act(() => api('pages/' + encodeURIComponent(v), {}), 'Facebook 已连接')) { close(); } }, off: async v => { if (await act(() => api(`accounts/${v}/disconnect`, {}), '已断开')) close(); },
  unrule: v => act(() => api('shop', { rules: S.shop.rules.filter((_, i) => i != v) })), copy: v => navigator.clipboard.writeText(v).then(() => toast('已复制'), () => toast('没能自动复制，请长按选中')),
  rgo: v => { const d = rd(v); navigator.clipboard.writeText(rtext(d)).then(() => toast('正文已复制，去 Reddit 粘贴'), () => { lang = 'en'; draw(); toast('没能自动复制，请回来长按选中原文'); }); },
  rtitle: v => A.copy(rd(v).title), rmod: v => A.copy(rd(v).mod.text), rdel: v => act(() => api(`reddit/${v}/delete`, {}), '已删除'), redo: v => act(() => api(`reddit/${v}/edit`, {})),
  rrules() { const m = /(?:^|r\/)([A-Za-z0-9_]{2,21})(?:[/?#]|$)/.exec($('#sheet [name=community]').value.trim()); m ? window.open(`https://www.reddit.com/r/${m[1]}/about/rules`, '_blank', 'noopener') : toast('先填上社区名'); },
  // 记住做到第几步：去平台后台转一圈回来，接着做
  setstep(v) { tk.n += +v; localStorage['set:' + sheet[1]] = tk.n; drawSheet(); $('#sheet').scrollTop = 0; },
  setsame: async v => { toast('正在检查…'); try { await saveSet(v, { same: true }); } catch (e) { toast(e.message); } },
  async setclear(v) { if (!confirm(v === 'relay' ? '停用后，用这个接口的卖家要换别的 AI。确定停用？' : `停用后，卖家不能再连接或发布到 ${APP[v]}。确定停用？`)) return; if (await act(() => api(`setup/${v}/clear`, {}), '已停用')) close(); },
  logout: async () => { await api('logout', {}).catch(() => {}); boot.signedIn = false; S = null; raw = ''; mode = 'login'; draw(); },
};
async function doEdit(t) { const platform = sheet?.[1] || undefined, r = await act(() => { toast('正在修改…'); return api(`posts/${cur}/edit`, { instruction: t, platform }); }); if (!r) return; close(); draw(); r.remembered ? toast('改好了，以后都会这样：' + r.remembered, ['不用记', 'unrule', S.shop.rules.indexOf(r.remembered)]) : toast(r.note || (r.changed ? '改好了' : '没有需要改的')); }
async function saveSet(k, b) { const r = await api('setup/' + k, b); localStorage.removeItem('set:' + k); $('#toast').innerHTML = ''; await load(true); if (k === 'google') boot.google = true; sheet = ['set', k]; tk = { n: 0, done: true, checked: r.checked }; drawSheet(); }
const F = {
  set: async (d, f) => { toast('正在向平台检查…'); await saveSet(f.dataset.v, Object.fromEntries(d)); },
  relay: async d => { toast('正在检查接口…'); await api('setup/relay', { url: d.get('url'), name: d.get('name'), page: d.get('page'), only: d.has('only'), models: [0, 1, 2].filter(i => d.get('mid' + i)).map(i => ({ id: d.get('mid' + i), name: d.get('mname' + i) })) }); close(); await load(true); toast('接口可以用了'); },
  info: async d => { await api('setup/info', Object.fromEntries(d)); close(); await load(true); toast('已保存'); },
  async gauth(d) { await api('signup-google', Object.fromEntries(d)); boot.signedIn = true; boot.googleEmail = null; view = 'today'; await load(true); },
  async auth(d) { const f = Object.fromEntries(d); await api(mode, f); boot.signedIn = true; view = 'today'; await load(true); },
  async add(d, f) { const b = new FormData(); b.append('url', d.get('url')); b.append('text', d.get('text')); for (const x of f.files.files) b.append('files', x); toast('正在上传…'); await api('products', b, 1); close(); $('#toast').innerHTML = ''; if (view !== 'today') view = 'products'; await load(true); },
  ai: async d => { toast('正在检查密钥…'); await api('ai', { provider: tk.p, key: d.get('key') || '', model: d.get('model') || undefined }); close(); await load(true); toast('AI 已接入'); },
  rnew: async d => { const f = Object.fromEntries(d); await api('reddit', { ...f, product_id: +f.product_id }); close(); await load(true); },
  redit: async (d, f) => { await api(`reddit/${f.dataset.v}/edit`, { instruction: d.get('t') }); close(); await load(true); },
  rpost: async (d, f) => { await api(`reddit/${f.dataset.v}/posted`, { url: d.get('url') }); close(); await load(true); toast('记下了'); },
  edit: async d => { if (d.get('t').trim()) await doEdit(d.get('t')); },
  time: async d => { await api(`posts/${cur}/time`, { at: +new Date(d.get('at')) }); close(); await load(true); },
  prod: async (d, f) => { const id = f.dataset.v, r = await api('products/' + id, { name: d.get('name'), price: d.get('price'), link: d.get('link') }); if (d.get('fact').trim()) await api(`products/${id}/facts`, { zh: d.get('fact') }); close(); await load(true); toast(r.pulled ? `已保存。${r.pulled} 条用了旧价格的内容退回待确认` : '已保存'); },
  own: async (d, f) => { tk.zh = d.get('zh'); tk.text = (await api(`inbox/${f.dataset.v}/translate`, { zh: tk.zh })).text; drawSheet(); },
  rule: async (d, f) => { if (!d.get('r').trim()) return; await api('shop', { rules: [...S.shop.rules, d.get('r')] }); f.reset(); await load(true); },
  shop: async d => { await api('shop', Object.fromEntries(d)); await load(true); toast('已保存'); },
  pw: async d => { await api('password', Object.fromEntries(d)); close(); await load(true); toast('密码已保存'); },
  gone: async d => { await api('delete-shop', Object.fromEntries(d)); close(); boot.signedIn = false; S = null; raw = ''; draw(); toast('已全部删除'); },
};
const C = {
  tk(v, e) { P(cur)[v] = e.checked; draw(); }, pf(v, e) { P(cur).on[v] = e.checked; draw(); }, priv(v, e) { P(cur).privacy = e.value; draw(); }, ytpriv(v, e) { P(cur).yt.privacy = e.value; }, kids(v, e) { P(cur).yt.kids = e.checked; }, say(v, e) { P(cur).d[v] = e.checked; }, bio: (v, e) => act(() => api('shop', { bioReady: e.checked })),
  ttfile: async (v, e) => { if (!e.files[0]) return; const b = new FormData(); b.append('file', e.files[0]); try { await api('setup/tiktok-file', b, 1); toast('传好了，回 TikTok 后台点验证'); } catch (x) { toast(x.message); } e.value = ''; },
  fn: (v, e) => $('#fn').textContent = e.files.length ? `已选 ${e.files.length} 个文件` : '上传图片或视频（可多选）',
  files: (v, e) => { const b = new FormData(); for (const x of e.files) b.append('files', x); toast('正在上传…'); act(() => api(`products/${v}/media`, b, 1)); },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) A[b.dataset.a](b.dataset.v); });
document.addEventListener('change', e => { const c = e.target.dataset.c; if (c) C[c](e.target.dataset.v, e.target); });
document.addEventListener('input', e => { const k = e.target.dataset.i; if (k) { const p = S.posts.find(x => x.id === cur), y = P(cur).yt; if (y.key !== ytKey(p)) { delete y.title; delete y.text; y.key = ytKey(p); } y[k] = e.target.value; } if (e.target.name === 'at' && e.target.value) $('#tzp').textContent = `${marketZh()}时间 ${when(+new Date(e.target.value))}`; });
document.addEventListener('submit', async e => { e.preventDefault(); const f = e.target, b = f.querySelector('button:not([type=button])'); if (b.disabled) return; b.disabled = true; try { await F[f.dataset.f](new FormData(f), f); } catch (x) { toast(x.message); } b.disabled = false; });
$('#sheet').addEventListener('close', () => sheet = null); $('#sheet').addEventListener('click', e => { if (e.target === e.currentTarget) close(); });

const q = new URLSearchParams(location.search), h = location.hash.slice(1);
boot = await fetch('/api/boot').then(r => r.json()); if (boot.signedIn) await load(true).catch(() => {}); 
if (q.has('ok') || q.has('fail')) { history.replaceState(null, '', S ? '/#prefs' : '/'); }
if (S && h === 'pick') { view = 'prefs'; draw(); open('page'); } else if (S && V[h]) go(h); else draw();
if (q.get('ok') || q.get('fail')) toast(q.get('ok') || q.get('fail'));
let last = 0; setInterval(() => { if (!S || busy || document.hidden) return; const fast = S.jobs.some(j => j.status === 'running') || S.posts.some(p => p.targets.some(t => t.status === 'working')); if (Date.now() - last > (fast || boot.demo ? 2500 : 45000)) { last = Date.now(); load().catch(() => {}); } }, 1000);
