import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import sharp from 'sharp';
Object.assign(process.env, { DEMO: '1', DEMO_DELAY: '0', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'sa-')), APP_URL: 'http://localhost:3000', INVITE_CODE: 'abc' });
const { app } = await import('../src/server.js'); const { one, all, run } = await import('../src/db.js'); const w = await import('../src/worker.js'); const { platforms } = await import('../src/platforms.js'); const core = await import('../src/core.js'); const reddit = await import('../src/reddit.js');
const H = { origin: 'http://localhost:3000' };
const client = () => { let c = ''; const f = async (url, body, extra = {}) => { const r = await app.inject({ method: body === undefined ? 'GET' : 'POST', url, headers: { ...H, cookie: c, ...extra }, ...(body === undefined ? {} : { payload: body }) }); const s = r.headers['set-cookie']; if (s) c = String(s).split(';')[0]; let d; try { d = r.json(); } catch {} return { code: r.statusCode, d, h: r.headers, text: r.body }; }; return f; };
const idle = async s => { for (let i = 0; i < 200; i++) { const { d } = await s('/api/state'); if (!d.jobs.some(j => j.status === 'running')) return d; await new Promise(r => setTimeout(r, 20)); } throw new Error('job stuck'); };
const jpg = await sharp({ create: { width: 900, height: 1600, channels: 3, background: '#486' } }).jpeg().toBuffer();
const form = (fields, files) => { const b = 'xxBOUND', p = []; for (const [k, v] of Object.entries(fields)) p.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)); for (const f of files) p.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), f, Buffer.from('\r\n')); p.push(Buffer.from(`--${b}--\r\n`)); return [Buffer.concat(p), { 'content-type': 'multipart/form-data; boundary=' + b }]; };
const a = client(), b = client(); const TK = { privacy: 'PUBLIC_TO_EVERYONE', comment: true, disclose: true, organic: true };
let st;

