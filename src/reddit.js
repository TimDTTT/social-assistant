// Reddit 发帖助手：只写草稿，由卖家自己去 Reddit 发。不连接 Reddit，也不要卖家的 Reddit 密码
import { ai } from './ai.js';
import { all, insert, one, run } from './db.js';
import { asBrief, own, shopOf, sourcesOf } from './core.js';
import { DAY, UserError, j, strayNumbers } from './util.js';

/** r/Camping、camping 或社区网址都认 */
export function community(s) {
  const m = /^(?:(?:https?:\/\/)?(?:[a-z]+\.)?reddit\.com)?\/?r\/([A-Za-z0-9]\w{1,20})(?:[/?#].*)?$/i.exec(s.trim()) || /^([A-Za-z0-9]\w{1,20})$/.exec(s.trim());
  if (!m) throw new UserError('社区名不对，例如 r/Camping，或直接粘贴社区网址');
  return m[1];
}
export function create(shopId, { product_id, community: c, rules, note }) {
  const p = own('products', shopId, product_id), name = community(c);
  if (rules.length < 2) throw new UserError('把社区规则粘贴进来，AI 才能判断能不能发');
  if (p.status !== 'ready' || !asBrief(p).facts.length) throw new UserError('先到“商品”里确认这个商品的卖点');
  if (one("SELECT count(*) n FROM reddit WHERE shop_id=? AND status<>'posted'", shopId).n >= 30) throw new UserError('没发的草稿太多了，先删掉一些');
  return insert('reddit', { shop_id: shopId, product_id: p.id, community: name, rules, note, created: Date.now() });
}
const lost = '草稿写到一半变了，请再试一次';
export async function write(shopId, id, instruction = '') {
  const d = own('reddit', shopId, id), prod = own('products', shopId, d.product_id), brief = asBrief(prod);
  const old = d.body ? { title: d.title, lines: j(d.body) } : null;
  const earlier = all("SELECT title FROM reddit WHERE shop_id=? AND id<>? AND title<>'' ORDER BY id DESC LIMIT 10", shopId, id).map(r => r.title);
  const src = [...sourcesOf(prod), d.note, instruction, d.community], input = { product: brief, community: d.community, rules: d.rules, note: d.note, earlier, old, instruction };
  const check = r => strayNumbers([r.title, ...r.lines.map(l => l.text)].join('\n'), src);
  let r = await ai.reddit(shopOf(shopId), input), stray = r.fit === 'no' ? [] : check(r);
  if (stray.length) { const again = await ai.reddit(shopOf(shopId), { ...input, fix: stray.join(', ') }), s = again.fit === 'no' ? [] : check(again); if (s.length < stray.length) { r = again; stray = s; } }
  const no = r.fit === 'no', lines = no ? [] : r.lines.slice(0, 12);
  if (!no && (!lines.length || !r.title.trim())) throw new UserError('AI 这次没写好，请再试一次', 503);
  const warn = [stray.length ? `“${stray.join('、')}”在商品资料里找不到依据，请核对。` : '', !no && !lines[r.disclosure_line] ? '这篇没写明你是卖家，点“修改”让 AI 补上。' : ''].join('') || null;
  const ok = run("UPDATE reddit SET status='ready',error=NULL,fit=?,reason=?,tips=?,title=?,title_zh=?,body=?,mod=?,warn=?,updated=? WHERE id=? AND status='writing'",
    r.fit, r.reason.slice(0, 300), JSON.stringify(r.tips.slice(0, 5).map(t => t.slice(0, 200))), no ? '' : r.title.replace(/\s+/g, ' ').trim().slice(0, 300), no ? '' : r.title_zh.slice(0, 300), JSON.stringify(lines), r.fit === 'ask' && r.mod_message ? JSON.stringify(r.mod_message) : null, warn, Date.now(), id).changes;
  if (!ok) throw new UserError(lost);
}
/** 重新写或修改：先占住，避免同时写两次 */
export function claim(shopId, id) {
  own('reddit', shopId, id);
  if (!run("UPDATE reddit SET status='writing',error=NULL WHERE id=? AND status IN('ready','failed')", id).changes) throw new UserError('这篇现在不能改，请刷新页面');
}
/** 没写成：有旧稿就退回旧稿 */
export const failed = (id, msg) => run("UPDATE reddit SET status=CASE WHEN body IS NULL THEN 'failed' ELSE 'ready' END, error=? WHERE id=? AND status='writing'", msg, id);
export function posted(shopId, id, url) {
  own('reddit', shopId, id); let u; try { u = new URL(url); } catch {}
  const ok = u?.protocol === 'https:' && (u.hostname === 'redd.it' || (/^([a-z]+\.)?reddit\.com$/.test(u.hostname) && /^\/(r|user)\/[^/]+\/(comments|s)\/\w+/.test(u.pathname)));
  if (!ok) throw new UserError('这不像 Reddit 帖子的链接。打开你的帖子，点“分享”里的“复制链接”');
  if (!run("UPDATE reddit SET status='posted',url=?,posted_at=? WHERE id=? AND status='ready'", u.origin + u.pathname, Date.now(), id).changes) throw new UserError('这篇的状态已经变了，请刷新页面');
}
export function drop(shopId, id) { own('reddit', shopId, id); run('DELETE FROM reddit WHERE id=?', id); }
export const list = shopId => ({
  week: one("SELECT count(*) n FROM reddit WHERE shop_id=? AND status='posted' AND posted_at>?", shopId, Date.now() - 7 * DAY).n,
  items: all("SELECT id,product_id,community,rules,note,status,error,fit,reason,tips,title,title_zh,body,mod,warn,url,posted_at FROM reddit WHERE shop_id=? ORDER BY status='posted', id DESC LIMIT 60", shopId).map(d => ({ ...d, tips: j(d.tips || '[]'), body: j(d.body || '[]'), mod: d.mod ? j(d.mod) : null })),
});
