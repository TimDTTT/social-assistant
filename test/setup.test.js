import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-'));
// 旧版本的用户表没有 admin：升级后最早的账号是管理员
{ const d = new Database(path.join(dir, 'app.db')); d.exec("CREATE TABLE shops(id INTEGER PRIMARY KEY, name TEXT NOT NULL, market TEXT NOT NULL DEFAULT 'US', rules TEXT NOT NULL DEFAULT '[]', slug TEXT UNIQUE NOT NULL, bio_ready INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, seen INTEGER NOT NULL); CREATE TABLE users(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, email TEXT UNIQUE NOT NULL, pass TEXT NOT NULL, created INTEGER NOT NULL); INSERT INTO shops(id,name,slug,created,seen) VALUES(1,'老店','a',1,1),(2,'二店','b',1,1); INSERT INTO users VALUES(1,1,'old@x.com','',1),(2,2,'two@x.com','',1)"); d.close(); }
const env = { DEMO: '', DATA_DIR: dir, APP_URL: 'https://app.example.com', APP_SECRET: 'x'.repeat(40), INVITE_CODE: 'abc', X_CLIENT_ID: 'envx', X_CLIENT_SECRET: 'envs', X_LINKS: '1' };
Object.assign(process.env, env);
const { app } = await import('../src/server.js'); const { one, insert } = await import('../src/db.js'); const { sha } = await import('../src/util.js'); const cfg = (await import('../src/config.js')).default;
const as = id => { insert('sessions', { token: sha('t' + id), user_id: id, expires: Date.now() + 1e7 }); return async (url, body, h = {}) => { const r = await app.inject({ method: body === undefined ? 'GET' : 'POST', url, headers: { origin: env.APP_URL, cookie: '__Host-sid=t' + id, ...h }, ...(body === undefined ? {} : { payload: body }) }); let d; try { d = r.json(); } catch {} return { code: r.statusCode, d, text: r.body, h: r.headers }; }; };
const boss = as(1), seller = as(2), real = globalThis.fetch;
const web = (d, status = 400) => { const sent = []; globalThis.fetch = async (u, o = {}) => { sent.push({ u: String(u), b: String(o.body || '') }); return new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } }); }; return sent; };
const S = 'secret-value-9876543210';

