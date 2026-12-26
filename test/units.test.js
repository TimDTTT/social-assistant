import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'su-')), APP_URL: 'https://app.example.com', APP_SECRET: 'x'.repeat(40), INVITE_CODE: 'i', TIKTOK_CLIENT_KEY: 'k', TIKTOK_CLIENT_SECRET: 's', YOUTUBE_CLIENT_ID: 'yk', YOUTUBE_CLIENT_SECRET: 'ys', X_CLIENT_ID: 'xk', X_CLIENT_SECRET: 'xs', AI_RELAY_URL: 'https://ai.example.com/v1/chat/completions', AI_RELAY_NAME: '我的 AI', AI_RELAY_KEY_PAGE: 'https://ai.example.com/buy', AI_RELAY_MODELS: '标准版=deepseek-flash, 高级版=gpt-9' });
const { nextDay, slots, strayNumbers, zoned, seal, unseal } = await import('../src/util.js'); const { isPublic, checkUrl, safeFetch } = await import('../src/safefetch.js'); const { platforms } = await import('../src/platforms.js');
const { xLength, fitX } = await import('../src/xtext.js');
const real = globalThis.fetch; let log = [];
const mock = fn => { log = []; globalThis.fetch = async (u, o) => { u = new URL(u); const body = o.body instanceof URLSearchParams ? Object.fromEntries(o.body) : typeof o.body === 'string' && o.body ? JSON.parse(o.body) : o.body; log.push({ u, o, body }); const r = fn(u, body, o); return new Response(typeof r[1] === 'string' ? r[1] : JSON.stringify(r[1]), { status: r[0], headers: r[2] }); }; };
const ctx = (x = {}) => { const ref = x.ref || {}, ev = []; return { caption: 'Hello', media: [{ kind: 'image', file: 'a.jpg' }], options: {}, token: 'T', ext: '9', ref, ev, save: o => { Object.assign(ref, o); ev.push('save'); }, commit: () => ev.push('commit'), ...x, ref }; };

