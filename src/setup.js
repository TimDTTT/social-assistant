// 管理员在网页上开通平台。设置加密存在数据库里，优先于 .env；密钥存进去后不再发回浏览器
import dns from 'node:dns/promises';
import net from 'node:net';
import cfg, { makeRelay } from './config.js';
import { one, run } from './db.js';
import { checkUrl, isPublic } from './safefetch.js';
import { UserError, seal, unseal } from './util.js';

export const APPS = ['facebook', 'instagram', 'tiktok', 'youtube', 'x', 'google'];
const env = { ...Object.fromEntries(APPS.map(k => [k, cfg[k]])), relay: cfg.ai.relay, info: { company: cfg.company, contact: cfg.contact } };
const put = (k, v) => { if (k === 'relay') cfg.ai.relay = v || env.relay; else if (k === 'info') Object.assign(cfg, v || env.info); else cfg[k] = { ...env[k], ...v }; };
const saved = k => one('SELECT v FROM settings WHERE k=?', k);
for (const k of Object.keys(env)) { const r = saved(k); if (r) try { put(k, JSON.parse(unseal(r.v))); } catch { console.warn('这项设置读不出来（APP_SECRET 换过？），请在网页上重新填写', k); } }

const store = (k, v) => { run('INSERT OR REPLACE INTO settings(k,v,updated) VALUES(?,?,?)', k, seal(JSON.stringify(v)), Date.now()); put(k, v); };
export const clear = k => { run('DELETE FROM settings WHERE k=?', k); put(k, null); };

export const callback = k => `${cfg.appUrl}${k === 'google' ? '/login/google/callback' : `/auth/${k}/callback`}`;
/** 给管理员看的现状，不含任何密钥 */
export const summary = () => ({
  url: cfg.appUrl, company: cfg.company, contact: cfg.contact,
  relay: cfg.ai.relay && { ...cfg.ai.relay, web: !!saved('relay') },
  apps: Object.fromEntries(APPS.map(k => [k, { ready: !!(cfg[k].id && cfg[k].secret), hint: cfg[k].id.slice(-6), web: !!saved(k), callback: callback(k), linked: k === 'google' ? 0 : one("SELECT count(*) n FROM accounts WHERE platform=? AND status='ok'", k).n }])),
});

const BAD = '编号或密钥不对，请回到平台后台重新复制一遍';
const post = (url, form, headers) => fetch(url, { method: 'POST', body: new URLSearchParams(form), headers, signal: AbortSignal.timeout(15000), redirect: 'error' });
// 拿一个假的授权码去换：平台先核对编号和密钥，再看授权码，所以从报错能分辨哪里不对
const code = k => ({ grant_type: 'authorization_code', code: 'setup-check', redirect_uri: callback(k) });
const google = k => async ({ id, secret }) => { const d = await (await post('https://oauth2.googleapis.com/token', { ...code(k), client_id: id, client_secret: secret })).json(); return d.error === 'invalid_client' ? false : d.error === 'invalid_grant' || null; };
/** true 正确，false 肯定不对，null 看不出来 */
const probe = {
  async facebook({ id, secret }) { const d = await (await fetch(`https://graph.facebook.com/${cfg.graphVersion}/oauth/access_token?` + new URLSearchParams({ client_id: id, client_secret: secret, grant_type: 'client_credentials' }), { signal: AbortSignal.timeout(15000) })).json(); return d.access_token ? true : [1, 101].includes(d.error?.code) ? false : null; },
  async instagram({ id, secret }) { const d = await (await post('https://api.instagram.com/oauth/access_token', { ...code('instagram'), client_id: id, client_secret: secret })).json(), m = String(d.error_message || d.error?.message || ''); return /platform app|client.?id|client.?secret/i.test(m) ? false : /authorization code|matching code/i.test(m) || null; },
  async tiktok({ id, secret }) { const d = await (await post('https://open.tiktokapis.com/v2/oauth/token/', { client_key: id, client_secret: secret, grant_type: 'client_credentials' })).json(); return d.access_token ? true : /invalid_client|client_key|client_secret/i.test(`${d.error} ${d.error_description}`) ? false : null; },
  async x({ id, secret }) { const d = await (await post('https://api.x.com/2/oauth2/token', { ...code('x'), code_verifier: 'x'.repeat(43) }, { authorization: 'Basic ' + Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64') })).json(); return /invalid_client|unauthorized_client/.test(d.error) ? false : null; },
  youtube: google('youtube'), google: google('google'),
};
export async function saveApp(k, { id, secret, same }) {
  if (same) { const o = cfg[k === 'youtube' ? 'google' : 'youtube']; if (!['youtube', 'google'].includes(k) || !o.id || !o.secret) throw new UserError('没有可以沿用的密钥，请手动填写'); ({ id, secret } = o); }
  if (!id || !secret) throw new UserError('两个框都要填');
  if (!/^[\x21-\x7e]+$/.test(id + secret)) throw new UserError('里面有空格或中文，请重新复制');
  if (['facebook', 'instagram'].includes(k) && !/^\d{8,20}$/.test(id)) throw new UserError('编号应该是一串纯数字。是不是和密钥填反了？');
  if (k === 'instagram' && id === cfg.facebook.id) throw new UserError('这是 Facebook 的编号。Instagram 有自己单独的一组，在“API setup with Instagram login”页面最上面');
  if (['youtube', 'google'].includes(k) && !id.endsWith('.apps.googleusercontent.com')) throw new UserError('Client ID 应该以 .apps.googleusercontent.com 结尾，请检查是不是复制错了');
  let ok = null;
  if (!cfg.demo) try { ok = await probe[k]({ id, secret }); } catch (e) { console.warn('检查密钥时连不上平台', k, e.name); }
  if (ok === false) throw new UserError(BAD);
  store(k, { id, secret }); return { ok: 1, checked: ok === true };
}
export async function saveRelay(b) {
  let r; try { r = makeRelay(b); } catch { throw new UserError('接口地址或模型没填对，请检查一下'); }
  let u; try { u = checkUrl(r.url); } catch {}
  if (u?.protocol !== 'https:') throw new UserError('接口地址要以 https:// 开头，并且是公开的网址');
  if (!cfg.demo) {
    const ips = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true }).catch(() => []);
    if (!ips.length) throw new UserError('找不到这个网址，请检查有没有打错'); if (!ips.every(x => isPublic(x.address))) throw new UserError('接口地址必须是公开的网址');
    const res = await fetch(r.url + '/models', { signal: AbortSignal.timeout(15000), redirect: 'manual' }).catch(() => null);
    if (!res) throw new UserError('连不上这个接口，请确认它已经在运行');
    // 没带密钥，正常的接口会答 401 或直接列出模型，都是 JSON；答网页说明地址少了 /v1 之类
    if (res.status === 404 || !/json/.test(res.headers.get('content-type') || '')) throw new UserError('这个地址不像 AI 接口。一般以 /v1 结尾，例如 https://api.example.com/v1');
  }
  store('relay', r); return { ok: 1 };
}
export const saveInfo = b => { store('info', b); return { ok: 1 }; };
