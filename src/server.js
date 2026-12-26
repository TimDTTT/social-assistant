import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fstatic from '@fastify/static';
import { z } from 'zod';
import cfg from './config.js';
import { ai } from './ai.js';
import { aiRow, dropKey, mark, modelFor, offers, openKey, publicAi, requireAi, saveKey } from './aikey.js';
import * as core from './core.js';
import * as reddit from './reddit.js';
import { googleReady, googleUrl, googleUser } from './google.js';
import { all, one, run, tx, insert } from './db.js';
import * as setup from './setup.js';
import { legal, shopPage } from './pages.js';
import { platforms, configured, NAMES } from './platforms.js';
import { DAY, MARKETS, MIN, UserError, checkPass, hashPass, j, rid, seal, sha, unseal } from './util.js';
import { startWorker } from './worker.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), tmp = path.join(cfg.dataDir, 'tmp');
fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
const secure = cfg.appUrl.startsWith('https:'), SID = secure ? '__Host-sid' : 'sid';
export const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'warn', serializers: { req: r => ({ method: r.method, url: r.url.split('?')[0] }) } }, trustProxy: ['127.0.0.1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'], bodyLimit: 1e6 });
await app.register(cookie);
await app.register(multipart, { limits: { fileSize: 200e6, files: 10, fields: 5, fieldSize: 20000 } });
await app.register(fstatic, { root: path.join(root, 'public'), cacheControl: false });
await app.register(fstatic, { root: path.join(cfg.dataDir, 'media'), prefix: '/m/', decorateReply: false, maxAge: '30d', immutable: true });

