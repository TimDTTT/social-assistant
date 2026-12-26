// 业务规则：读商品、排一周、修改、确认、留言、结果
import fs from 'node:fs';
import cfg from './config.js';
import { ai } from './ai.js';
import { one, all, run, tx, insert } from './db.js';
import { addImage, addVideo, dropFiles, mediaPath } from './media.js';
import { NAMES, platforms } from './platforms.js';
import { readPage, safeFetch, checkUrl } from './safefetch.js';
import { DAY, HOUR, MARKETS, MIN, UserError, j, rid, seal, slots, strayNumbers, unseal } from './util.js';
import { X_MAX, fitX, xLength } from './xtext.js';

export const shopOf = id => one('SELECT * FROM shops WHERE id=?', id);
const own = (table, shopId, id) => { const r = one(`SELECT * FROM ${table} WHERE id=? AND shop_id=?`, id, shopId); if (!r) throw new UserError('找不到这条内容，请刷新页面', 404); return r; };
export { own };

/* ---------- 后台任务 ---------- */
export function startJob(shopId, kind, ref, fn) {
  if (one("SELECT 1 FROM jobs WHERE shop_id=? AND kind=? AND ref IS ? AND status='running'", shopId, kind, ref)) throw new UserError('正在处理中，请稍等');
  const id = insert('jobs', { shop_id: shopId, kind, ref, created: Date.now() });
  const p = (async () => {
    try { await fn(); run("UPDATE jobs SET status='done' WHERE id=?", id); }
    catch (e) { if (!(e instanceof UserError)) console.error('任务失败', kind, e); run("UPDATE jobs SET status='failed', error=? WHERE id=?", e instanceof UserError ? e.message : '处理失败，请再试一次', id); }
  })();
  return { id, done: p };
}

/* ---------- 商品 ---------- */
export function createProduct(shopId, { url, text }) {
  if (url) checkUrl(url);
  if (!url && text.length < 4) throw new UserError('写上商品名称和几个卖点，AI 才知道怎么介绍它');
  if (one('SELECT count(*) n FROM products WHERE shop_id=?', shopId).n >= 50) throw new UserError('最多添加 50 个商品');
  return insert('products', { shop_id: shopId, name: '正在读取', link: url || '', source: text || '', created: Date.now() });
}
export async function readProduct(shopId, id) {
  const p = own('products', shopId, id);
  try {
    let text = p.source;
    if (p.link) {
      const page = await readPage(p.link); text = `${text}\n${page.text}`;
      if (!one('SELECT 1 FROM media WHERE product_id=?', id)) for (const i of page.images) try { await addImage(shopId, id, (await safeFetch(i, 12e6, /^image\/(jpeg|png|webp|avif)/)).body); } catch {}
    }
    const media = all('SELECT * FROM media WHERE product_id=? LIMIT 4', id);
    const r = await ai.readProduct(shopOf(shopId), { text, media });
    if (!one('SELECT 1 FROM products WHERE id=?', id)) return;
    tx(() => {
      run("UPDATE products SET name=?, name_local=?, price=?, status='ready', error=NULL WHERE id=?", r.name_zh.slice(0, 60), r.name_local.slice(0, 120), r.price.slice(0, 30), id);
      run('DELETE FROM facts WHERE product_id=?', id);
      for (const f of r.facts) insert('facts', { shop_id: shopId, product_id: id, zh: f.zh.slice(0, 200), question: f.question, why: f.why });
    });
  } catch (e) { run("UPDATE products SET status='failed', name='没读成功', error=? WHERE id=?", e instanceof UserError ? e.message : '读取失败，请再试一次', id); throw e; }
}
export async function addFiles(shopId, productId, files) {
  own('products', shopId, productId);
  for (const f of files) {
    if (one('SELECT count(*) n FROM media WHERE product_id=?', productId).n >= 30) throw new UserError('每个商品最多 30 个素材');
    if (f.video) await addVideo(shopId, productId, f.path); else await addImage(shopId, productId, await fs.promises.readFile(f.path));
  }
}
export function dropMedia(shopId, id) {
  const m = own('media', shopId, id);
  if (all("SELECT media FROM posts WHERE shop_id=? AND product_id=? AND status<>'gone'", shopId, m.product_id).some(p => j(p.media).includes(m.id))) throw new UserError('有内容正在用这个素材，先换掉那条内容再删');
  run('DELETE FROM media WHERE id=?', id); dropFiles([m]);
}
export function dropProduct(shopId, id) {
  own('products', shopId, id);
  if (one("SELECT 1 FROM posts p JOIN targets t ON t.post_id=p.id WHERE p.product_id=?", id)) throw new UserError('这个商品已有发布记录，删除会丢失数据。可以先不再为它写内容。');
  if (one("SELECT 1 FROM reddit WHERE product_id=? AND status='posted'", id)) throw new UserError('这个商品在 Reddit 发过帖，删除会丢失记录。可以先删掉那条记录。');
  const files = all('SELECT * FROM media WHERE product_id=?', id); run('DELETE FROM products WHERE id=?', id); dropFiles(files);
}
const known = p => all("SELECT zh FROM facts WHERE product_id=? AND status='ok'", p.id).map(f => f.zh);
export const asBrief = p => ({ id: p.id, name: p.name, name_local: p.name_local, price: p.price || null, facts: known(p) });

