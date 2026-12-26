import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const e = process.env;
const demo = e.DEMO === '1';
const dataDir = path.resolve(e.DATA_DIR || './data');
fs.mkdirSync(path.join(dataDir, 'media'), { recursive: true });
fs.mkdirSync(path.join(dataDir, 'verify'), { recursive: true });

function secret() {
  if (e.APP_SECRET) {
    if (e.APP_SECRET.length < 32) throw new Error('APP_SECRET 至少要 32 个字符');
    return e.APP_SECRET;
  }
  if (!demo) throw new Error('缺少 APP_SECRET，请参考 .env.example');
  const f = path.join(dataDir, 'demo-secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8');
}

const port = Number(e.PORT || 3000);
const cfg = {
  demo, dataDir, port,
  host: e.HOST || '0.0.0.0',
  appUrl: (e.APP_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  secret: secret(),
  inviteCode: e.INVITE_CODE || '',
  contact: e.CONTACT_EMAIL || '',
  company: e.COMPANY_NAME || '社媒助理',
  ai: { models: { openai: e.OPENAI_MODEL || 'gpt-6.2-sol', deepseek: e.DEEPSEEK_MODEL || 'deepseek-flash' }, daily: Number(e.AI_DAILY_LIMIT || 80) },
  graphVersion: e.GRAPH_VERSION || 'v25.0',
  google: { id: e.GOOGLE_CLIENT_ID || '', secret: e.GOOGLE_CLIENT_SECRET || '' },
  facebook: { id: e.META_APP_ID || '', secret: e.META_APP_SECRET || '' },
  instagram: { id: e.INSTAGRAM_APP_ID || '', secret: e.INSTAGRAM_APP_SECRET || '' },
  tiktok: { id: e.TIKTOK_CLIENT_KEY || '', secret: e.TIKTOK_CLIENT_SECRET || '' },
  youtube: { id: e.YOUTUBE_CLIENT_ID || '', secret: e.YOUTUBE_CLIENT_SECRET || '' },
  x: { id: e.X_CLIENT_ID || '', secret: e.X_CLIENT_SECRET || '', links: e.X_LINKS === '1' },
};
if (!demo) {
  if (!cfg.inviteCode) throw new Error('缺少 INVITE_CODE：没有邀请码，任何人都能注册并占用你的服务器');
  if (!/^https:\/\//.test(cfg.appUrl)) throw new Error('APP_URL 必须是 https:// 开头的正式网址，各平台都要求');
}
export default cfg;
