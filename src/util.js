import crypto from 'node:crypto';
import { promisify } from 'node:util';
import cfg from './config.js';

export const DAY = 864e5, HOUR = 36e5, MIN = 6e4;
export const rid = (n = 16) => crypto.randomBytes(n).toString('base64url').replace(/[-_]/g, 'x');
export const sha = s => crypto.createHash('sha256').update(s).digest('hex');

/** 给用户看的错误：文字会直接显示在界面上 */
export class UserError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

const key = crypto.createHash('sha256').update('token:' + cfg.secret).digest();
export function seal(s) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(s, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unseal(s) {
  const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

const scrypt = promisify(crypto.scrypt);
export async function hashPass(p) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + (await scrypt(p, salt, 32)).toString('hex');
}
export async function checkPass(p, stored) {
  const [salt, h] = (stored || '00:' + '00'.repeat(32)).split(':');
  return crypto.timingSafeEqual(await scrypt(p, Buffer.from(salt, 'hex'), 32), Buffer.from(h, 'hex')) && !!stored;
}

export const MARKETS = {
  US: { zh: '美国', tz: 'America/New_York', lang: 'American English' },
  GB: { zh: '英国', tz: 'Europe/London', lang: 'British English' },
  CA: { zh: '加拿大', tz: 'America/Toronto', lang: 'Canadian English' },
  AU: { zh: '澳大利亚', tz: 'Australia/Sydney', lang: 'Australian English' },
  DE: { zh: '德国', tz: 'Europe/Berlin', lang: 'German' },
  FR: { zh: '法国', tz: 'Europe/Paris', lang: 'French' },
  ES: { zh: '西班牙', tz: 'Europe/Madrid', lang: 'Spanish' },
  IT: { zh: '意大利', tz: 'Europe/Rome', lang: 'Italian' },
  JP: { zh: '日本', tz: 'Asia/Tokyo', lang: 'Japanese' },
};

const parts = (t, tz) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(t).map(p => [p.type, +p.value]));
/** 某时区的当地时间 → UTC 毫秒（自动处理夏令时） */
export function zoned(tz, y, m, d, h, min = 0) {
  const want = Date.UTC(y, m - 1, d, h, min);
  let t = want;
  for (let i = 0; i < 2; i++) { const p = parts(t, tz); t += want - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute); }
  return t;
}
/** 某时区下一个零点 */
export const nextDay = (tz, now = Date.now()) => { const p = parts(now, tz); return zoned(tz, p.year, p.month, p.day + 1, 0); };
/** 从明天起 7 天里的 6 个发布时间，跳过已占用的日子 */
const HOURS = [18, 19, 12, 19, 12, 18, 10]; // 周日..周六
export function slots(tz, n, taken = [], now = Date.now()) {
  const day = t => { const p = parts(t, tz); return `${p.year}-${p.month}-${p.day}`; };
  const used = new Set(taken.map(day)), out = [], p = parts(now, tz);
  for (let i = 1; out.length < n && i < 60; i++) {
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day + i));
    const t = zoned(tz, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), HOURS[d.getUTCDay()]);
    if (!used.has(day(t))) out.push(t);
  }
  return out;
}

/** 找出文案里没有出处的数字，防止 AI 编参数 */
export function strayNumbers(text, sources) {
  const nums = s => (String(s).match(/\d+(?:[.,]\d+)*/g) || []).map(x => String(parseFloat(x.replace(/,(?=\d{3}\b)/g, '').replace(',', '.'))));
  const ok = new Set(sources.flatMap(nums));
  return [...new Set(nums(text).filter(n => !ok.has(n)))];
}
export const j = s => JSON.parse(s);