test('注册需要邀请码，未登录看不到数据，跨站请求被拒', async () => {
  const u = { email: 'a@x.com', password: 'password1', shop: 'A 店', market: 'US' };
  assert.equal((await a('/api/state')).code, 401);
  assert.match((await a('/api/signup', { ...u, invite: 'no' })).d.error, /邀请码/);
  assert.equal((await a('/api/signup', { ...u, invite: 'abc' }, { origin: 'https://evil.com' })).code, 403);
  assert.equal((await a('/api/signup', { ...u, invite: 'abc' })).code, 200);
  assert.equal((await b('/api/signup', { ...u, email: 'b@x.com', shop: 'B 店', invite: 'abc' })).code, 200);
});
test('没接 AI 不能读商品和写内容；接入后不返回密钥', async () => {
  assert.match((await a('/api/products', ...form({ url: '', text: '露营灯，好用' }, [jpg]))).d.error, /先接入 AI/); assert.match((await a('/api/plan', {})).d.error, /先接入 AI/); assert.equal((await a('/api/state')).d.products.length, 0);
  assert.equal((await a('/api/ai', { provider: 'other', key: 'x' })).code, 400); assert.equal((await a('/api/ai', { provider: 'deepseek', key: 'sk-should-not-be-kept-1234' })).code, 200);
  const r = await a('/api/state'); assert.equal(r.d.ai.name, 'DeepSeek'); assert.ok(!r.text.includes('sk-')); assert.ok(!one('SELECT key FROM ai_keys').key.includes('sk-')); assert.equal((await b('/api/state')).d.ai, null);
});
test('添加商品、确认卖点、写一周', async () => {
  const r = await a('/api/products', ...form({ url: '', text: '露营灯，$24.99，最长 40 小时，防喷水' }, [jpg])); assert.equal(r.code, 200, r.text);
  st = await idle(a); const p = st.products[0]; assert.equal(p.status, 'ready'); assert.equal(p.price, '$24.99'); assert.equal(p.media.length, 1);
  assert.match((await a('/api/plan', {})).code + '', /200/); assert.match((await idle(a)).jobs.at(-1).error, /确认卖点/);
  await a(`/api/products/${p.id}/confirm`, {}); await a('/api/products/' + p.id, { link: 'https://shop.example.com/lamp' });
  await a('/api/plan', {}); st = await idle(a); assert.equal(st.posts.length, 6); assert.ok(st.posts.every(x => x.status === 'draft' && x.at > Date.now()));
  const m = await sharp((await app.inject('/m/' + p.media[0].file)).rawPayload).metadata(); assert.ok(m.width / m.height >= 0.8 && m.height <= 1350);
});
test('没确认的内容绝不发布；没连账号不能确认', async () => {
  run('UPDATE targets SET next_at=0'); await w.publishDue(); assert.equal(one('SELECT count(*) n FROM targets').n, 0);
  assert.match((await a(`/api/posts/${st.posts[0].id}/approve`, { rev: 1, platforms: ['facebook'] })).d.error, /还没连接/);
});
const connect = async (c, p) => { const r = await c('/auth/' + p); return c(r.h.location); };
test('连接全部平台，授权状态只能用一次且绑定本人', async () => {
  const go = (await a('/auth/instagram')).h.location; assert.match((await b(go)).h.location, /fail/); assert.match((await a(go)).h.location, /fail/);
  for (const p of ['instagram', 'tiktok', 'youtube', 'x']) await connect(a, p); assert.equal((await connect(a, 'facebook')).h.location, '/#pick');
  await a('/api/pages/pg1', {}); st = (await a('/api/state')).d; assert.ok(st.platforms.every(p => p.status === 'ok'));
  assert.ok(!one('SELECT token FROM accounts LIMIT 1').token.includes('demo'));
});
test('另一个店铺碰不到 A 店任何东西', async () => {
  const p = st.products[0], x = st.posts[0];
  for (const [u, body] of [[`/api/products/${p.id}`, { name: 'x' }], [`/api/products/${p.id}/delete`, {}], [`/api/products/${p.id}/confirm`, {}], [`/api/products/${p.id}/facts`, { zh: '测试' }], [`/api/facts/${p.facts[0].id}`, { ok: false }], [`/api/media/${p.media[0].id}/delete`, {}], ...['swap', 'reopen', 'delete'].map(k => [`/api/posts/${x.id}/${k}`, {}]), [`/api/posts/${x.id}/edit`, { instruction: '短一点' }], [`/api/posts/${x.id}/media`, { ids: [p.media[0].id] }], [`/api/posts/${x.id}/time`, { at: Date.now() + 9e6 }], [`/api/posts/${x.id}/approve`, { rev: 1, platforms: ['facebook'] }]]) assert.equal((await b(u, body)).code, 404, u);
  const s = (await b('/api/state')).d; assert.equal(s.posts.length + s.products.length, 0);
});
test('TikTok 必须自己选可见范围和推广类型；旧版本不能确认', async () => {
  const x = st.posts[0], go = (t, rev = x.rev) => a(`/api/posts/${x.id}/approve`, { rev, platforms: ['facebook', 'instagram', 'tiktok'], tiktok: t });
  assert.match((await go({})).d.error, /谁能看到/); assert.match((await go({ privacy: 'PUBLIC_TO_EVERYONE', disclose: true })).d.error, /推广/); assert.match((await go({ privacy: 'SELF_ONLY', disclose: true, branded: true })).d.error, /仅自己/); assert.match((await go(TK, 99)).d.error, /刚刚变了/);
  assert.equal((await go(TK)).code, 200); const t = all('SELECT * FROM targets WHERE post_id=?', x.id); assert.equal(t.length, 3);
  assert.match(t.find(y => y.platform === 'facebook').caption, /\/r\//); assert.doesNotMatch(t.find(y => y.platform === 'tiktok').caption, /http/);
});
test('到点才发，每个平台只发一次', async () => {
  const x = st.posts[0], calls = []; for (const k of Object.keys(platforms)) { const o = platforms[k].advance; platforms[k].advance = v => (v.ref.pub || calls.push(k), o(v)); }
  await w.publishDue(); assert.equal(calls.length, 0);
  run('UPDATE targets SET next_at=0 WHERE post_id=?', x.id); await Promise.all([w.publishDue(), w.publishDue()]); await w.publishDue(); await w.publishDue();
  assert.deepEqual(calls.sort(), ['facebook', 'instagram', 'tiktok']); assert.ok(all('SELECT status FROM targets WHERE post_id=?', x.id).every(t => t.status === 'published'));
  assert.match((await a(`/api/posts/${x.id}/reopen`, {})).d.error, /不能撤回/);
});
test('发出后没收到回应：不自动重发，交给卖家核对', async () => {
  const x = st.posts[1]; await a(`/api/posts/${x.id}/approve`, { rev: x.rev, platforms: ['instagram'] }); run('UPDATE targets SET next_at=0 WHERE post_id=?', x.id);
  const o = platforms.instagram.advance; let n = 0; platforms.instagram.advance = async v => { n++; v.commit(); throw Object.assign(new Error('x'), { kind: 'net' }); };
  await w.publishDue(); await w.publishDue(); assert.equal(n, 1); let t = one('SELECT * FROM targets WHERE post_id=?', x.id); assert.equal(t.status, 'check');
  platforms.instagram.advance = async v => { n++; throw Object.assign(new Error('x'), { kind: 'net' }); }; await a(`/api/targets/${t.id}/retry`, {}); await w.publishDue(); t = one('SELECT * FROM targets WHERE id=?', t.id); assert.equal(t.status, 'pending'); assert.ok(t.next_at > Date.now());
  run("UPDATE targets SET status='working', committing=1 WHERE id=?", t.id); w.recover(); assert.equal(one('SELECT status FROM targets WHERE id=?', t.id).status, 'check'); platforms.instagram.advance = o;
});
test('改价格会把用旧价格的已确认内容退回', async () => {
  const x = st.posts.find((p, i) => i > 1 && p.lines.some(l => l.text.includes('$24.99'))); await a(`/api/posts/${x.id}/approve`, { rev: x.rev, platforms: ['facebook'] });
  assert.equal((await a('/api/products/' + st.products[0].id, { price: '$19.99' })).d.pulled, 1); const p = (await a('/api/state')).d.posts.find(p => p.id === x.id); assert.equal(p.status, 'draft'); assert.match(p.warn, /旧价格/);
});
test('密钥失效时先存着留言，恢复后再翻译', async () => {
  run("UPDATE ai_keys SET status='bad', error='密钥无效'"); await w.pullComments(); assert.ok((await a('/api/state')).d.inbox.every(c => c.zh === null)); assert.equal((await a('/api/ai/check', {})).code, 200); assert.equal((await a('/api/state')).d.ai.status, 'ok');
  run('UPDATE targets SET comments_at=0');
});
test('留言翻译、回复一次、别人不能回；点击统计去掉机器人', async () => {
  await w.pullComments(); let c = (await a('/api/state')).d.inbox; assert.equal(c.length, 2); assert.ok(c[0].zh && c[0].replies.length === 2);
  assert.equal((await b(`/api/inbox/${c[0].id}/reply`, { text: 'hi' })).code, 404); assert.equal((await a(`/api/inbox/${c[0].id}/reply`, { text: 'hi' })).code, 200); assert.match((await a(`/api/inbox/${c[0].id}/reply`, { text: 'hi' })).d.error, /处理过/);
  const code = one("SELECT code FROM links WHERE source='facebook'").code; for (const ua of ['facebookexternalhit/1.1', 'Mozilla/5.0 (iPhone)']) assert.equal((await app.inject({ url: '/r/' + code, headers: { 'user-agent': ua } })).headers.location, 'https://shop.example.com/lamp');
  await w.pullMetrics(); const r = (await a('/api/results')).d; assert.equal(r.now.clicks, 1); assert.equal(r.verdict, null);
});
test('YouTube 只收竖屏视频；X 放不下的整句去掉；YouTube 数据单独列出，断开就删', async () => {
  st = (await a('/api/state')).d; const x = st.posts.filter(p => p.status === 'draft').at(-1), pid = st.products[0].id, go = (b) => a(`/api/posts/${x.id}/approve`, { rev: rev(), platforms: ['youtube', 'x'], ...b }), rev = () => one('SELECT rev FROM posts WHERE id=?', x.id).rev, yt = { title: 'My <b>lamp', text: 'Desc', privacy: 'public', kids: false };
  assert.match((await go({ youtube: yt })).d.error, /竖屏/);
  const vid = (w, h) => Number(run("INSERT INTO media(shop_id,product_id,kind,file,thumb,width,height,duration,created) VALUES((SELECT shop_id FROM products WHERE id=?),?,'video','v.mp4','v.jpg',?,?,9,1)", pid, pid, w, h).lastInsertRowid);
  await a(`/api/posts/${x.id}/media`, { ids: [vid(1920, 1080)] }); assert.match((await go({ youtube: yt })).d.error, /竖屏/);
  await a(`/api/posts/${x.id}/media`, { ids: [vid(1080, 1920)] }); assert.match((await go({ youtube: { ...yt, title: ' ' } })).d.error, /标题/); assert.match((await go({ youtube: { ...yt, privacy: '' } })).d.error, /谁能看到/);
  run("UPDATE posts SET versions='{}', lines=? WHERE id=?", JSON.stringify([{ text: 'a'.repeat(300), zh: '长' }]), x.id); assert.match((await go({ youtube: yt })).d.error, /X 来说太长/);
  run("UPDATE posts SET versions='{}', lines=? WHERE id=?", JSON.stringify([{ text: 'a'.repeat(200), zh: '一' }, { text: 'b'.repeat(200), zh: '二' }]), x.id); assert.equal((await a('/api/state')).d.posts.find(p => p.id === x.id).xCut, 1);
  assert.equal((await go({ youtube: yt, disclose: { ai: true } })).code, 200); const t = Object.fromEntries(all('SELECT * FROM targets WHERE post_id=?', x.id).map(t => [t.platform, t]));
  assert.doesNotMatch(t.x.caption, /bb|http/); assert.deepEqual(JSON.parse(t.youtube.options), { title: 'My blamp', privacy: 'public', kids: false, ai: true, paid: false }); assert.equal(t.youtube.caption, 'Desc'); assert.equal(JSON.parse(t.x.options).ai, true);
  // 名额用完：自动顺延，不算失败；到点后照常发出，只发一次
  const o = platforms.youtube.advance, y = () => one("SELECT * FROM targets WHERE post_id=? AND platform='youtube'", x.id), until = Date.now() + 9 * 36e5; let n = 0;
  platforms.youtube.advance = async () => { n++; throw Object.assign(new Error('名额用完了'), { kind: 'full', until }); }; run('UPDATE targets SET next_at=0 WHERE post_id=?', x.id); await w.publishDue(); await w.publishDue();
  assert.equal(n, 1); assert.equal(y().status, 'pending'); assert.equal(y().next_at, until); assert.equal((await b(`/api/targets/${y().id}/skip`, {})).code, 404); assert.equal((await a(`/api/targets/${y().id}/skip`, {})).code, 200); assert.equal(y().status, 'skipped');
  run("UPDATE targets SET status='pending', next_at=0 WHERE id=?", y().id); const at = one('SELECT at FROM posts WHERE id=?', x.id).at; run('UPDATE posts SET at=? WHERE id=?', Date.now() - 8 * 864e5, x.id); await w.publishDue(); assert.equal(y().status, 'failed'); assert.match(y().error, /一周/);
  run('UPDATE posts SET at=? WHERE id=?', Date.now() - 864e5, x.id); run("UPDATE targets SET status='pending', next_at=0 WHERE id=?", y().id); platforms.youtube.advance = o; await w.publishDue(); assert.equal(y().status, 'published'); assert.equal(y().error, null); run('UPDATE posts SET at=? WHERE id=?', at, x.id);
  await w.pullComments(); await w.pullComments(); await w.pullMetrics();
  const mine = () => all('SELECT t.platform FROM inbox i JOIN targets t ON t.id=i.target_id WHERE t.post_id=? ORDER BY 1', x.id).map(r => r.platform); assert.deepEqual(mine(), ['x', 'youtube']);
  const box = one("SELECT i.id FROM inbox i JOIN targets t ON t.id=i.target_id WHERE t.platform='x'").id; assert.match((await a(`/api/inbox/${box}/reply`, { text: '长'.repeat(141) })).d.error, /280/); assert.equal((await a(`/api/inbox/${box}/reply`, { text: '长'.repeat(140) })).code, 200);
  const res = (await a('/api/results')).d, top = res.top.find(r => r.id === x.id), tx = one("SELECT * FROM targets WHERE post_id=? AND platform='x'", x.id); assert.equal(res.youtube.length, 1); assert.equal(top.engagement, tx.likes + tx.comments + tx.shares);
  await a('/api/accounts/youtube/disconnect', {}); assert.deepEqual(mine(), ['x']); assert.equal((await a('/api/results')).d.youtube.length, 0);
  run("UPDATE targets SET metrics_at=? WHERE post_id=?", Date.now() - 40 * 864e5, x.id); w.dropStale(); assert.ok(one("SELECT views v FROM targets WHERE post_id=? AND platform='x'", x.id).v != null);
});
test('按平台分别写：各发各的版本；单独改一版不动别的；没写成就用通用版，可以补写', async () => {
  const { ai } = await import('../src/ai.js'), real = { adapt: ai.adapt, edit: ai.edit }, get = async id => (await a('/api/state')).d.posts.find(p => p.id === id);
  run("DELETE FROM posts WHERE status='draft'"); run("UPDATE posts SET at=at-9*864e5"); await connect(a, 'youtube');
  ai.adapt = async () => { throw new Error('boom'); }; await a('/api/plan', {}); let s = await idle(a), d = s.posts.filter(p => p.status === 'draft'); assert.equal(d.length, 6); assert.deepEqual(d[0].versions, {}); assert.ok(d[0].captions.facebook.startsWith(d[0].lines[0].text));
  await a(`/api/posts/${d[0].id}/media`, { ids: [s.products[0].media.find(m => m.kind === 'image').id] });
  assert.equal((await a(`/api/posts/${d[0].id}/adapt`, {})).code, 500); ai.adapt = real.adapt;
  assert.equal((await b(`/api/posts/${d[0].id}/adapt`, {})).code, 404); assert.equal((await a(`/api/posts/${d[0].id}/adapt`, {})).code, 200);
  let x = await get(d[0].id); assert.deepEqual(Object.keys(x.versions).sort(), ['facebook', 'instagram', 'tiktok', 'x']); assert.equal(x.rev, 3); // 图片不写 YouTube
  assert.equal(new Set(['facebook', 'instagram', 'tiktok', 'x'].map(k => x.captions[k].split('\n')[0])).size, 4);
  const before = x.versions; await a(`/api/posts/${x.id}/edit`, { instruction: '短一点', platform: 'instagram' }); x = await get(x.id);
  assert.equal(x.versions.instagram.lines.length, 1); assert.deepEqual(x.versions.facebook, before.facebook); assert.ok(x.lines.length > 1);
  await a(`/api/posts/${x.id}/edit`, { instruction: '短一点' }); x = await get(x.id); assert.ok(Object.values(x.versions).every(v => v.lines.length === 1)); assert.equal(x.lines.length, 1);
  assert.equal((await a(`/api/posts/${x.id}/edit`, { instruction: '短', platform: 'main' })).code, 400);
  // 编的数字、超长的 X：重写一次，取更好的那次；还有问题就提醒
  let n = 0; const v = (t, k) => ({ platform: k, title: '', title_zh: '', lines: [{ text: t, zh: '中' }], tags: [] }); run("UPDATE posts SET versions='{}' WHERE id=?", x.id);
  ai.adapt = async (shop, { posts, fix }) => { n++; if (n === 2) assert.match(fix, /77/); return { posts: posts.map(p => ({ key: p.key, versions: [v(n === 1 ? 'Lasts 77 days' : 'Fine', 'facebook'), v(n === 1 ? 'a'.repeat(300) : 'Short', 'x'), v('Rated 88', 'tiktok'), v('no', 'youtube')] })) }; };
  await a(`/api/posts/${x.id}/adapt`, {}); x = await get(x.id); assert.equal(n, 2); assert.equal(x.versions.facebook.lines[0].text, 'Fine'); assert.equal(x.versions.x.lines[0].text, 'Short'); assert.match(x.warn, /88/); assert.doesNotMatch(x.warn, /77/); assert.equal(x.versions.youtube, undefined); assert.equal(x.versions.instagram, undefined); ai.adapt = real.adapt;
  // 只在某个平台版本里出现的旧价格也会提醒
  run('UPDATE posts SET lines=?, versions=? WHERE id=?', JSON.stringify([{ text: 'Hi', zh: '嗨' }]), JSON.stringify({ facebook: { title: '', title_zh: '', lines: [{ text: 'Only $24.99', zh: '价' }], tags: [] } }), x.id);
  const price = s.products[0].price; run("UPDATE products SET price='$24.99' WHERE id=?", s.products[0].id); await a('/api/products/' + s.products[0].id, { price: '$26' }); assert.match((await get(x.id)).warn, /旧价格/); await a('/api/products/' + s.products[0].id, { price });
  // 确认后发出去的就是各自的版本
  await a(`/api/posts/${x.id}/swap`, {}); x = await get(x.id); assert.equal((await a(`/api/posts/${x.id}/approve`, { rev: x.rev, platforms: ['facebook', 'x'] })).code, 200);
  for (const t of all('SELECT * FROM targets WHERE post_id=?', x.id)) assert.ok(t.caption.startsWith(x.versions[t.platform].lines[0].text));
});
test('Reddit 助手：先看规则再写，写明是卖家，编的数字会提醒，别人碰不到', async () => {
  const pid = (await a('/api/state')).d.products.find(p => p.facts.some(f => f.status === 'ok')).id, mk = (x = {}, s = a) => s('/api/reddit', { product_id: pid, community: 'r/Camping', rules: 'Be kind. Sellers must disclose.', ...x }), get = async id => (await idle(a)).reddit.items.find(d => d.id === id);
  for (const [s, n] of [['r/Camping', 'Camping'], ['/r/BuyItForLife/', 'BuyItForLife'], ['https://www.reddit.com/r/camping_gear/about/rules', 'camping_gear'], ['old.reddit.com/r/Camping?x=1', 'Camping'], ['camping', 'camping']]) assert.equal(reddit.community(s), n);
  for (const s of ['露营', 'https://evil.com/r/Camping', 'r/a b', 'https://www.reddit.com/user/abc', 'x']) assert.throws(() => reddit.community(s), /社区名不对/, s);
  assert.match((await mk({ community: '露营社区' })).d.error, /社区名/); assert.match((await mk({ rules: ' ' })).d.error, /规则/); assert.notEqual((await mk({}, b)).code, 200); const other = one('SELECT id FROM shops WHERE id<>(SELECT shop_id FROM products WHERE id=?)', pid).id; assert.throws(() => reddit.create(other, { product_id: pid, community: 'Camping', rules: 'ok', note: '' }), /找不到/);
  const no = await get((await mk({ rules: 'No self-promotion.' })).d.id); assert.equal(no.fit, 'no'); assert.equal(no.body.length, 0); assert.equal(no.title, '');
  const ask = await get((await mk({ rules: 'Ask the mods first' })).d.id); assert.equal(ask.fit, 'ask'); assert.ok(ask.mod.text);
  const d = await get((await mk()).d.id); assert.equal(d.fit, 'ok'); assert.equal(d.status, 'ready'); assert.equal(d.warn, null); assert.match(d.body[0].text, /we sell/);
  for (const [x, body] of [['edit', { instruction: '短' }], ['posted', { url: 'https://redd.it/a1' }], ['delete', {}]]) assert.equal((await b(`/api/reddit/${d.id}/${x}`, body)).code, 404);
  assert.equal((await b('/api/state')).d.reddit.items.length, 0);
  await a(`/api/reddit/${d.id}/edit`, { instruction: '短一点' }); assert.equal((await get(d.id)).body.length, 2);
  // 编出来的数字重写一次还在就提醒；没写明卖家也提醒；写失败时保留旧稿
  const { ai } = await import('../src/ai.js'), real = ai.reddit; let n = 0, out = { fit: 'ok', reason: 'r', tips: [], title: 'Rated 4.9', title_zh: '4.9 分', lines: [{ text: 'Great lamp', zh: '好灯' }], disclosure_line: -1, mod_message: null };
  ai.reddit = async () => { n++; return out; }; await a(`/api/reddit/${d.id}/edit`, { instruction: 'x' }); let r = await get(d.id); assert.equal(n, 2); assert.match(r.warn, /4\.9/); assert.match(r.warn, /卖家/);
  ai.reddit = async () => { throw new Error('boom'); }; await a(`/api/reddit/${d.id}/edit`, { instruction: 'x' }); r = await get(d.id); assert.equal(r.status, 'ready'); assert.equal(r.title, 'Rated 4.9'); assert.ok(r.error);
  const bad = (await mk()).d.id; assert.equal((await get(bad)).status, 'failed'); ai.reddit = real; await a(`/api/reddit/${bad}/edit`, {}); assert.equal((await get(bad)).status, 'ready');
  // 重启时写到一半的
  run("UPDATE reddit SET status='writing' WHERE id=?", bad); assert.match((await a(`/api/reddit/${bad}/edit`, {})).d.error, /不能改/); w.recover(); assert.equal((await get(bad)).status, 'ready');
  for (const url of ['https://evil.com/r/Camping/comments/1', 'javascript:alert(1)', 'https://www.reddit.com/r/Camping', 'https://reddit.com.evil.com/r/a/comments/1']) assert.match((await a(`/api/reddit/${d.id}/posted`, { url })).d.error, /不像/);
  assert.equal((await a(`/api/reddit/${d.id}/posted`, { url: 'https://www.reddit.com/r/Camping/comments/1abc/x/?utm=1' })).code, 200); r = await get(d.id); assert.equal(r.url, 'https://www.reddit.com/r/Camping/comments/1abc/x/'); assert.equal((await a('/api/state')).d.reddit.week, 1);
  assert.equal((await a(`/api/reddit/${d.id}/edit`, { instruction: 'x' })).code, 400); assert.equal((await a(`/api/reddit/${bad}/delete`, {})).code, 200); assert.equal(await get(bad), undefined);
});
test('删除店铺后全部数据和文件都没了', async () => {
  const f = one('SELECT file FROM media').file; assert.match((await a('/api/delete-shop', { password: 'wrong' })).d.error, /密码/); await a('/api/delete-shop', { password: 'password1' });
  for (const t of ['products', 'posts', 'targets', 'accounts', 'inbox', 'ai_keys', 'media', 'links', 'clicks']) assert.equal(one(`SELECT count(*) n FROM ${t}`).n, 0, t); assert.ok(!fs.existsSync(path.join(process.env.DATA_DIR, 'media', f))); assert.equal((await a('/api/state')).code, 401); assert.equal((await b('/api/state')).code, 200);
  await app.close();
});
