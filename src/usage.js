import cfg from './config.js';
import { one, run } from './db.js';
import { requireAi } from './aikey.js';
import { UserError } from './util.js';

export const today = () => new Date().toISOString().slice(0, 10);
export function charge(shopId) {
  requireAi(shopId);
  const u = one('SELECT calls FROM usage WHERE shop_id=? AND day=?', shopId, today());
  if ((u?.calls || 0) >= cfg.ai.daily) throw new UserError('今天的 AI 使用次数到上限了，明天会自动恢复', 429);
  run('INSERT INTO usage(shop_id,day,calls) VALUES(?,?,1) ON CONFLICT DO UPDATE SET calls=calls+1', shopId, today());
}