test('当地时间换算，含夏令时；发布日不重复', () => {
  assert.equal(new Date(zoned('America/New_York', 2026, 7, 1, 19)).toISOString(), '2026-07-01T23:00:00.000Z'); assert.equal(new Date(zoned('America/New_York', 2026, 12, 1, 19)).toISOString(), '2026-12-02T00:00:00.000Z'); assert.equal(new Date(zoned('America/New_York', 2026, 3, 8, 18)).toISOString(), '2026-03-08T22:00:00.000Z');
  const s = slots('Asia/Tokyo', 6, [], Date.UTC(2026, 11, 24)); assert.equal(s.length, 6); assert.ok(s.every((t, i) => !i || t > s[i - 1])); assert.ok(!slots('Asia/Tokyo', 6, [s[0]], Date.UTC(2026, 11, 24)).includes(s[0]));
});
test('太平洋时间下一个零点，跨月和夏令时都对', () => { for (const [a, b] of [['2026-12-31T20:00Z', '2027-01-01T08:00Z'], ['2027-01-01T07:59Z', '2027-01-01T08:00Z'], ['2026-07-31T12:00Z', '2026-08-01T07:00Z'], ['2026-11-01T12:00Z', '2026-11-02T08:00Z']]) assert.equal(nextDay('America/Los_Angeles', Date.parse(a)), Date.parse(b), a); });
test('找出没有出处的数字', () => { assert.deepEqual(strayNumbers('40 hours, IPX5, $24.99, 1,000 lumens, 50% off', ['40 小时', 'IPX5', '$24.99', '1000 流明']), ['50']); });
test('令牌加密可还原，被改动会报错', () => { const s = seal('秘密'); assert.equal(unseal(s), '秘密'); const b = Buffer.from(s, 'base64'); b[30] ^= 1; assert.throws(() => unseal(b.toString('base64'))); });
test('抓取网址时拒绝内网', async () => {
  for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '192.168.0.1', '::1', '::ffff:127.0.0.1', 'fd00::1', '64:ff9b::7f00:1']) assert.equal(isPublic(ip), false, ip); assert.ok(isPublic('8.8.8.8'));
  for (const u of ['http://127.0.0.1/', 'http://2130706433/', 'http://[::1]/', 'file:///etc/passwd', 'http://localhost/', 'http://a.com:22/', 'http://u:p@a.com/']) assert.throws(() => checkUrl(u), undefined, u);
  await assert.rejects(safeFetch('http://localhost.localdomain/', 10, /./));
});
test('Facebook：多图先上传再发，一次确认', async () => {
  let n = 0; mock((u, b) => u.pathname.endsWith('/photos') ? [200, { id: 'p' + ++n }] : [200, { id: '9_1' }]); const c = ctx({ media: [{ kind: 'image', file: 'a.jpg' }, { kind: 'image', file: 'b.jpg' }] }); const r = await platforms.facebook.advance(c);
  assert.equal(r.id, '9_1'); assert.deepEqual(c.ev, ['save', 'save', 'commit']); assert.equal(log[0].body.url, 'https://app.example.com/m/a.jpg'); assert.equal(log[0].body.published, 'false'); assert.equal(log[2].body['attached_media[1]'], '{"media_fbid":"p2"}'); assert.ok(!log.some(l => l.u.search.includes('T')));
});
test('Instagram：处理好才发布', async () => {
  let st = 'IN_PROGRESS'; mock(u => u.pathname.endsWith('/media_publish') ? [200, { id: 'M' }] : u.pathname.endsWith('/media') ? [200, { id: 'BOX' }] : u.pathname.endsWith('/BOX') ? [200, { status_code: st }] : [200, { permalink: 'https://instagram.com/p/x' }]);
  const c = ctx(); assert.deepEqual(await platforms.instagram.advance(c), { wait: 20 }); st = 'FINISHED'; const r = await platforms.instagram.advance(c); assert.equal(r.id, 'M'); assert.equal(log.filter(l => l.u.pathname.endsWith('/9/media')).length, 1); assert.equal(c.ev.at(-1), 'commit');
});
const info = { data: { creator_nickname: 'n', privacy_level_options: ['SELF_ONLY'], comment_disabled: false, duet_disabled: false, stitch_disabled: true, max_video_post_duration_sec: 60 }, error: { code: 'ok' } };
test('TikTok 图文：请求格式、互动默认关闭、超长作品 ID', async () => {
  mock(u => u.pathname.includes('creator_info') ? [200, info] : u.pathname.includes('content/init') ? [200, { data: { publish_id: 'P' }, error: { code: 'ok' } }] : [200, '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7512345678901234567]},"error":{"code":"ok"}}']);
  const c = ctx({ options: { privacy: 'SELF_ONLY' } }); await platforms.tiktok.advance(c); const b = log[1].body; assert.equal(b.media_type, 'PHOTO'); assert.equal(b.source_info.source, 'PULL_FROM_URL'); assert.equal(b.post_info.disable_comment, true); assert.equal(log[1].o.headers.authorization, 'Bearer T');
  const r = await platforms.tiktok.advance(c); assert.equal(r.id, '7512345678901234567');
  await assert.rejects(platforms.tiktok.advance(ctx({ options: { privacy: 'PUBLIC_TO_EVERYONE' } })), /可见范围/);
});
test('TikTok 大视频分段上传，末段前才算提交', async () => {
  const { mediaPath } = await import('../src/media.js'); fs.truncateSync(fs.openSync(mediaPath('v.mp4'), 'w'), 75 * 2 ** 20);
  mock(u => u.pathname.includes('creator_info') ? [200, info] : u.host === 'up.tiktok.com' ? [201, ''] : [200, { data: { publish_id: 'P', upload_url: 'https://up.tiktok.com/x' }, error: { code: 'ok' } }]);
  const c = ctx({ media: [{ kind: 'video', file: 'v.mp4', duration: 20 }], options: { privacy: 'SELF_ONLY', stitch: true } }); await platforms.tiktok.advance(c); assert.equal(log[1].body.source_info.total_chunk_count, 7); assert.equal(log[1].body.post_info.disable_stitch, true); const ups = log.slice(2); assert.equal(ups.length, 7); assert.equal(ups[6].o.headers['content-range'], `bytes ${60 * 2 ** 20}-${75 * 2 ** 20 - 1}/${75 * 2 ** 20}`); assert.equal(ups[6].body.size, 15 * 2 ** 20); assert.deepEqual(c.ev, ['save', 'commit']);
});
test('YouTube：分步上传，断线后问清进度再接着传，不会重复', async () => {
  const { mediaPath } = await import('../src/media.js'); fs.writeFileSync(mediaPath('y.mp4'), Buffer.alloc(1000)); let put = 'drop', state = 'uploaded';
  mock((u, b, o) => { if (u.pathname.startsWith('/upload/')) return [200, {}, { location: 'https://www.googleapis.com/up?upload_id=1' }]; if (u.pathname === '/up') { if (/^bytes \*/.test(o.headers['content-range'])) return [308, '', { range: 'bytes=0-399' }]; if (put === 'drop') throw new Error('断线'); return [200, { id: 'VID' }]; } return [200, { items: [{ status: { uploadStatus: state } }] }]; });
  const c = ctx({ media: [{ kind: 'video', file: 'y.mp4' }], options: { title: 'T1', privacy: 'unlisted', kids: false, ai: true, paid: false } }); await assert.rejects(platforms.youtube.advance(c), e => e.kind === 'net'); assert.equal(c.ev.at(-1), 'commit');
  const b = log[0].body; assert.equal(b.snippet.title, 'T1'); assert.equal(b.status.privacyStatus, 'unlisted'); assert.equal(b.status.selfDeclaredMadeForKids, false); assert.equal(b.status.containsSyntheticMedia, true); assert.equal(log[0].o.headers['x-upload-content-length'], '1000');
  put = 'ok'; assert.deepEqual(await platforms.youtube.advance(c), { wait: 60 }); assert.equal(log.at(-1).o.headers['content-range'], 'bytes 400-999/1000'); assert.equal(log.at(-1).body.size, 600); assert.equal(log.filter(l => l.u.pathname.startsWith('/upload/')).length, 1);
  assert.deepEqual(await platforms.youtube.advance(c), { wait: 60 }); state = 'processed'; assert.equal((await platforms.youtube.advance(c)).url, 'https://www.youtube.com/shorts/VID');
  mock(() => [404, '']); await assert.rejects(platforms.youtube.advance(ctx({ media: c.media, options: c.options, ref: { up: 'https://www.googleapis.com/up', sent: 1 } })), e => e.kind === 'unsure');
  mock(() => [403, { error: { code: 403, message: 'q', errors: [{ reason: 'quotaExceeded' }] } }]); const full = async (s, reason, message = 'q') => { mock(() => [s, { error: { code: s, message, errors: [{ reason }] } }]); try { await platforms.youtube.advance(ctx({ media: c.media, options: c.options })); } catch (e) { return e; } };
  const q = await full(403, 'quotaExceeded'); assert.equal(q.kind, 'full'); assert.equal(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' }).format(q.until), '00:05'); assert.ok(q.until > Date.now() && q.until < Date.now() + 25.2 * 36e5);
  assert.equal((await full(429, 'rateLimitExceeded', 'Quota exceeded for quota metric, limit Uploads per day')).kind, 'full'); assert.equal((await full(429, 'rateLimitExceeded', 'Quota exceeded, limit Queries per minute')).kind, 'retry'); assert.ok((await full(400, 'uploadLimitExceeded')).until > Date.now() + 23.9 * 36e5);
  mock(() => [403, { error: { code: 403, message: 'x', errors: [{ reason: 'commentsDisabled' }] } }]); assert.deepEqual(await platforms.youtube.comments({ id: '1', token: 'T' }), []);
});
test('X：授权校验码对得上；图文、视频、收回复', async () => {
  const cr = await import('node:crypto'), q = new URL(platforms.x.authUrl('ST')).searchParams; mock(u => u.pathname.endsWith('/token') ? [200, { access_token: 'A', refresh_token: 'R', expires_in: 7200 }] : [200, { data: { id: '9', username: 'shop' } }]);
  assert.equal((await platforms.x.exchange('C', 'ST'))[0].name, '@shop'); assert.equal(cr.createHash('sha256').update(log[0].body.code_verifier).digest('base64url'), q.get('code_challenge')); assert.equal(log[0].o.headers.authorization, 'Basic ' + Buffer.from('xk:xs').toString('base64'));
  const { mediaPath } = await import('../src/media.js'); fs.writeFileSync(mediaPath('a.jpg'), 'JPG'); fs.writeFileSync(mediaPath('x.mp4'), Buffer.alloc(9 * 2 ** 20)); let st = 'in_progress';
  const api = u => u.pathname.endsWith('/initialize') ? [200, { data: { id: 'V' } }] : u.pathname.endsWith('/append') ? [200, {}] : u.pathname.endsWith('/finalize') ? [200, { data: { id: 'V', processing_info: { state: 'pending', check_after_secs: 3 } } }] : u.pathname.endsWith('/tweets') ? [201, { data: { id: '77' } }] : u.search ? [200, { data: { processing_info: { state: st } } }] : [200, { data: { id: 'I' } }];
  mock(api); let c = ctx({ options: { ai: true } }); assert.equal((await platforms.x.advance(c)).url, 'https://x.com/i/status/77'); assert.equal(log[0].body.get('media_category'), 'tweet_image'); assert.deepEqual(log[1].body, { text: 'Hello', media: { media_ids: ['I'] }, made_with_ai: true }); assert.deepEqual(c.ev, ['save', 'commit']);
  mock(api); c = ctx({ media: [{ kind: 'video', file: 'x.mp4' }] }); assert.deepEqual(await platforms.x.advance(c), { wait: 3 }); const seg = log.filter(l => l.u.pathname.endsWith('/append')); assert.deepEqual(seg.map(l => l.body.get('segment_index')), ['0', '1', '2']); assert.equal(seg[2].body.get('media').size, 2 ** 20); assert.ok(!c.ev.includes('commit'));
  assert.deepEqual(await platforms.x.advance(c), { wait: 10 }); st = 'succeeded'; assert.equal((await platforms.x.advance(c)).id, '77'); assert.deepEqual(log.at(-1).body.media.media_ids, ['V']);
  mock(() => [200, { data: [{ id: '5', conversation_id: '77', author_id: '2', in_reply_to_user_id: '9', text: '@shop @b Still there? @c', created_at: '2026-12-01T00:00:00Z' }, { id: '6', conversation_id: '1', author_id: '3', text: 'hi @shop' }], includes: { users: [{ id: '2', username: 'meg' }] }, meta: { newest_id: '6' } }]);
  const m = await platforms.x.mentions({ token: 'T', ext: '9', since: null, from: Date.UTC(2026, 11, 1) }); assert.equal(m.newest, '6'); assert.equal(m.list.length, 1); assert.equal(m.list[0].text, 'Still there? @c'); assert.equal(log[0].u.searchParams.get('start_time'), '2026-12-01T00:00:00Z');
  for (const [s, b, k, re] of [[402, { title: 'CreditsDepleted' }, 'fatal', /余额/], [403, { detail: 'You are not allowed to create a Tweet with duplicate content.' }, 'fatal', /一样/], [429, {}, 'retry', /频率/]]) { mock(() => [s, b]); await assert.rejects(platforms.x.reply({ id: '1', text: 'x', token: 'T' }), e => e.kind === k && re.test(e.message)); }
  mock(() => [200, { revoked: true }]); await platforms.x.revoke({ token: 'A', refresh: 'R' }); assert.deepEqual(log[0].body, { client_id: 'xk', token: 'R', token_type_hint: 'refresh_token' });
  mock(() => [400, { error: 'invalid_request', error_description: 'Value passed for the token was invalid.' }]); await assert.rejects(platforms.x.refresh({ refresh: 'R' }), e => e.kind === 'auth');
});
test('X 字数：和官方规则一致，整句取舍', () => {
  for (const [s, n] of [['Hello, world! 👋', 16], ['折叠灯 hello', 12], ['👨‍👩‍👧‍👦 🙋🏽 1️⃣ 🇺🇸 ©', 13], ['see https://example.com/very/long/path?x=1 now', 31], ['“quotes” — … • → €', 22]]) assert.equal(xLength(s), n, s);
  assert.deepEqual(fitX(['a'.repeat(270), 'b'], [{ text: '#tag #two#' }]), { text: 'a'.repeat(270) + '\nb', cut: 0 }); assert.deepEqual(fitX(['a'.repeat(260), 'b'], [{ text: 'https://a.co/r/1', must: true }]), { text: '', cut: 2 }); assert.equal(fitX(['a'.repeat(200), 'b'.repeat(90)], []).cut, 1);
});
test('错误分类', async () => {
  const kind = async (s, e) => { mock(() => [s, { error: e }]); try { await platforms.facebook.reply({ id: '1', text: 'x', token: 'T' }); } catch (x) { return x.kind; } };
  assert.equal(await kind(400, { code: 190 }), 'auth'); assert.equal(await kind(400, { code: 4 }), 'retry'); assert.equal(await kind(500, { code: 2 }), 'net'); assert.equal(await kind(400, { code: 100, message: 'bad' }), 'fatal'); globalThis.fetch = async () => { throw new Error(); }; await assert.rejects(platforms.facebook.reply({ id: '1', text: 'x', token: 'T' }), e => e.kind === 'net'); globalThis.fetch = real;
});
const reply = (content, x = {}) => JSON.stringify({ id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, finish_reason: x.finish || 'stop', message: { role: 'assistant', content, refusal: x.refusal || null } }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } });
const web = fn => { const sent = []; globalThis.fetch = async (u, o) => { sent.push({ u: String(u), h: new Headers(o.headers), b: JSON.parse(o.body) }); const [status, body] = fn(sent.length); return new Response(body, { status, headers: { 'content-type': 'application/json', 'retry-after-ms': '1' } }); }; return sent; };
const { ai } = await import('../src/ai.js'); const { aiRow, saveKey, mark, publicAi } = await import('../src/aikey.js'); const { insert, one } = await import('../src/db.js'); const { mediaPath } = await import('../src/media.js');
const K = 'sk-test-key-000000000000abcd', id = insert('shops', { name: 's', slug: 's', created: 1, seen: 1 }), shop = { id, rules: '[]', market: 'US' }, ask = () => ai.translate(shop, { zh: '你好', original: 'x' });
test('没有密钥时不会发请求', async () => { const s = web(() => [200, reply('{}')]); await assert.rejects(ask(), /先接入 AI/); assert.equal(s.length, 0); });
test('ChatGPT：用卖家的密钥，强制格式，图片按接口要求发', async () => {
  saveKey(id, 'openai', K); fs.writeFileSync(mediaPath('t.jpg'), 'JPG'); let s = web(() => [200, reply('{"text":"Hi"}')]); assert.deepEqual(await ask(), { text: 'Hi' });
  assert.equal(s[0].u, 'https://api.openai.com/v1/chat/completions'); assert.equal(s[0].h.get('authorization'), 'Bearer ' + K); assert.equal(s[0].b.model, 'gpt-6.2-sol'); assert.equal(s[0].b.max_completion_tokens, 16000); assert.equal(one('SELECT output FROM usage WHERE shop_id=?', id).output, 2);
  s = web(() => [200, reply('{"posts":[]}')]); await ai.plan(shop, { products: [], media: [{ id: 1, product_id: 1, kind: 'image', thumb: 't.jpg' }], count: 6, results: [], recent: [] });
  assert.equal(s[0].b.messages[1].content[1].image_url.url, 'data:image/jpeg;base64,SlBH'); const f = s[0].b.response_format.json_schema; assert.equal(f.strict, true); const walk = o => { if (o?.type === 'object') { assert.equal(o.additionalProperties, false); assert.deepEqual([...o.required].sort(), Object.keys(o.properties).sort()); } if (o && typeof o === 'object') Object.values(o).forEach(walk); }; walk(f.schema);
});
test('DeepSeek：格式写进提示词，返回空白或缺字段会重试一次', async () => {
  saveKey(id, 'deepseek', K); let s = web(n => [200, reply(n === 1 ? '   ' : '{"text":"Hi"}')]); assert.deepEqual(await ask(), { text: 'Hi' }); assert.equal(s.length, 2); assert.equal(s[0].u, 'https://api.deepseek.com/chat/completions'); assert.equal(s[0].b.model, 'deepseek-flash'); assert.deepEqual(s[0].b.response_format, { type: 'json_object' }); assert.match(s[0].b.messages[0].content, /JSON/);
  s = web(() => [200, reply('{"wrong":1}')]); await assert.rejects(ask(), /没写好/); assert.equal(s.length, 2);
});
test('密钥无效、没余额会标出来；换新密钥后旧报错不影响', async () => {
  web(() => [401, '{"error":{"message":"bad key sk-test","code":"invalid_api_key"}}']); await assert.rejects(ask(), e => /无效/.test(e.message) && !e.message.includes('sk-')); assert.equal(aiRow(id).status, 'bad');
  web(() => [402, '{"error":{"message":"Insufficient Balance"}}']); await assert.rejects(ask(), /余额/); assert.equal(publicAi(id).status, 'quota');
  web(() => [200, reply('{"text":"Hi"}')]); await ask(); assert.equal(aiRow(id).status, 'ok');
  const old = aiRow(id).key; saveKey(id, 'openai', K); web(() => [429, '{"error":{"message":"q","code":"insufficient_quota","type":"insufficient_quota"}}']); await assert.rejects(ask(), /余额/); saveKey(id, 'openai', K); mark(id, old, 'bad', 'x'); assert.equal(aiRow(id).status, 'ok');
  web(() => [429, '{"error":{"message":"slow","code":"rate_limit_exceeded"}}']); await assert.rejects(ask(), /太忙/); assert.equal(aiRow(id).status, 'ok'); web(() => [200, reply(null, { refusal: 'no' })]); await assert.rejects(ask(), /拒绝/); globalThis.fetch = real;
});
test('运营者自己的接口：地址固定，按所选模型调用，只发通用参数，看不了图就只发文字', async () => {
  const { offers, modelFor } = await import('../src/aikey.js'); assert.deepEqual(offers().map(o => o.id), ['relay', 'deepseek', 'openai']); assert.deepEqual(offers()[0].models[1], { id: 'gpt-9', name: '高级版' });
  saveKey(id, 'relay', K, 'deepseek-flash'); let s = web(() => [200, reply('好的：\n```json\n{"text":"Hi"}\n```')]); assert.deepEqual(await ask(), { text: 'Hi' });
  assert.equal(s[0].u, 'https://ai.example.com/v1/chat/completions'); assert.equal(s[0].h.get('authorization'), 'Bearer ' + K); assert.deepEqual(Object.keys(s[0].b).sort(), ['max_tokens', 'messages', 'model']); assert.equal(s[0].b.model, 'deepseek-flash');
  assert.equal(publicAi(id).name, '我的 AI'); assert.equal(publicAi(id).model, '标准版'); assert.equal(modelFor('relay', '已下架'), 'deepseek-flash');
  saveKey(id, 'relay', K, 'gpt-9'); const go = () => ai.plan(shop, { products: [], media: [{ id: 1, product_id: 1, kind: 'image', thumb: 't.jpg' }], count: 6, results: [], recent: [] }), pic = r => r.b.messages[1].content.some(c => c.type === 'image_url');
  s = web(n => n === 1 ? [400, '{"error":{"message":"image not supported"}}'] : [200, reply('{"posts":[]}')]); await go(); assert.deepEqual(s.map(pic), [true, false]); assert.equal(s[0].b.max_completion_tokens, 8000); s = web(() => [200, reply('{"posts":[]}')]); await go(); assert.deepEqual(s.map(pic), [false]);
  web(() => [403, '{"error":{"message":"no money","code":"insufficient_user_quota"}}']); await assert.rejects(ask(), /我的 AI 账户余额不足/); assert.equal(publicAi(id).status, 'quota'); globalThis.fetch = real;
  const { execFileSync } = await import('node:child_process'), boot = env => { try { return execFileSync(process.execPath, ['-e', "import('./src/config.js').then(m => console.log(JSON.stringify(m.default.ai.relay)))"], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { return e.stderr; } };
  assert.match(boot({ AI_RELAY_URL: 'http://ai.example.com/v1' }), /https/); assert.match(boot({ AI_RELAY_MODELS: '' }), /AI_RELAY_MODELS/); assert.match(boot({ AI_RELAY_URL: '' }), /null/); assert.match(boot({ AI_RELAY_URL: 'http://oneapi:3000/v1/' }), /"http:\/\/oneapi:3000\/v1"/);
});
