import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import Database from 'better-sqlite3';
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-'));
// 先造一个旧版本的用户表，确认升级不丢数据
const old = new Database(path.join(DIR, 'app.db')); old.exec("CREATE TABLE shops(id INTEGER PRIMARY KEY, name TEXT NOT NULL, market TEXT NOT NULL DEFAULT 'US', rules TEXT NOT NULL DEFAULT '[]', slug TEXT UNIQUE NOT NULL, bio_ready INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, seen INTEGER NOT NULL); INSERT INTO shops(id,name,slug,created,seen) VALUES(99,'旧店','old',1,1); CREATE TABLE users(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, email TEXT UNIQUE NOT NULL, pass TEXT NOT NULL, created INTEGER NOT NULL); INSERT INTO users VALUES(99,99,'old@x.com','p',1)"); old.close();
Object.assign(process.env, { DEMO: '1', DATA_DIR: DIR, APP_URL: 'https://app.test', INVITE_CODE: 'abc', GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec' });
const { app } = await import('../src/server.js'); const { one, run } = await import('../src/db.js');
const client = () => { const jar = {}; return async (url, body) => { const r = await app.inject({ method: body === undefined ? 'GET' : 'POST', url, headers: { origin: 'https://app.test', cookie: Object.entries(jar).map(x => x.join('=')).join('; ') }, ...(body === undefined ? {} : { payload: body }) }); for (const c of r.cookies) if (c.value) jar[c.name] = c.value; else delete jar[c.name]; let d; try { d = r.json(); } catch {} return { code: r.statusCode, d, to: r.headers.location && decodeURIComponent(r.headers.location) }; }; };
let claims = {}, sent; globalThis.fetch = async (u, o) => { sent = { u, b: Object.fromEntries(o.body) }; return new Response(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` })); };
const google = async (c, over = {}, url) => { url ??= (await c('/login/google')).to; const q = new URL(url).searchParams; claims = { iss: 'https://accounts.google.com', aud: 'cid', exp: Date.now() / 1000 + 600, nonce: q.get('nonce'), sub: '111', email: 'g@x.com', email_verified: true, ...over }; const cb = '/login/google/callback?code=c&state=' + q.get('state'); return { ...(await c(cb)), cb, q }; };
const shop = { shop: 'G 店', market: 'US', invite: 'abc' };

test('旧数据库升级后数据还在', () => assert.equal(one('SELECT * FROM users WHERE id=99').google_sub, null));
test('第一次登录要填邀请码和店铺名，之后直接进', async () => {
  const a = client(), r = await google(a); assert.equal(r.to, '/'); assert.equal(sent.b.redirect_uri, 'https://app.test/login/google/callback'); assert.ok(sent.b.code_verifier.length >= 43); assert.equal(r.q.get('scope'), 'openid email');
  assert.equal((await a('/api/state')).code, 401); assert.equal((await a('/api/boot')).d.googleEmail, 'g@x.com');
  assert.match((await a('/api/signup-google', { ...shop, invite: 'no' })).d.error, /邀请码/); assert.equal((await a('/api/signup-google', shop)).code, 200); const s = (await a('/api/state')).d; assert.equal(s.email, 'g@x.com'); assert.equal(s.hasPass, false); assert.equal(s.google, true);
  const b = client(); await google(b); assert.equal((await b('/api/state')).d.shop.name, 'G 店');
  assert.match((await b('/api/login', { email: 'g@x.com', password: '' })).d.error, /不对/); assert.match((await b('/api/google/unbind', {})).d.error, /先设置一个密码/);
});
test('伪造、过期、重放和别的浏览器的登录都被拒', async () => {
  for (const x of [{ aud: 'other' }, { iss: 'https://evil.com' }, { exp: 1 }, { nonce: 'x' }, { sub: undefined }, { email_verified: false }]) { const c = client(), r = await google(c, x); assert.match(r.to, /fail/, JSON.stringify(x)); assert.equal((await c('/api/state')).code, 401); }
  const a = client(), r = await google(a); assert.match((await a(r.cb)).to, /超时/); const url = (await a('/login/google')).to; assert.match((await google(client(), {}, url)).to, /超时/);
});
test('同邮箱不自动合并，必须登录后绑定；一个 Google 只能绑一个店铺', async () => {
  const a = client(); await a('/api/signup', { ...shop, email: 'p@x.com', password: 'password1' });
  const b = client(), r = await google(b, { sub: '222', email: 'p@x.com' }); assert.match(r.to, /先用密码登录/); assert.equal((await b('/api/state')).code, 401);
  assert.match((await google(a, { sub: '111' }, (await a('/api/google/bind', {})).d.url)).to, /另一个店铺/);
  assert.match((await google(a, { sub: '222' }, (await a('/api/google/bind', {})).d.url)).to, /ok=/); await google(b, { sub: '222', email: 'p@x.com' }); assert.equal((await b('/api/state')).d.email, 'p@x.com');
  const u = (await a('/api/google/bind', {})).d.url; await a('/api/logout', {}); assert.match((await google(a, { sub: '333' }, u)).to, /请先登录/); assert.equal((await b('/api/google/unbind', {})).code, 200); assert.equal(one("SELECT google_sub g FROM users WHERE email='p@x.com'").g, null);
});
test('只用 Google 的卖家：可设置密码，删除店铺要输店铺名', async () => {
  const a = client(); await google(a); assert.match((await a('/api/delete-shop', { password: '' })).d.error, /店铺名/); assert.equal((await a('/api/password', { password: 'newpass12' })).code, 200); assert.match((await a('/api/password', { password: 'hijack123' })).d.error, /不对/); assert.match((await a('/api/delete-shop', { password: 'G 店' })).d.error, /密码不对/);
  run("UPDATE users SET pass='' WHERE google_sub='111'"); assert.equal((await a('/api/delete-shop', { password: 'G 店' })).code, 200); assert.equal(one("SELECT count(*) n FROM users WHERE google_sub='111'").n, 0); await app.close();
});
