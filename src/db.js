import path from 'node:path';
import Database from 'better-sqlite3';
import cfg from './config.js';

export const db = new Database(path.join(cfg.dataDir, 'app.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
// 时间一律存 UTC 毫秒；所有业务表都带 shop_id，查询必须带上它
db.exec(`
CREATE TABLE IF NOT EXISTS shops(id INTEGER PRIMARY KEY, name TEXT NOT NULL, market TEXT NOT NULL DEFAULT 'US', rules TEXT NOT NULL DEFAULT '[]', slug TEXT UNIQUE NOT NULL, bio_ready INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, email TEXT UNIQUE NOT NULL, pass TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_states(state TEXT PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, session TEXT NOT NULL, platform TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS google_flows(id TEXT PRIMARY KEY, state TEXT, nonce TEXT, verifier TEXT, bind_user INTEGER REFERENCES users(id) ON DELETE CASCADE, bind_session TEXT, sub TEXT, email TEXT, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pending_pages(shop_id INTEGER PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE, data TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, platform TEXT NOT NULL, ext_id TEXT NOT NULL, name TEXT NOT NULL, token TEXT NOT NULL, refresh TEXT, expires INTEGER, status TEXT NOT NULL DEFAULT 'ok', created INTEGER NOT NULL, UNIQUE(shop_id, platform));
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, name TEXT NOT NULL, name_local TEXT NOT NULL DEFAULT '', price TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'reading', error TEXT, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS facts(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, zh TEXT NOT NULL, question TEXT, why TEXT, status TEXT NOT NULL DEFAULT 'pending');
CREATE TABLE IF NOT EXISTS media(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, kind TEXT NOT NULL, file TEXT NOT NULL, thumb TEXT NOT NULL, width INTEGER, height INTEGER, duration REAL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, topic TEXT NOT NULL, title TEXT NOT NULL, why TEXT NOT NULL, lines TEXT NOT NULL, tags TEXT NOT NULL, media TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', at INTEGER NOT NULL, rev INTEGER NOT NULL DEFAULT 1, warn TEXT, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS targets(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, platform TEXT NOT NULL, caption TEXT NOT NULL, options TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending', ref TEXT NOT NULL DEFAULT '{}', committing INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, error TEXT, remote_id TEXT, permalink TEXT, published_at INTEGER, account_ext TEXT, views INTEGER, likes INTEGER, comments INTEGER, shares INTEGER, metrics_at INTEGER, comments_at INTEGER, UNIQUE(post_id, platform));
CREATE INDEX IF NOT EXISTS targets_due ON targets(status, next_at);
CREATE TABLE IF NOT EXISTS links(code TEXT PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE, source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clicks(id INTEGER PRIMARY KEY, code TEXT NOT NULL REFERENCES links(code) ON DELETE CASCADE, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, target_id INTEGER NOT NULL REFERENCES targets(id) ON DELETE CASCADE, remote_id TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, zh TEXT, kind TEXT, source TEXT, replies TEXT, status TEXT NOT NULL DEFAULT 'new', reply TEXT, error TEXT, UNIQUE(target_id, remote_id));
CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, kind TEXT NOT NULL, ref INTEGER, status TEXT NOT NULL DEFAULT 'running', error TEXT, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reddit(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, community TEXT NOT NULL, rules TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'writing', error TEXT, fit TEXT, reason TEXT, tips TEXT, title TEXT NOT NULL DEFAULT '', title_zh TEXT NOT NULL DEFAULT '', body TEXT, mod TEXT, warn TEXT, url TEXT, posted_at INTEGER, created INTEGER NOT NULL, updated INTEGER);
CREATE TABLE IF NOT EXISTS ai_keys(shop_id INTEGER PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE, provider TEXT NOT NULL, key TEXT NOT NULL, hint TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ok', error TEXT, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS usage(shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE, day TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(shop_id, day));
`);

// 旧版本升级：给用户表补上 Google 账号编号
if (!db.pragma('table_info(users)').some(c => c.name === 'google_sub')) db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub)');

// 管理员：第一个注册的人。旧版本升级时，补给最早的账号
if (!db.pragma('table_info(users)').some(c => c.name === 'admin')) db.exec('ALTER TABLE users ADD COLUMN admin INTEGER NOT NULL DEFAULT 0; UPDATE users SET admin=1 WHERE id=(SELECT min(id) FROM users)');

for (const [k, t] of [['cursor', 'TEXT'], ['polled_at', 'INTEGER']]) if (!db.pragma('table_info(accounts)').some(c => c.name === k)) db.exec(`ALTER TABLE accounts ADD COLUMN ${k} ${t}`);

if (!db.pragma('table_info(ai_keys)').some(c => c.name === 'model')) db.exec('ALTER TABLE ai_keys ADD COLUMN model TEXT');
// 各平台单独写的版本：{ 平台: { title, title_zh, lines, tags } }；没有的平台用 lines 这份通用版
if (!db.pragma('table_info(posts)').some(c => c.name === 'versions')) db.exec("ALTER TABLE posts ADD COLUMN versions TEXT NOT NULL DEFAULT '{}'");

const cache = new Map();
const st = sql => { let s = cache.get(sql); if (!s) cache.set(sql, s = db.prepare(sql)); return s; };
export const one = (sql, ...a) => st(sql).get(...a);
export const all = (sql, ...a) => st(sql).all(...a);
export const run = (sql, ...a) => st(sql).run(...a);
export const tx = fn => db.transaction(fn)();
export const insert = (table, row) => {
  const k = Object.keys(row);
  return Number(run(`INSERT INTO ${table}(${k.join(',')}) VALUES(${k.map(() => '?').join(',')})`, ...Object.values(row)).lastInsertRowid);
};
