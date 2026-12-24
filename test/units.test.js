import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'su-')), APP_URL: 'https://app.example.com', APP_SECRET: 'x'.repeat(40), INVITE_CODE: 'i', TIKTOK_CLIENT_KEY: 'k', TIKTOK_CLIENT_SECRET: 's' });
const { slots, strayNumbers, zoned, seal, unseal } = await import('../src/util.js'); const { isPublic, checkUrl, safeFetch } = await import('../src/safefetch.js'); const { platforms } = await import('../src/platforms.js');
const real = globalThis.fetch; let log = [];
const mock = fn => { log = []; globalThis.fetch = async (u, o) => { u = new URL(u); const body = o.body instanceof URLSearchParams ? Object.fromEntries(o.body) : typeof o.body === 'string' ? JSON.parse(o.body) : o.body; log.push({ u, o, body }); const r = fn(u, body, o); return new Response(typeof r[1] === 'string' ? r[1] : JSON.stringify(r[1]), { status: r[0] }); }; };
const ctx = (x = {}) => { const ref = x.ref || {}, ev = []; return { caption: 'Hello', media: [{ kind: 'image', file: 'a.jpg' }], options: {}, token: 'T', ext: '9', ref, ev, save: o => { Object.assign(ref, o); ev.push('save'); }, commit: () => ev.push('commit'), ...x, ref }; };

test('当地时间换算，含夏令时；发布日不重复', () => {
  assert.equal(new Date(zoned('America/New_York', 2026, 7, 1, 19)).toISOString(), '2026-07-01T23:00:00.000Z'); assert.equal(new Date(zoned('America/New_York', 2026, 12, 1, 19)).toISOString(), '2026-12-02T00:00:00.000Z'); assert.equal(new Date(zoned('America/New_York', 2026, 3, 8, 18)).toISOString(), '2026-03-08T22:00:00.000Z');
  const s = slots('Asia/Tokyo', 6, [], Date.UTC(2026, 11, 24)); assert.equal(s.length, 6); assert.ok(s.every((t, i) => !i || t > s[i - 1])); assert.ok(!slots('Asia/Tokyo', 6, [s[0]], Date.UTC(2026, 11, 24)).includes(s[0]));
});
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