test('只有管理员能看到和修改开通设置', async () => {
  assert.equal(one('SELECT group_concat(admin) a FROM (SELECT admin FROM users ORDER BY id)').a, '1,0');
  assert.ok((await boss('/api/state')).d.setup); assert.equal((await seller('/api/state')).d.setup, null);
  const s = web({ access_token: 'x' }, 200); for (const u of ['facebook', 'info', 'relay', 'facebook/clear', 'tiktok-file']) assert.equal((await seller('/api/setup/' + u, { id: '1234567890', secret: S })).code, 403, u); assert.equal(s.length, 0);
  assert.equal((await boss('/api/setup/facebook', { id: '1', secret: '2' }, { origin: 'https://evil.com' })).code, 403);
});
test('填对就开通，马上生效，密钥加密且不外泄', async () => {
  assert.match((await seller('/auth/facebook')).h.location, /fail=/);
  let s = web({ error: { code: 101 } }); assert.match((await boss('/api/setup/facebook', { id: '1234567890', secret: S })).d.error, /不对/); assert.equal(cfg.facebook.id, '');
  s = web({ access_token: 'x' }, 200); assert.match((await boss('/api/setup/facebook', { id: S, secret: '1234567890' })).d.error, /填反/); assert.equal(s.length, 0);
  assert.deepEqual((await boss('/api/setup/facebook', { id: ' 1234567890 ', secret: S })).d, { ok: 1, checked: true });
  assert.match((await seller('/auth/facebook')).h.location, /^https:\/\/www\.facebook\.com.*client_id=1234567890/);
  const r = await boss('/api/state'); assert.ok(!r.text.includes(S)); assert.equal(r.d.setup.apps.facebook.ready, true); assert.equal(r.d.setup.apps.facebook.callback, 'https://app.example.com/auth/facebook/callback'); assert.ok(!one("SELECT v FROM settings WHERE k='facebook'").v.includes(S));
  assert.match((await boss('/api/setup/instagram', { id: '1234567890', secret: S })).d.error, /Facebook 的编号/);
});
test('各平台按真实报错判断对错，连不上时照样保存', async () => {
  const G = '1-a.apps.googleusercontent.com', go = async (k, id, d) => { web(d); return (await boss('/api/setup/' + k, { id, secret: S })).d; };
  assert.match((await go('youtube', 'abc', {})).error, /apps\.googleusercontent/); assert.match((await go('youtube', G, { error: 'invalid_client' })).error, /不对/); assert.equal((await go('youtube', G, { error: 'invalid_grant' })).checked, true);
  assert.match((await go('instagram', '9876543210', { error_type: 'OAuthException', code: 400, error_message: 'Invalid platform app' })).error, /不对/); assert.equal((await go('instagram', '9876543210', { error_message: 'Invalid authorization code' })).checked, true);
  assert.match((await go('tiktok', 'aw1', { error: 'invalid_client', error_description: 'Client key or secret is incorrect.' })).error, /不对/); assert.match((await go('x', 'x1', { error: 'invalid_client' })).error, /不对/); assert.equal((await go('x', 'x1', { error: 'invalid_request' })).checked, false);
  assert.deepEqual(cfg.x, { id: 'x1', secret: S, links: true }); await boss('/api/setup/x/clear', {}); assert.equal(cfg.x.id, 'envx');
  const s = web({ error: 'invalid_grant' }); assert.equal((await boss('/api/setup/google', { same: true })).code, 200); assert.match(s[0].b, /login%2Fgoogle%2Fcallback/); assert.equal((await boss('/api/boot')).d.google, true);
  globalThis.fetch = async () => { throw new Error('x'); }; assert.equal((await boss('/api/setup/tiktok', { id: 'aw1', secret: S })).d.checked, false); assert.equal(cfg.tiktok.id, 'aw1');
});
test('自己的 AI 接口：只收公开的 https 地址，存好后卖家马上能选', async () => {
  const b = { url: 'https://1.1.1.1/v1', name: '小店 AI', page: '', models: [{ name: '标准版', id: 'm1' }, { name: '', id: '' }] }, go = x => boss('/api/setup/relay', { ...b, ...x }); web({ data: [] }, 200);
  for (const url of ['http://1.1.1.1/v1', 'https://127.0.0.1/v1', 'https://169.254.169.254/v1', 'https://localhost/v1', 'abc']) assert.equal((await go({ url })).code, 400, url); assert.equal((await go({ models: [] })).code, 400); assert.equal((await go({ page: 'javascript:alert(1)' })).code, 400);
  globalThis.fetch = async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }); assert.match((await go({})).d.error, /\/v1/);
  web({ error: 'no key' }, 401); assert.equal((await go({})).code, 200); assert.equal((await seller('/api/state')).d.aiOffers[0].name, '小店 AI');
});
test('公司信息、TikTok 验证文件，重启后设置还在', async () => {
  assert.equal((await boss('/api/setup/info', { company: '新<公司>', contact: 'hi@example.com' })).code, 200); const p = (await boss('/privacy')).text; assert.ok(p.includes('hi@example.com') && !p.includes('新<公司>') && p.includes('小店 AI'));
  const up = (name, text) => boss('/api/setup/tiktok-file', `--B\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--B--\r\n`, { 'content-type': 'multipart/form-data; boundary=B' });
  for (const n of ['a.txt', '../tiktokA.txt.html', 'tiktok.html']) assert.equal((await up(n, 'x')).code, 400, n); assert.equal((await up('tiktokAbc123.txt', 'tiktok-developers-site-verification=abc')).code, 200);
  for (const u of ['/tiktokAbc123.txt', '/m/tiktokAbc123.txt']) assert.equal((await boss(u)).text, 'tiktok-developers-site-verification=abc', u);
  const out = execFileSync(process.execPath, ['-e', "import('./src/setup.js').then(async m => { const c = (await import('./src/config.js')).default; console.log(c.facebook.id, c.ai.relay.name, c.company); process.exit(0); })"], { env: { ...process.env, ...env }, encoding: 'utf8' }); assert.equal(out.trim(), '1234567890 小店 AI 新<公司>');
  const cli = execFileSync(process.execPath, ['src/cli.js', 'make-admin', 'two@x.com'], { env: { ...process.env, ...env }, encoding: 'utf8' }); assert.match(cli, /已设为管理员/); assert.equal((await boss('/api/setup/info', { company: 'x', contact: '' })).code, 403); assert.ok((await seller('/api/state')).d.setup);
  globalThis.fetch = real;
});
