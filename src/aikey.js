// 每家店接自己的 AI。密钥加密存放，任何接口都不会把它发回浏览器
import cfg from './config.js';
import { one, run } from './db.js';
import { UserError, seal, unseal } from './util.js';

const R = () => cfg.ai.relay; // 管理员随时可能在网页上改，每次现取
export const providers = () => ({ ...(R() ? { relay: R().name } : {}), deepseek: 'DeepSeek', openai: 'ChatGPT' });
/** 卖家能选的几家；运营者可以只留自己的接口 */
export const offers = () => Object.entries(providers()).filter(([k]) => k === 'relay' || !R()?.only).map(([id, name]) => ({ id, name, ...(id === 'relay' ? { page: R().page, models: R().models, company: cfg.company } : {}) }));
/** 这把密钥该用哪个模型；运营者下架了旧模型就用第一个 */
export const modelFor = (provider, model) => provider === 'relay' ? (R().models.find(m => m.id === model) || R().models[0]).id : cfg.ai.models[provider];
export const aiRow = shopId => one('SELECT * FROM ai_keys WHERE shop_id=?', shopId);
export const aiReady = shopId => { const r = aiRow(shopId); return r?.status === 'ok' && !!providers()[r.provider]; };
export function requireAi(shopId) {
  const r = aiRow(shopId); if (!r) throw new UserError('先接入 AI，到“设置”里接入');
  if (!providers()[r.provider]) throw new UserError('原来的 AI 接口已停用，请到“设置”里重新接入');
  return r;
}
export const openKey = r => ({ provider: r.provider, key: unseal(r.key), sealed: r.key, model: r.model });
export const publicAi = shopId => { const r = aiRow(shopId); if (!r) return null; const on = !!providers()[r.provider]; return { provider: r.provider, name: providers()[r.provider] || 'AI', model: r.provider === 'relay' && on ? R().models.find(m => m.id === modelFor('relay', r.model)).name : null, hint: r.hint, status: on ? r.status : 'bad', error: on ? r.error : '原来的 AI 接口已停用，请重新接入' }; };
export function saveKey(shopId, provider, key, model = null) {
  if (cfg.demo) key = '演示模式不保存密钥';
  run("INSERT OR REPLACE INTO ai_keys(shop_id,provider,key,hint,status,error,updated,model) VALUES(?,?,?,?,'ok',NULL,?,?)", shopId, provider, seal(key), cfg.demo ? '演示' : key.slice(-4), Date.now(), model);
}
/** 只更新这次用的那把密钥，避免旧请求的报错盖掉刚换的新密钥 */
export const mark = (shopId, sealed, status, error = null) => run('UPDATE ai_keys SET status=?,error=? WHERE shop_id=? AND key=? AND status<>?', status, error, shopId, sealed, status);
export const dropKey = shopId => run('DELETE FROM ai_keys WHERE shop_id=?', shopId);