app.addHook('onSend', async (q, r) => {
  r.header('x-content-type-options', 'nosniff').header('referrer-policy', 'strict-origin-when-cross-origin').header('x-frame-options', 'DENY')
    .header('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  if (secure) r.header('strict-transport-security', 'max-age=31536000');
  if (q.url.startsWith('/api/')) r.header('cache-control', 'no-store'); else if (!r.hasHeader('cache-control')) r.header('cache-control', 'no-cache');
});
app.setErrorHandler((e, q, r) => {
  if (e instanceof UserError) return r.code(e.status).send({ error: e.message });
  if (e instanceof z.ZodError) return r.code(400).send({ error: '填写的内容不完整，请检查一下' });
  if (e.code === 'FST_REQ_FILE_TOO_LARGE') return r.code(413).send({ error: '文件太大了，图片不超过 25MB，视频不超过 200MB' });
  if (e.kind) return r.code(502).send({ error: e.message });
  if (e.statusCode && e.statusCode < 500) return r.code(e.statusCode).send({ error: '请求有问题，请刷新页面再试' });
  console.error(e); return r.code(500).send({ error: '系统出了点问题，请稍后再试' });
});

/* ---------- 登录与来源校验 ---------- */
const hits = new Map(); setInterval(() => hits.clear(), 15 * MIN).unref();
const limit = (k, n) => { const c = (hits.get(k) || 0) + 1; hits.set(k, c); if (c > n) throw new UserError('试的次数太多了，请 15 分钟后再来', 429); };
const OPEN = new Set(['/api/boot', '/api/login', '/api/signup', '/api/signup-google', '/api/signup-google/cancel']);
app.decorateRequest('shop', 0); app.decorateRequest('user', null); app.decorateRequest('sid', '');
app.addHook('preHandler', async (q, r) => {
  const p = q.url.split('?')[0]; if (!p.startsWith('/api/') && !p.startsWith('/auth/')) return;
  if (q.method !== 'GET' && q.headers.origin !== new URL(cfg.appUrl).origin) throw new UserError('请从系统页面操作', 403);
  const t = q.cookies[SID], s = t && one('SELECT u.*, s.token FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?', sha(t), Date.now());
  if (s) { q.user = s; q.shop = s.shop_id; q.sid = s.token; }
  else if (!OPEN.has(p)) { if (p.startsWith('/auth/')) return r.redirect('/'); throw new UserError('请先登录', 401); }
});
// 每个浏览器一个临时编号，Google 登录的来回都要对上它，别人发来的登录链接就不能用
const GID = secure ? '__Host-g' : 'g', flow = q => q.cookies[GID] ? one('SELECT * FROM google_flows WHERE id=? AND expires>?', sha(q.cookies[GID]), Date.now()) : undefined;
const endFlow = (q, r) => { if (q.cookies[GID]) run('DELETE FROM google_flows WHERE id=?', sha(q.cookies[GID])); r.clearCookie(GID, { path: '/', secure }); };
function startFlow(q, r, extra) {
  endFlow(q, r); const t = rid(32), f = { state: rid(24), nonce: rid(24), verifier: rid(48) };
  insert('google_flows', { id: sha(t), ...f, ...extra, expires: Date.now() + 15 * MIN }); r.setCookie(GID, t, { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: 900 }); return googleUrl(f);
}
const signIn = (r, userId) => { const t = rid(32); insert('sessions', { token: sha(t), user_id: userId, expires: Date.now() + 30 * DAY }); r.setCookie(SID, t, { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: 30 * 86400 }); };
const Email = z.string().trim().toLowerCase().email().max(200), Id = z.coerce.number().int().positive();
const parse = (s, v) => s.parse(v ?? {});

app.get('/api/boot', async q => ({ demo: cfg.demo, signedIn: !!q.user, invite: !!cfg.inviteCode, google: googleReady(), googleEmail: (!q.user && flow(q)?.email) || null }));
const ShopIn = { shop: z.string().trim().min(1).max(60), market: z.enum(Object.keys(MARKETS)), invite: z.string().max(100).default('') };
const checkInvite = v => { if (cfg.inviteCode && sha(v.trim()) !== sha(cfg.inviteCode)) throw new UserError('邀请码不对，请向给你链接的人确认'); };
function newUser(b, user) {
  const now = Date.now();
  try { return tx(() => insert('users', { shop_id: insert('shops', { name: b.shop, market: b.market, slug: rid(6), rules: JSON.stringify(['不要用夸张的词，比如“全网最好”']), created: now, seen: now }), ...user, admin: one('SELECT 1 FROM users') ? 0 : 1, created: now })); } catch { throw new UserError('这个邮箱已经注册过了，请直接登录'); }
}
app.post('/api/signup', async (q, r) => {
  limit('up' + q.ip, 10);
  const b = parse(z.object({ email: Email, password: z.string().max(200), ...ShopIn }), q.body);
  if (b.password.length < 8) throw new UserError('密码至少 8 位');
  checkInvite(b.invite);
  if (one('SELECT 1 FROM users WHERE email=?', b.email)) throw new UserError('这个邮箱已经注册过了，请直接登录');
  signIn(r, newUser(b, { email: b.email, pass: await hashPass(b.password) })); return { ok: 1 };
});

/* ---------- Google 登录 ---------- */
app.get('/login/google', async (q, r) => { limit('g' + q.ip, 40); return r.redirect(googleReady() ? startFlow(q, r, {}) : '/'); });
app.post('/api/google/bind', async (q, r) => { if (!googleReady()) throw new UserError('Google 登录还没开通'); return { url: startFlow(q, r, { bind_user: q.user.id, bind_session: q.sid }) }; });
app.post('/api/google/unbind', async q => { if (!q.user.pass) throw new UserError('先设置一个密码，再解除 Google，否则就登录不了了'); run('UPDATE users SET google_sub=NULL WHERE id=?', q.user.id); return { ok: 1 }; });
app.get('/login/google/callback', async (q, r) => {
  limit('g' + q.ip, 40); const f = flow(q), home = m => r.redirect(m ? `/?fail=${encodeURIComponent(m)}` : '/');
  if (!f?.state || f.state !== String(q.query.state || '')) return home('登录超时了，请再点一次');
  run('UPDATE google_flows SET state=NULL WHERE id=?', f.id); // 只能用一次
  if (!q.query.code) { endFlow(q, r); return home('你取消了 Google 登录'); }
  let g; try { g = await googleUser(String(q.query.code), f); } catch (e) { endFlow(q, r); if (e instanceof UserError) return home(e.message); throw e; }
  const u = one('SELECT * FROM users WHERE google_sub=?', g.sub);
  if (f.bind_user) {
    endFlow(q, r); if (!one('SELECT 1 FROM sessions WHERE token=? AND user_id=? AND expires>?', f.bind_session, f.bind_user, Date.now())) return home('请先登录，再绑定 Google');
    if (u && u.id !== f.bind_user) return home('这个 Google 账号已经用在另一个店铺了');
    run('UPDATE users SET google_sub=? WHERE id=?', g.sub, f.bind_user); return r.redirect(`/?ok=${encodeURIComponent('Google 已绑定，下次可以直接用它登录')}#prefs`);
  }
  if (u) { endFlow(q, r); signIn(r, u.id); return home(); }
  // 邮箱注册时没有验证过归属，所以同名邮箱不能自动合并，否则别人可以抢注后接管
  if (one('SELECT 1 FROM users WHERE email=?', g.email)) { endFlow(q, r); return home('这个邮箱已有店铺。请先用密码登录，再到“设置”里绑定 Google'); }
  run('UPDATE google_flows SET sub=?,email=? WHERE id=?', g.sub, g.email, f.id); return home();
});
app.post('/api/signup-google', async (q, r) => {
  limit('up' + q.ip, 10); const b = parse(z.object(ShopIn), q.body), f = flow(q); if (!f?.sub) throw new UserError('等太久了，请重新点“用 Google 登录”');
  checkInvite(b.invite); const id = newUser(b, { email: f.email, pass: '', google_sub: f.sub }); endFlow(q, r); signIn(r, id); return { ok: 1 };
});
app.post('/api/signup-google/cancel', async (q, r) => { endFlow(q, r); return { ok: 1 }; });
app.post('/api/login', async (q, r) => {
  const b = parse(z.object({ email: Email, password: z.string().max(200) }), q.body); limit('in' + q.ip, 40); limit('in' + b.email, 10);
  const u = one('SELECT * FROM users WHERE email=?', b.email);
  if (!await checkPass(b.password, u?.pass)) throw new UserError('邮箱或密码不对');
  signIn(r, u.id); return { ok: 1 };
});
app.post('/api/logout', async (q, r) => { run('DELETE FROM sessions WHERE token=?', q.sid); r.clearCookie(SID, { path: '/' }); return { ok: 1 }; });
app.post('/api/password', async q => {
  limit('pw' + q.user.id, 8); const b = parse(z.object({ old: z.string().max(200).default(''), password: z.string().max(200) }), q.body);
  if (q.user.pass && !await checkPass(b.old, q.user.pass)) throw new UserError('现在的密码不对'); if (b.password.length < 8) throw new UserError('密码至少 8 位');
  run('UPDATE users SET pass=? WHERE id=?', await hashPass(b.password), q.user.id); run('DELETE FROM sessions WHERE user_id=? AND token<>?', q.user.id, q.sid); return { ok: 1 };
});
app.post('/api/delete-shop', async (q, r) => { limit('del' + q.user.id, 5); const b = parse(z.object({ password: z.string().max(200) }), q.body);
  if (q.user.pass ? !await checkPass(b.password, q.user.pass) : b.password.trim() !== core.shopOf(q.shop).name) throw new UserError(q.user.pass ? '密码不对' : '店铺名不对');  await core.deleteShop(q.shop); r.clearCookie(SID, { path: '/' }); return { ok: 1 }; });

/* ---------- 页面需要的全部状态 ---------- */
app.get('/api/state', async q => {
  const id = q.shop, now = Date.now(), s = core.shopOf(id);
  if (now - s.seen > 36e5) run('UPDATE shops SET seen=? WHERE id=?', now, id);
  const group = (rows, k) => rows.reduce((m, r) => ((m[r[k]] ??= []).push(r), m), {});
  const facts = group(all('SELECT id,product_id,zh,question,why,status FROM facts WHERE shop_id=? ORDER BY id', id), 'product_id'), media = group(all('SELECT id,product_id,kind,file,thumb,duration,width,height FROM media WHERE shop_id=? ORDER BY id', id), 'product_id');
  const posts = all("SELECT * FROM posts WHERE shop_id=? AND (at>? OR status='draft') ORDER BY at", id, now - 30 * DAY), targets = group(all('SELECT id,post_id,platform,caption,status,error,next_at,permalink,published_at,options FROM targets WHERE shop_id=?', id), 'post_id');
  const pend = one('SELECT data FROM pending_pages WHERE shop_id=? AND expires>?', id, now);
  return {
    ai: publicAi(id), aiOffers: offers(), setup: q.user.admin ? setup.summary() : null, email: q.user.email, hasPass: !!q.user.pass, google: googleReady() ? !!q.user.google_sub : null, shop: { name: s.name, market: s.market, tz: MARKETS[s.market].tz, rules: j(s.rules), bio: `${cfg.appUrl}/s/${s.slug}`, bioReady: !!s.bio_ready }, markets: Object.entries(MARKETS).map(([k, m]) => [k, m.zh]),
    platforms: Object.keys(NAMES).map(p => { const a = core.account(id, p); return { id: p, name: NAMES[p], ready: configured(p), account: a ? a.name : null, status: a?.status || null }; }),
    pickPage: pend ? JSON.parse(unseal(pend.data)).map(p => ({ id: p.ext_id, name: p.name })) : null,
    products: all('SELECT id,name,price,link,status,error FROM products WHERE shop_id=? ORDER BY id DESC', id).map(p => ({ ...p, facts: facts[p.id] || [], media: media[p.id] || [] })),
    posts: posts.map(p => { const link = one('SELECT link FROM products WHERE id=?', p.product_id).link; return { ...p, lines: j(p.lines), versions: j(p.versions), tags: j(p.tags), media: j(p.media), targets: targets[p.id] || [], xCut: p.status === 'draft' ? core.xCut(p, link) : 0, captions: p.status === 'draft' ? Object.fromEntries(Object.keys(NAMES).map(k => [k, core.caption(s, p, k, !link ? '' : k === 'x' ? `${cfg.appUrl}/r/…` : '（自动加上可统计点击的商品链接）')])) : null }; }),
    inbox: all("SELECT i.id,i.author,i.text,i.zh,i.kind,i.source,i.replies,i.status,i.reply,i.error,i.at,t.platform,t.permalink,p.title FROM inbox i JOIN targets t ON t.id=i.target_id JOIN posts p ON p.id=t.post_id WHERE i.shop_id=? AND (i.status IN('new','check') OR i.at>?) ORDER BY i.at DESC LIMIT 100", id, now - 7 * DAY).map(c => ({ ...c, replies: c.replies ? j(c.replies) : [] })),
    reddit: reddit.list(id),
    jobs: all("SELECT id,kind,ref,status,error FROM jobs WHERE shop_id=? AND (status='running' OR created>?) ORDER BY id", id, now - 10 * MIN),
  };
});
app.get('/api/results', async q => core.results(q.shop));

/* ---------- 店铺与商品 ---------- */
app.post('/api/shop', async q => {
  const b = parse(z.object({ name: z.string().trim().min(1).max(60), market: z.enum(Object.keys(MARKETS)), rules: z.array(z.string().trim().min(1).max(80)).max(20), bioReady: z.boolean() }).partial(), q.body), s = core.shopOf(q.shop);
  run('UPDATE shops SET name=?,market=?,rules=?,bio_ready=? WHERE id=?', b.name ?? s.name, b.market ?? s.market, JSON.stringify(b.rules ?? j(s.rules)), +(b.bioReady ?? s.bio_ready), q.shop); return { ok: 1 };
});
async function receive(q) {
  const files = [], fields = {}; const dir = fs.mkdtempSync(path.join(tmp, 'u'));
  try {
    for await (const p of q.parts()) {
      if (p.type !== 'file') { fields[p.fieldname] = String(p.value).trim(); continue; }
      if (!p.filename) { p.file.resume(); continue; }
      const f = path.join(dir, String(files.length)); await pipeline(p.file, fs.createWriteStream(f));
      if (p.file.truncated) throw new UserError('文件太大了，图片不超过 25MB，视频不超过 200MB', 413);
      const video = /^video\//.test(p.mimetype) || /\.(mp4|mov|m4v)$/i.test(p.filename);
      if (!video && fs.statSync(f).size > 25e6) throw new UserError('图片不能超过 25MB', 413);
      files.push({ path: f, video });
    }
    return { files, fields, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}
app.post('/api/products', async q => {
  requireAi(q.shop); limit('files' + q.shop, 60); const { files, fields, done } = await receive(q);
  let id; try { id = core.createProduct(q.shop, { url: (fields.url || '').slice(0, 2000), text: (fields.text || '').slice(0, 8000) }); } catch (e) { done(); throw e; }
  core.startJob(q.shop, 'read', id, async () => { try { await core.addFiles(q.shop, id, files); await core.readProduct(q.shop, id); } catch (e) { run("UPDATE products SET status='failed',name='没读成功',error=? WHERE id=? AND status='reading'", e instanceof UserError ? e.message : '读取失败，请再试一次', id); throw e; } finally { done(); } });
  return { id };
});
app.post('/api/products/:id/media', async q => {
  limit('files' + q.shop, 60); const id = parse(Id, q.params.id); core.own('products', q.shop, id); const { files, done } = await receive(q);
  try { core.startJob(q.shop, 'media', id, async () => { try { await core.addFiles(q.shop, id, files); } finally { done(); } }); } catch (e) { done(); throw e; }
  return { ok: 1 };
});
app.post('/api/products/:id', async q => {
  const id = parse(Id, q.params.id), p = core.own('products', q.shop, id), b = parse(z.object({ name: z.string().trim().min(1).max(60), price: z.string().trim().max(30), link: z.union([z.literal(''), z.string().trim().url().max(2000).regex(/^https?:\/\//)]) }).partial(), q.body);
  run('UPDATE products SET name=?,price=?,link=? WHERE id=?', b.name ?? p.name, b.price ?? p.price, b.link ?? p.link, id);
  let pulled = 0;
  if (b.price !== undefined && b.price !== p.price && p.price) for (const d of all("SELECT id,title,body FROM reddit WHERE product_id=? AND status='ready'", id)) if ((d.title + d.body).includes(p.price)) run('UPDATE reddit SET warn=? WHERE id=?', `价格已从 ${p.price} 改为 ${b.price || '空'}，这篇还是旧价格`, d.id);
  if (b.price !== undefined && b.price !== p.price && p.price) for (const x of all("SELECT * FROM posts WHERE product_id=? AND status IN('draft','approved')", id)) if ((x.lines + x.versions).includes(p.price)) {
    try { if (x.status === 'approved') { core.reopen(q.shop, x.id); pulled++; } run('UPDATE posts SET warn=?,rev=rev+1 WHERE id=?', `价格已从 ${p.price} 改为 ${b.price || '空'}，这条还是旧价格`, x.id); } catch {}
  }
  return { pulled };
});
app.post('/api/products/:id/delete', async q => { core.dropProduct(q.shop, parse(Id, q.params.id)); return { ok: 1 }; });
app.post('/api/products/:id/confirm', async q => { const id = parse(Id, q.params.id); core.own('products', q.shop, id); run("UPDATE facts SET status='ok' WHERE product_id=? AND status='pending' AND question IS NULL", id); return { ok: 1 }; });
app.post('/api/products/:id/facts', async q => { const id = parse(Id, q.params.id); core.own('products', q.shop, id); insert('facts', { shop_id: q.shop, product_id: id, zh: parse(z.object({ zh: z.string().trim().min(2).max(200) }), q.body).zh, status: 'ok' }); return { ok: 1 }; });
app.post('/api/facts/:id', async q => {
  const f = core.own('facts', q.shop, parse(Id, q.params.id)), { ok } = parse(z.object({ ok: z.boolean() }), q.body); run('UPDATE facts SET status=? WHERE id=?', ok ? 'ok' : 'no', f.id);
  if (!ok && f.status === 'ok') run("UPDATE reddit SET warn=? WHERE product_id=? AND status='ready' AND fit<>'no'", `你去掉了“${f.zh}”，请确认这篇没有提到它`, f.product_id);
  // 否定了一个用过的卖点：已排好的相关内容退回重新确认
  let pulled = 0; if (!ok && f.status === 'ok') for (const x of all("SELECT id FROM posts WHERE product_id=? AND status='approved'", f.product_id)) try { core.reopen(q.shop, x.id); run('UPDATE posts SET warn=?,rev=rev+1 WHERE id=?', `你去掉了“${f.zh}”，请确认这条没有提到它`, x.id); pulled++; } catch {}
  return { pulled };
});
app.post('/api/media/:id/delete', async q => { core.dropMedia(q.shop, parse(Id, q.params.id)); return { ok: 1 }; });

/* ---------- 内容 ---------- */
app.post('/api/plan', async q => { requireAi(q.shop); core.startJob(q.shop, 'plan', null, () => core.plan(q.shop)); return { ok: 1 }; });
app.post('/api/posts/:id/:do', async q => {
  const id = parse(Id, q.params.id), s = q.shop;
  switch (q.params.do) {
    case 'edit': { const b = parse(z.object({ instruction: z.string().trim().min(1).max(500), platform: z.enum(Object.keys(NAMES)).optional() }), q.body); return core.editPost(s, id, b.instruction, b.platform); }
    case 'adapt': await core.adaptPost(s, id); return { ok: 1 };
    case 'swap': await core.swapPost(s, id); return { ok: 1 };
    case 'media': core.setMedia(s, id, parse(z.object({ ids: z.array(Id).max(4) }), q.body).ids); return { ok: 1 };
    case 'time': core.setTime(s, id, parse(z.object({ at: z.number() }), q.body).at); return { ok: 1 };
    case 'approve': await core.approve(s, id, parse(z.object({ rev: z.number(), platforms: z.array(z.enum(Object.keys(NAMES))).max(5), tiktok: z.object({ privacy: z.string(), comment: z.boolean(), duet: z.boolean(), stitch: z.boolean(), disclose: z.boolean(), organic: z.boolean(), branded: z.boolean() }).partial().optional(), youtube: z.object({ title: z.string().max(400), text: z.string().max(5000), privacy: z.string(), kids: z.boolean() }).partial().optional(), disclose: z.object({ ai: z.boolean(), paid: z.boolean() }).partial().optional() }), q.body)); return { ok: 1 };
    case 'reopen': core.reopen(s, id); return { ok: 1 };
    case 'delete': core.dropPost(s, id); return { ok: 1 };
  }
  throw new UserError('找不到这个操作', 404);
});
app.post('/api/targets/:id/:do', async q => {
  const t = core.own('targets', q.shop, parse(Id, q.params.id)), now = Date.now();
  if (q.params.do === 'retry' && ['failed', 'check'].includes(t.status)) { run("UPDATE targets SET status='pending',ref='{}',committing=0,tries=1,error=NULL,next_at=? WHERE id=?", now, t.id); return { ok: 1 }; }
  if (q.params.do === 'sent' && t.status === 'check') { run("UPDATE targets SET status='published',error=NULL,published_at=? WHERE id=?", now, t.id); return { ok: 1 }; }
  if (q.params.do === 'skip' && ['failed', 'check'].includes(t.status)) { run("UPDATE targets SET status='skipped' WHERE id=?", t.id); return { ok: 1 }; }
  if (q.params.do === 'skip' && t.status === 'pending' && t.error && t.ref === '{}') { run("UPDATE targets SET status='skipped' WHERE id=?", t.id); return { ok: 1 }; }
  throw new UserError('这条状态已经变了，请刷新页面');
});

/* ---------- Reddit 发帖助手 ---------- */
const writeReddit = (s, id, text) => core.startJob(s, 'reddit', id, async () => { try { await reddit.write(s, id, text); } catch (e) { reddit.failed(id, e instanceof UserError ? e.message : '没写成，请再试一次'); throw e; } });
app.post('/api/reddit', async q => {
  requireAi(q.shop); const id = reddit.create(q.shop, parse(z.object({ product_id: Id, community: z.string().trim().max(200), rules: z.string().trim().max(8000), note: z.string().trim().max(1500).default('') }), q.body));
  writeReddit(q.shop, id); return { id };
});
app.post('/api/reddit/:id/:do', async q => {
  const id = parse(Id, q.params.id), s = q.shop;
  switch (q.params.do) {
    case 'edit': { const { instruction } = parse(z.object({ instruction: z.string().trim().max(500).default('') }), q.body); core.own('reddit', s, id); requireAi(s); reddit.claim(s, id); writeReddit(s, id, instruction); return { ok: 1 }; }
    case 'posted': reddit.posted(s, id, parse(z.object({ url: z.string().trim().max(500) }), q.body).url); return { ok: 1 };
    case 'delete': reddit.drop(s, id); return { ok: 1 };
  }
  throw new UserError('找不到这个操作', 404);
});

/* ---------- 留言 ---------- */
app.post('/api/inbox/:id/translate', async q => core.translateReply(q.shop, parse(Id, q.params.id), parse(z.object({ zh: z.string().trim().min(1).max(500) }), q.body).zh));
app.post('/api/inbox/:id/reply', async q => { await core.sendReply(q.shop, parse(Id, q.params.id), parse(z.object({ text: z.string().trim().min(1).max(1000) }), q.body).text); return { ok: 1 }; });
app.post('/api/inbox/:id/done', async q => { const c = core.own('inbox', q.shop, parse(Id, q.params.id)); run("UPDATE inbox SET status=CASE WHEN status='check' THEN 'replied' ELSE 'ignored' END WHERE id=? AND status IN('new','check')", c.id); return { ok: 1 }; });

/* ---------- 卖家自己的 AI ---------- */
app.post('/api/ai', async q => {
  limit('ai' + q.shop, 20); const b = parse(z.object({ provider: z.enum(offers().map(o => o.id)), key: z.string().trim().max(300).default(''), model: z.string().max(200).optional() }), q.body), model = b.provider === 'relay' ? modelFor('relay', b.model) : null, had = aiRow(q.shop);
  if (!b.key && model && had?.provider === 'relay') b.key = openKey(had).key; // 只换模型，沿用原来的密钥
  if (!cfg.demo && !/^[\x21-\x7e]{20,}$/.test(b.key)) throw new UserError('密钥看起来不完整，请重新复制');
  await ai.verify(b.provider, b.key, model); saveKey(q.shop, b.provider, b.key, model); return { ok: 1 };
});
app.post('/api/ai/check', async q => {
  limit('ai' + q.shop, 20); requireAi(q.shop); const k = openKey(aiRow(q.shop));
  try { await ai.verify(k.provider, k.key, k.model); mark(q.shop, k.sealed, 'ok'); } catch (e) { if (e.mark) mark(q.shop, k.sealed, e.mark, e.message); throw e; } return { ok: 1 };
});
app.post('/api/ai/remove', async q => { dropKey(q.shop); return { ok: 1 }; });

/* ---------- 管理员：在网页上开通平台 ---------- */
const boss = q => { if (!q.user.admin) throw new UserError('只有管理员能改这里', 403); limit('set' + q.user.id, 60); };
const Txt = n => z.string().trim().max(n).default('');
app.post('/api/setup/info', async q => { boss(q); return setup.saveInfo(parse(z.object({ company: z.string().trim().min(1).max(60), contact: z.union([z.literal(''), Email]) }), q.body)); });
app.post('/api/setup/relay', async q => {
  boss(q); const b = parse(z.object({ url: Txt(300), name: Txt(30), page: Txt(300), models: z.array(z.object({ name: Txt(20), id: Txt(100) })).max(5), only: z.boolean().default(false) }), q.body), ms = b.models.filter(m => m.id);
  if (!b.url || !b.name || !ms.length) throw new UserError('地址、名字和至少一个模型都要填'); if (ms.some(m => /[,=]/.test(m.name + m.id))) throw new UserError('模型里不能有逗号和等号');
  if (b.page && !/^https:\/\//.test(b.page)) throw new UserError('充值网页要以 https:// 开头');
  return setup.saveRelay({ AI_RELAY_URL: b.url, AI_RELAY_NAME: b.name, AI_RELAY_KEY_PAGE: b.page, AI_RELAY_MODELS: ms.map(m => `${m.name || m.id}=${m.id}`).join(','), AI_RELAY_ONLY: b.only ? '1' : '' });
});
// TikTok 要求在网站上放一个验证文件，两种位置都放好，管理员不用区分
app.post('/api/setup/tiktok-file', async q => {
  boss(q); const f = await q.file(), buf = f && await f.toBuffer();
  if (!f || !/^tiktok[A-Za-z0-9_-]{1,100}\.txt$/.test(f.filename) || buf.length > 2000 || !/^[\x20-\x7e\r\n]+$/.test(buf.toString('latin1'))) throw new UserError('请选择从 TikTok 下载的那个 txt 文件，不要改名');
  for (const d of ['verify', 'media']) fs.writeFileSync(path.join(cfg.dataDir, d, f.filename), buf); return { ok: 1 };
});
app.post('/api/setup/:k', async q => { boss(q); const k = parse(z.enum(setup.APPS), q.params.k); return setup.saveApp(k, parse(z.object({ id: Txt(300), secret: Txt(300), same: z.boolean().default(false) }), q.body)); });
app.post('/api/setup/:k/clear', async q => { boss(q); setup.clear(parse(z.enum([...setup.APPS, 'relay']), q.params.k)); return { ok: 1 }; });

/* ---------- 连接账号 ---------- */
app.get('/api/tiktok/creator', async q => { const a = core.account(q.shop, 'tiktok'); if (!a || a.status !== 'ok') throw new UserError('TikTok 还没连接好'); try { return await platforms.tiktok.creator(await core.creds(a)); } catch (e) { if (e.kind === 'auth') core.expire(a); throw e; } });
const back = (r, k, v) => r.redirect(`/?${k}=${encodeURIComponent(v)}#prefs`);
app.get('/auth/:p', async (q, r) => {
  const p = q.params.p; if (!NAMES[p]) throw new UserError('没有这个平台', 404);
  if (!configured(p)) return back(r, 'fail', `${NAMES[p]} 还没开放，请稍后再来`);
  const state = rid(24); insert('oauth_states', { state, shop_id: q.shop, session: q.sid, platform: p, expires: Date.now() + 10 * MIN });
  return r.redirect(platforms[p].authUrl(state));
});
app.get('/auth/:p/callback', async (q, r) => {
  const p = q.params.p, s = one('SELECT * FROM oauth_states WHERE state=?', String(q.query.state || '')); if (s) run('DELETE FROM oauth_states WHERE state=?', s.state);
  if (!s || s.platform !== p || s.session !== q.sid || s.expires < Date.now()) return back(r, 'fail', '连接超时了，请再点一次');
  if (!q.query.code) return back(r, 'fail', '你取消了授权，账号没有连接');
  try {
    const list = await platforms[p].exchange(String(q.query.code), s.state);
    if (!list.length) return back(r, 'fail', p === 'youtube' ? '这个 Google 账号还没有 YouTube 频道，请先到 YouTube 创建一个' : '没找到你能管理的 Facebook 主页。个人号不能用，需要先创建一个主页');
    if (list.length > 1) { run('INSERT OR REPLACE INTO pending_pages VALUES(?,?,?)', q.shop, seal(JSON.stringify(list)), Date.now() + 15 * MIN); return r.redirect('/#pick'); }
    core.saveAccount(q.shop, p, list[0]); return back(r, 'ok', `${NAMES[p]} 已连接：${list[0].name}`);
  } catch (e) { console.warn('连接失败', p, e.kind, e.detail || e.message); return back(r, 'fail', `${NAMES[p]} 没连上，请再试一次`); }
});
app.post('/api/pages/:id', async q => {
  const row = one('SELECT data FROM pending_pages WHERE shop_id=? AND expires>?', q.shop, Date.now()), pg = row && JSON.parse(unseal(row.data)).find(x => x.ext_id === q.params.id);
  if (!pg) throw new UserError('选择超时了，请重新连接 Facebook'); core.saveAccount(q.shop, 'facebook', pg); run('DELETE FROM pending_pages WHERE shop_id=?', q.shop); return { ok: 1 };
});
app.post('/api/accounts/:p/disconnect', async q => { await core.disconnect(q.shop, q.params.p); return { ok: 1 }; });

/* ---------- 公开页面 ---------- */
const BOT = /bot|crawl|spider|facebookexternalhit|preview|meta-external|bytespider|slurp|curl|python/i;
app.get('/r/:code', async (q, r) => {
  const l = one('SELECT p.link FROM links l JOIN products p ON p.id=l.product_id WHERE l.code=?', q.params.code);
  if (!l?.link || !/^https?:\/\//.test(l.link)) return r.code(404).type('text/plain; charset=utf-8').send('Link not found');
  if (q.method === 'GET' && !BOT.test(q.headers['user-agent'] || 'bot')) insert('clicks', { code: q.params.code, at: Date.now() });
  return r.header('cache-control', 'no-store').redirect(l.link);
});
app.get('/s/:slug', async (q, r) => {
  const s = one('SELECT * FROM shops WHERE slug=?', q.params.slug); if (!s) return r.code(404).type('text/plain').send('Not found');
  const items = all("SELECT p.*, (SELECT thumb FROM media WHERE product_id=p.id ORDER BY id LIMIT 1) thumb FROM products p WHERE shop_id=? AND status='ready' AND link<>'' ORDER BY id DESC", s.id).map(p => ({ ...p, code: core.linkFor(s.id, p.id, null, 'bio') }));
  return r.type('text/html; charset=utf-8').send(shopPage(s, items));
});
app.get('/privacy', async (q, r) => r.type('text/html; charset=utf-8').send(legal('privacy')));
app.get('/terms', async (q, r) => r.type('text/html; charset=utf-8').send(legal('terms')));
app.get('/data-deletion', async (q, r) => r.type('text/html; charset=utf-8').send(legal('deletion')));
app.get('/healthz', async () => { one('SELECT 1'); return { ok: 1 }; });
// TikTok 网址归属验证文件：把下载到的 txt 放进 data/verify
app.get('/:file(^tiktok[A-Za-z0-9_-]+\\.txt$)', async (q, r) => { const f = path.join(cfg.dataDir, 'verify', path.basename(q.params.file)); if (!fs.existsSync(f)) return r.code(404).send(''); return r.type('text/plain').send(fs.readFileSync(f)); });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await app.listen({ port: cfg.port, host: cfg.host });
  const timers = startWorker();
  console.log(`已启动：${cfg.appUrl}${cfg.demo ? '（演示模式，不会真的发布）' : ''}`);
  const stop = async () => { timers.forEach(clearInterval); await app.close(); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
