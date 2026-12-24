// 每家店接自己的 AI。密钥加密存放，任何接口都不会把它发回浏览器
import cfg from './config.js';
import { one, run } from './db.js';
import { UserError, seal, unseal } from './util.js';

export const PROVIDERS = { deepseek: 'DeepSeek', openai: 'ChatGPT' };
export const aiRow = shopId => one('SELECT * FROM ai_keys WHERE shop_id=?', shopId);
export const aiReady = shopId => aiRow(shopId)?.status === 'ok';
export function requireAi(shopId) {
  const r = aiRow(shopId); if (!r) throw new UserError('先接入 AI，在“设置”里选择 DeepSeek 或 ChatGPT');
  return r;
}
export const openKey = r => ({ provider: r.provider, key: unseal(r.key), sealed: r.key });
export const publicAi = shopId => { const r = aiRow(shopId); return r ? { provider: r.provider, name: PROVIDERS[r.provider], hint: r.hint, status: r.status, error: r.error } : null; };
export function saveKey(shopId, provider, key) {
  if (cfg.demo) key = '演示模式不保存密钥';
  run("INSERT OR REPLACE INTO ai_keys(shop_id,provider,key,hint,status,error,updated) VALUES(?,?,?,?,'ok',NULL,?)", shopId, provider, seal(key), cfg.demo ? '演示' : key.slice(-4), Date.now());
}
/** 只更新这次用的那把密钥，避免旧请求的报错盖掉刚换的新密钥 */
export const mark = (shopId, sealed, status, error = null) => run('UPDATE ai_keys SET status=?,error=? WHERE shop_id=? AND key=? AND status<>?', status, error, shopId, sealed, status);
export const dropKey = shopId => run('DELETE FROM ai_keys WHERE shop_id=?', shopId);