/* ---------- 一周内容 ---------- */
export const usable = shopId => all("SELECT * FROM products p WHERE shop_id=? AND status='ready' AND EXISTS(SELECT 1 FROM media WHERE product_id=p.id) AND EXISTS(SELECT 1 FROM facts WHERE product_id=p.id AND status='ok')", shopId);
const pastResults = shopId => all("SELECT p.topic, p.title, sum(t.views) views, sum(t.likes+t.comments+t.shares) engagement FROM posts p JOIN targets t ON t.post_id=p.id WHERE p.shop_id=? AND t.status='published' AND t.platform<>'youtube' AND t.published_at>? GROUP BY p.id ORDER BY engagement DESC LIMIT 20", shopId, Date.now() - 60 * DAY);

async function write(shop, products, count) {
  const media = products.flatMap(p => all('SELECT * FROM media WHERE product_id=? ORDER BY id DESC LIMIT 6', p.id)).slice(0, 24);
  const recent = all('SELECT lines FROM posts WHERE shop_id=? ORDER BY id DESC LIMIT 18', shop.id).map(p => j(p.lines)[0]?.text).filter(Boolean);
  const input = { products: products.map(asBrief), media, count, results: pastResults(shop.id), recent };
  const byId = new Map(products.map(p => [p.id, p]));
  const clean = posts => posts.flatMap(p => {
    const prod = byId.get(p.product_id), mine = p.media_ids.map(i => media.find(m => m.id === i && m.product_id === p.product_id)).filter(Boolean);
    if (!prod || !p.lines.length) return [];
    if (!mine.length) mine.push(media.find(m => m.product_id === prod.id));
    if (!mine[0]) return [];
    const use = mine[0].kind === 'video' ? [mine[0]] : mine.filter(m => m.kind === 'image').slice(0, 4);
    const lines = p.lines.slice(0, 6);
    return [{ ...p, lines, media_ids: [...new Set(use.map(m => m.id))], tags: tidyTags(p.tags), stray: strayNumbers(lines.map(l => l.text).join('\n'), sourcesOf(prod)) }];
  }).slice(0, count);
  let posts = clean((await ai.plan(shop, input)).posts);
  const bad = [...new Set(posts.flatMap(p => p.stray))];
  if (bad.length) { const again = clean((await ai.plan(shop, { ...input, fix: bad.join(', ') })).posts); if (again.length && again.flatMap(p => p.stray).length < posts.flatMap(p => p.stray).length) posts = again; }
  if (!posts.length) throw new UserError('AI 这次没写好，请再试一次', 503);
  return posts;
}
const tidyTags = t => t.map(x => x.replace(/[#\s]/g, '')).filter(Boolean).slice(0, 5);
export const sourcesOf = p => [p.name, p.name_local, p.price, ...known(p)];
const warnOf = stray => stray.length ? `“${stray.join('、')}”在商品资料里找不到依据，请核对` : null;
const row = p => ({ product_id: p.product_id, topic: p.topic, title: p.title.slice(0, 40), why: p.why.slice(0, 120), lines: JSON.stringify(p.lines), tags: JSON.stringify(p.tags), media: JSON.stringify(p.media_ids), versions: JSON.stringify(p.versions || {}) });

/* 按平台分别写。只写已连接的平台，省 AI 费用 */
const wants = (shopId, ms) => all('SELECT platform FROM accounts WHERE shop_id=?', shopId).map(a => a.platform).filter(k => k !== 'youtube' || isShort(ms));
const tidy = v => ({ title: v.title.replace(/[<>]/g, '').trim().slice(0, 100), title_zh: v.title_zh.slice(0, 100), lines: v.lines.filter(l => l.text.trim()).slice(0, 6), tags: tidyTags(v.tags) });
const strayIn = (v, prod) => strayNumbers([v.title || '', ...v.lines.map(l => l.text)].join('\n'), sourcesOf(prod));
/** 只检查真正会发出去的文字：有平台版本的看版本，没有的看通用版 */
const warnFor = (p, versions, prod, need) => warnOf([...new Set([...Object.values(versions), ...(need.length && need.every(k => versions[k]) ? [] : [{ lines: p.lines }])].flatMap(v => strayIn(v, prod)))]);
async function adaptAll(shop, items) {
  const out = new Map(items.map(i => [i.key, {}])), todo = items.filter(i => i.platforms.length), groups = [];
  for (let i = 0; i < todo.length; i += 2) groups.push(todo.slice(i, i + 2));
  const res = await Promise.allSettled(groups.map(async g => {
    const input = { products: [...new Map(g.map(i => [i.prod.id, asBrief(i.prod)])).values()], posts: g.map(({ key, prod, platforms, format, topic, lines, tags }) => ({ key, product_id: prod.id, platforms, format, topic, lines: lines.map(l => l.text), tags })) };
    const issues = (v, k, prod) => [...strayIn(v, prod).map(n => `number ${n} has no source`), ...(k === 'x' && xLength(v.lines.map(l => l.text).join('\n')) > X_MAX ? ['x version is too long'] : [])];
    const take = r => { const bad = []; for (const i of g) for (const raw of r.posts.find(p => p.key === i.key)?.versions || []) {
      const k = raw.platform, v = tidy(raw), had = out.get(i.key)[k]; if (!i.platforms.includes(k) || !v.lines.length) continue;
      const now = issues(v, k, i.prod); if (!had || now.length < issues(had, k, i.prod).length) out.get(i.key)[k] = v; bad.push(...now);
    } return bad; };
    const bad = take(await ai.adapt(shop, input)); if (bad.length) take(await ai.adapt(shop, { ...input, fix: [...new Set(bad)].join('; ') }));
  }));
  const err = res.find(r => r.status === 'rejected')?.reason; if (err) console.warn('按平台写没完成', err instanceof UserError ? err.message : err);
  return { out, err };
}
const formatOf = ms => ms[0]?.kind === 'video' ? (isShort(ms) ? 'vertical video' : 'video') : 'photos';
/** 刚写好的内容补上各平台版本。这一步失败不影响内容本身，卖家可以在确认页再点一次 */
async function dress(shop, posts) {
  const items = posts.map((p, key) => { const ms = p.media_ids.map(i => own('media', shop.id, i)); return { key, prod: own('products', shop.id, p.product_id), platforms: wants(shop.id, ms), format: formatOf(ms), topic: p.topic, lines: p.lines, tags: p.tags }; });
  const { out } = await adaptAll(shop, items);
  return posts.map((p, i) => ({ ...p, versions: out.get(i), warn: warnFor(p, out.get(i), items[i].prod, items[i].platforms) }));
}
export async function adaptPost(shopId, id) {
  const p = draft(shopId, id), shop = shopOf(shopId), prod = own('products', shopId, p.product_id), ms = j(p.media).map(i => own('media', shopId, i)), old = j(p.versions), need = wants(shopId, ms), platforms = need.filter(k => !old[k]);
  if (!platforms.length) return;
  const { out, err } = await adaptAll(shop, [{ key: 0, prod, platforms, format: formatOf(ms), topic: p.topic, lines: j(p.lines), tags: j(p.tags) }]), got = out.get(0);
  if (!Object.keys(got).length) throw err || new UserError('AI 这次没写好，请再试一次', 503);
  const versions = { ...old, ...got };
  if (!run("UPDATE posts SET versions=?,warn=?,rev=rev+1 WHERE id=? AND rev=? AND status='draft'", JSON.stringify(versions), warnFor({ lines: j(p.lines) }, versions, prod, need), id, p.rev).changes) throw new UserError('这条内容刚刚变了，请刷新再试');
}

export async function plan(shopId) {
  const shop = shopOf(shopId), products = usable(shopId);
  if (!products.length) throw new UserError('先添加一个商品，确认卖点，并至少放一张图');
  const taken = all("SELECT at FROM posts WHERE shop_id=? AND status IN('draft','approved') AND at>?", shopId, Date.now()).map(p => p.at);
  const need = 6 - taken.length; if (need <= 0) throw new UserError('接下来一周已经排满了');
  const posts = await dress(shop, await write(shop, products.slice(0, 8), need)), at = slots(MARKETS[shop.market].tz, posts.length, taken);
  tx(() => posts.forEach((p, i) => insert('posts', { shop_id: shopId, ...row(p), warn: p.warn, at: at[i], created: Date.now() })));
}
const draft = (shopId, id) => { const p = own('posts', shopId, id); if (p.status !== 'draft') throw new UserError('这条已经确认过了，先撤回再改'); return p; };
export async function swapPost(shopId, id) {
  const p = draft(shopId, id), shop = shopOf(shopId), [n] = await dress(shop, await write(shop, [own('products', shopId, p.product_id)], 1)), r = row(n);
  if (!run("UPDATE posts SET topic=?,title=?,why=?,lines=?,tags=?,media=?,versions=?,warn=?,rev=rev+1 WHERE id=? AND rev=? AND status='draft'", r.topic, r.title, r.why, r.lines, r.tags, r.media, r.versions, n.warn, id, p.rev).changes) throw new UserError('这条内容刚刚变了，请刷新再试');
}
/** platform 为空时改所有平台，否则只改那一个 */
export async function editPost(shopId, id, instruction, platform) {
  const p = draft(shopId, id), prod = own('products', shopId, p.product_id), shop = shopOf(shopId), versions = j(p.versions), main = { title: '', title_zh: '', lines: j(p.lines), tags: j(p.tags) };
  const give = platform ? { [platform]: versions[platform] || main } : { main, ...versions };
  const r = await ai.edit(shop, { post: { title: p.title, versions: Object.entries(give).map(([platform, v]) => ({ platform, ...v })) }, product: asBrief(prod), instruction });
  const got = r.versions.map(v => [v.platform, tidy(v)]).filter(([k, v]) => give[k] && v.lines.length), changed = r.changed && got.length > 0;
  if (changed) {
    const { main: m = main, ...rest } = Object.fromEntries(got), next = { ...versions, ...rest };
    if (next.youtube && !next.youtube.title) next.youtube.title = versions.youtube?.title || '';
    const ms = j(p.media).map(i => own('media', shopId, i));
    if (!run("UPDATE posts SET lines=?,tags=?,versions=?,warn=?,rev=rev+1 WHERE id=? AND rev=? AND status='draft'", JSON.stringify(m.lines), JSON.stringify(m.tags), JSON.stringify(next), warnFor(m, next, prod, wants(shopId, ms)), id, p.rev).changes) throw new UserError('这条内容刚刚变了，请刷新再试');
  }
  let remembered = null;
  if (r.remember) { const rules = j(shop.rules); if (!rules.includes(r.remember) && rules.length < 20) { rules.push(remembered = r.remember.slice(0, 80)); run('UPDATE shops SET rules=? WHERE id=?', JSON.stringify(rules), shopId); } }
  return { changed, note: r.note, remembered };
}
/** 图片可以由卖家自己挑，不经过 AI */
export function setMedia(shopId, id, ids) {
  const p = draft(shopId, id), ms = [...new Set(ids)].map(i => own('media', shopId, i));
  if (!ms.length || ms.some(m => m.product_id !== p.product_id) || (ms.some(m => m.kind === 'video') && ms.length > 1) || ms.length > 4) throw new UserError('可以选 1 到 4 张图片，或者 1 个视频');
  run('UPDATE posts SET media=?,rev=rev+1 WHERE id=?', JSON.stringify(ms.map(m => m.id)), id);
}
export function setTime(shopId, id, at) {
  draft(shopId, id);
  if (!(at > Date.now() + 5 * MIN && at < Date.now() + 60 * DAY)) throw new UserError('请选一个今后 60 天内的时间');
  run('UPDATE posts SET at=? WHERE id=?', at, id);
}

/* ---------- 文案：每个平台的最终版本 ---------- */
const BIO = { DE: 'Link in der Bio.', FR: 'Lien en bio.', ES: 'Enlace en la bio.', IT: 'Link in bio.', JP: 'リンクはプロフィールから。' };
export function caption(shop, post, platform, link) {
  const v = j(post.versions)[platform], lines = (v?.lines || j(post.lines)).map(l => l.text), body = lines.join('\n'), tags = (v?.tags || j(post.tags)).map(t => '#' + t), bio = shop.bio_ready ? BIO[shop.market] || 'Link in bio.' : '';
  if (platform === 'x') return fitX(lines, [{ text: cfg.x.links ? link : '', must: !!(cfg.x.links && link) }, { text: cfg.x.links && link ? '' : bio }, { text: tags.slice(0, 2).join(' ') }]).text;
  if (platform === 'youtube') return [body, bio, tags.join(' ')].filter(Boolean).join('\n\n').replace(/[<>]/g, '').slice(0, 1600);
  const tail = platform === 'facebook' ? [link, tags.slice(0, 2).join(' ')] : [bio, tags.join(' ')];
  return [body, ...tail].filter(Boolean).join('\n\n').slice(0, 2200);
}
/** 280 字放不下时，后面有几句不会出现在 X 上 */
export const xCut = (post, link) => fitX((j(post.versions).x?.lines || j(post.lines)).map(l => l.text), cfg.x.links && link ? [{ text: 'https://x.co', must: true }] : []).cut;
/** 竖屏或方形视频才会成为 Shorts */
export const isShort = ms => ms[0]?.kind === 'video' && ms[0].width <= ms[0].height;
export const trackUrl = code => `${cfg.appUrl}/r/${code}`;
const linkFor = (shopId, productId, postId, source) => {
  const f = one('SELECT code FROM links WHERE product_id=? AND post_id IS ? AND source=?', productId, postId, source);
  if (f) return f.code; const code = rid(6); run('INSERT INTO links VALUES(?,?,?,?,?)', code, shopId, productId, postId, source); return code;
};
export { linkFor };

/* ---------- 确认：只有这里会产生待发布任务 ---------- */
const PRIV = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];
export async function approve(shopId, id, { rev, platforms: want, tiktok: t = {}, youtube: y = {}, disclose: d = {} }) {
  const p = draft(shopId, id), shop = shopOf(shopId), prod = own('products', shopId, p.product_id);
  if (p.rev !== rev) throw new UserError('这条内容刚刚变了，请看过最新版本再确认');
  if (!want.length) throw new UserError('至少选一个平台');
  for (const pf of want) { const a = account(shopId, pf); if (!a || a.status !== 'ok') throw new UserError(`${NAMES[pf]} 还没连接好`); }
  let opt = {};
  if (want.includes('tiktok')) {
    if (!PRIV.includes(t.privacy)) throw new UserError('请选择 TikTok 上谁能看到这条内容');
    if (t.disclose && !t.organic && !t.branded) throw new UserError('请选择是推广自己的品牌，还是替别人推广');
    if (t.disclose && t.branded && t.privacy === 'SELF_ONLY') throw new UserError('替别人推广的内容不能设为仅自己可见');
    const c = await platforms.tiktok.creator(await creds(account(shopId, 'tiktok')));
    if (!c.privacy.includes(t.privacy)) throw new UserError('这个可见范围在你的 TikTok 账号上不可用，请重新选择');
    opt = { privacy: t.privacy, comment: !!t.comment, duet: !!t.duet, stitch: !!t.stitch, organic: !!(t.disclose && t.organic), branded: !!(t.disclose && t.branded) };
  }
  const say = { ai: !!d.ai, paid: !!d.paid }, opts = { tiktok: opt, x: say };
  if (want.includes('youtube')) {
    if (!isShort(j(p.media).map(i => own('media', shopId, i)))) throw new UserError('YouTube Shorts 只能发竖屏或方形视频');
    if (!['public', 'unlisted', 'private'].includes(y.privacy)) throw new UserError('请选择 YouTube 上谁能看到这条内容');
    const title = (y.title || '').replace(/[<>]/g, '').trim(); if (!title || title.length > 100) throw new UserError('YouTube 标题要在 1 到 100 个字符之间');
    if (y.text !== undefined && Buffer.byteLength(y.text) > 5000) throw new UserError('YouTube 说明太长了');
    opts.youtube = { title, privacy: y.privacy, kids: !!y.kids, ...say };
  }
  const linkOf = pf => prod.link && (pf === 'facebook' || (pf === 'x' && cfg.x.links)) ? trackUrl(linkFor(shopId, prod.id, id, pf)) : '';
  if (want.includes('x') && !caption(shop, p, 'x', prod.link ? `${cfg.appUrl}/r/x` : '')) throw new UserError('这条对 X 来说太长了，请先改短一点');
  tx(() => {
    let at = p.at; // 原定时间已过：顺延到下一个空档，不会立刻发出去
    if (at < Date.now() + 2 * MIN) at = slots(MARKETS[shop.market].tz, 1, all("SELECT at FROM posts WHERE shop_id=? AND status<>'gone' AND at>? AND id<>?", shopId, Date.now(), id).map(x => x.at))[0];
    if (!run("UPDATE posts SET status='approved', at=? WHERE id=? AND rev=? AND status='draft'", at, id, rev).changes) throw new UserError('这条内容刚刚变了，请刷新再试');
    run('DELETE FROM targets WHERE post_id=?', id);
    for (const pf of new Set(want)) insert('targets', { shop_id: shopId, post_id: id, platform: pf, caption: pf === 'youtube' && y.text !== undefined ? y.text.replace(/[<>]/g, '') : caption(shop, p, pf, linkOf(pf)), options: JSON.stringify(opts[pf] || {}), next_at: at });
  });
}
export function reopen(shopId, id) {
  own('posts', shopId, id);
  tx(() => {
    if (all('SELECT status, ref FROM targets WHERE post_id=?', id).some(t => t.status !== 'pending' || t.ref !== '{}')) throw new UserError('已经开始发布，不能撤回了');
    run('DELETE FROM targets WHERE post_id=?', id); run("UPDATE posts SET status='draft' WHERE id=?", id);
  });
}
export function dropPost(shopId, id) { draft(shopId, id); run('DELETE FROM posts WHERE id=?', id); }

/* ---------- 账号 ---------- */
export const account = (shopId, pf) => one('SELECT * FROM accounts WHERE shop_id=? AND platform=?', shopId, pf);
export function saveAccount(shopId, platform, a) {
  const v = [a.ext_id, a.name, seal(a.token), a.refresh ? seal(a.refresh) : null, a.expires || null];
  run("INSERT INTO accounts(shop_id,platform,ext_id,name,token,refresh,expires,created) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(shop_id,platform) DO UPDATE SET ext_id=excluded.ext_id,name=excluded.name,token=excluded.token,refresh=excluded.refresh,expires=excluded.expires,status='ok',cursor=NULL,polled_at=NULL", shopId, platform, ...v, Date.now());
}
/** 断开：YouTube 和 X 要求同时删掉从它们那里拿到的数据 */
export async function disconnect(shopId, pf) {
  const a = account(shopId, pf); if (!a) return;
  run('DELETE FROM accounts WHERE id=?', a.id);
  if (!['youtube', 'x'].includes(pf)) return;
  tx(() => { run('DELETE FROM inbox WHERE target_id IN(SELECT id FROM targets WHERE shop_id=? AND platform=?)', shopId, pf); run('UPDATE targets SET views=NULL,likes=NULL,comments=NULL,shares=NULL,metrics_at=NULL WHERE shop_id=? AND platform=?', shopId, pf); });
  try { await platforms[pf].revoke?.({ token: unseal(a.token), refresh: a.refresh ? unseal(a.refresh) : null }); } catch (e) { console.warn('撤销授权未成功', pf, e.kind, e.detail || e.message); }
}
const refreshing = new Map();
/** 取可用令牌；快到期时先换新，同一账号同时只换一次 */
export async function creds(a) {
  const pf = platforms[a.platform];
  const open = x => ({ token: unseal(x.token), refresh: x.refresh ? unseal(x.refresh) : null, ext: x.ext_id, name: x.name });
  if (!pf.refresh || !a.expires || a.expires - Date.now() > pf.refreshAhead) return open(a);
  if (!refreshing.has(a.id)) refreshing.set(a.id, (async () => {
    try { const n = await pf.refresh(open(a)); run("UPDATE accounts SET token=?, refresh=coalesce(?,refresh), expires=? WHERE id=?", seal(n.token), n.refresh ? seal(n.refresh) : null, n.expires, a.id); }
    catch (e) { if (e.kind === 'auth' || (e.kind === 'fatal' && a.expires < Date.now())) { expire(a); e.kind = 'auth'; } if (a.expires < Date.now() + MIN) throw e; }
    finally { refreshing.delete(a.id); }
  })());
  await refreshing.get(a.id);
  return open(one('SELECT * FROM accounts WHERE id=?', a.id));
}
export const expire = a => run("UPDATE accounts SET status='expired' WHERE id=?", a.id);

/* ---------- 留言 ---------- */
export async function translateReply(shopId, id, zh) { const c = own('inbox', shopId, id); return ai.translate(shopOf(shopId), { zh, original: c.text }); }
export async function sendReply(shopId, id, text) {
  const c = own('inbox', shopId, id), t = one('SELECT * FROM targets WHERE id=?', c.target_id), a = account(shopId, t.platform);
  if (!a || a.status !== 'ok' || a.ext_id !== t.account_ext) throw new UserError(`${NAMES[t.platform]} 还没连接好`);
  if (t.platform === 'x' && xLength(text) > X_MAX) throw new UserError('X 的回复最多 280 字符，请短一点');
  if (!run("UPDATE inbox SET status='sending' WHERE id=? AND status='new'", id).changes) throw new UserError('这条已经处理过了');
  try { await platforms[t.platform].reply({ ...(await creds(a)), id: c.remote_id, text }); run("UPDATE inbox SET status='replied', reply=?, error=NULL WHERE id=?", text, id); }
  catch (e) {
    const unsure = !e.kind || e.kind === 'net'; if (e.kind === 'auth') expire(a);
    run('UPDATE inbox SET status=?, reply=?, error=? WHERE id=?', unsure ? 'check' : 'new', unsure ? text : null, unsure ? '没收到平台回应，可能已经发出，请到平台看一眼' : e.message, id);
    throw new UserError(unsure ? '没收到平台回应，可能已经发出，请到平台看一眼再决定' : e.message);
  }
}

/* ---------- 结果：直接由数据算出，不让 AI 猜 ---------- */
export function results(shopId) {
  const now = Date.now(), wk = (a, b) => ({
    clicks: one('SELECT count(*) n FROM clicks c JOIN links l ON l.code=c.code WHERE l.shop_id=? AND c.at>=? AND c.at<?', shopId, a, b).n,
    posts: one("SELECT count(DISTINCT post_id) n FROM targets WHERE shop_id=? AND status='published' AND published_at>=? AND published_at<?", shopId, a, b).n,
    comments: one('SELECT count(*) n FROM inbox WHERE shop_id=? AND at>=? AND at<?', shopId, a, b).n,
  });
  const rows = all(`SELECT p.id, p.topic, p.title, p.media, sum(t.views) views, sum(coalesce(t.likes,0)+coalesce(t.comments,0)+coalesce(t.shares,0)) engagement, max(t.published_at) at, (SELECT count(*) FROM clicks c JOIN links l ON l.code=c.code WHERE l.post_id=p.id) clicks FROM posts p JOIN targets t ON t.post_id=p.id WHERE p.shop_id=? AND t.status='published' AND t.platform<>'youtube' AND t.published_at>? GROUP BY p.id`, shopId, now - 30 * DAY);
  // YouTube 规定它的数据不能和别的平台相加，所以单独列出
  const youtube = all("SELECT p.title, t.views, t.likes, t.comments FROM targets t JOIN posts p ON p.id=t.post_id WHERE t.shop_id=? AND t.platform='youtube' AND t.status='published' AND t.metrics_at IS NOT NULL AND t.published_at>? ORDER BY t.published_at DESC LIMIT 10", shopId, now - 30 * DAY);
  const ripe = rows.filter(r => r.at < now - 2 * DAY), topics = {};
  for (const r of ripe) { const t = topics[r.topic] ??= { topic: r.topic, n: 0, engagement: 0, clicks: 0 }; t.n++; t.engagement += r.engagement; t.clicks += r.clicks; }
  const list = Object.values(topics).map(t => ({ ...t, avg: t.engagement / t.n })).sort((a, b) => b.avg - a.avg), solid = list.filter(t => t.n >= 2);
  const total = ripe.reduce((a, r) => a + r.engagement, 0);
  let verdict = null;
  if (solid.length >= 2 && total >= 30 && solid[0].avg >= 1.3 * solid.at(-1).avg) verdict = { best: solid[0].topic, worst: solid.at(-1).topic, ratio: solid.at(-1).avg ? +(solid[0].avg / solid.at(-1).avg).toFixed(1) : null };
  return { now: wk(now - 7 * DAY, now + 1), before: wk(now - 14 * DAY, now - 7 * DAY), topics: list, verdict, youtube, ripe: ripe.length, top: rows.sort((a, b) => b.engagement - a.engagement).slice(0, 10).map(r => ({ ...r, media: j(r.media) })) };
}
export async function deleteShop(shopId) { const f = all('SELECT * FROM media WHERE shop_id=?', shopId); run('DELETE FROM shops WHERE id=?', shopId); dropFiles(f); }
