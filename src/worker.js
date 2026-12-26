// 定时任务：到点发布、收留言、收数据、自动写下一周
import { ai } from './ai.js';
import { aiReady } from './aikey.js';
import { account, creds, expire, plan, shopOf, startJob, usable } from './core.js';
import { all, one, run } from './db.js';
import { platforms, NAMES, traceable } from './platforms.js';
import { DAY, HOUR, MIN, UserError, j } from './util.js';

const CHECK = '没收到平台回应，可能已经发出。为避免重复发布，请到平台看一眼';
/** 服务重启后：确定没发出去的继续，不确定的交给卖家核对 */
export function recover() {
  run("UPDATE jobs SET status='failed', error='服务重启过，请再试一次' WHERE status='running'");
  run("UPDATE reddit SET status=CASE WHEN body IS NULL THEN 'failed' ELSE 'ready' END, error='服务重启过，请再试一次' WHERE status='writing'");
  run("UPDATE products SET status='failed', name='没读成功', error='服务重启过，请再试一次' WHERE status='reading'");
  run("UPDATE inbox SET status='check', error=? WHERE status='sending'", CHECK);
  for (const t of all("SELECT * FROM targets WHERE status='working'")) {
    const polling = traceable(t.platform, j(t.ref));
    if (t.committing && !polling) run("UPDATE targets SET status='check', error=? WHERE id=?", CHECK, t.id);
    else run("UPDATE targets SET status='pending', committing=0 WHERE id=?", t.id);
  }
}

export async function publishOne(t) {
  if (!run("UPDATE targets SET status='working' WHERE id=? AND status='pending'", t.id).changes) return;
  const ref = j(t.ref), fail = m => run("UPDATE targets SET status='failed', committing=0, error=? WHERE id=?", m, t.id);
  const post = one('SELECT * FROM posts WHERE id=?', t.post_id);
  if (!Object.keys(ref).length && post.at < Date.now() - 6 * HOUR && !t.tries) return fail('错过了原定时间，没有自动补发');
  const a = account(t.shop_id, t.platform);
  if (!a || a.status !== 'ok') return fail(`${NAMES[t.platform]} 还没连接好，连上后点“重新发送”`);
  let committing = 0;
  const save = o => { Object.assign(ref, o); committing = 0; run('UPDATE targets SET ref=?, committing=0 WHERE id=?', JSON.stringify(ref), t.id); };
  const commit = () => { committing = 1; run('UPDATE targets SET committing=1 WHERE id=?', t.id); };
  try {
    const media = j(post.media).map(i => one('SELECT * FROM media WHERE id=? AND shop_id=?', i, t.shop_id));
    if (media.some(m => !m)) return fail('配图已经不在了，请换一张');
    const r = await platforms[t.platform].advance({ ...(await creds(a)), caption: t.caption, media, options: j(t.options), ref, save, commit });
    if (r.done) run("UPDATE targets SET status='published', committing=0, error=NULL, remote_id=?, permalink=?, published_at=?, account_ext=? WHERE id=?", r.id, r.url, Date.now(), a.ext_id, t.id);
    else if (Date.now() - post.at > DAY && t.tries > 200) run("UPDATE targets SET status='check', error=? WHERE id=?", '平台处理了很久还没有结果，请到平台看一眼', t.id);
    else run("UPDATE targets SET status='pending', committing=0, tries=tries+1, next_at=? WHERE id=?", Date.now() + r.wait * 1000, t.id);
  } catch (e) {
    if (e.kind) console.warn('发布未完成', t.id, t.platform, e.kind, e.detail); else console.error('发布出错', t.id, e);
    if (e.kind === 'auth') { expire(a); return fail(e.message); }
    if (e.kind === 'full') {
      if (e.until - post.at > 7 * DAY) return fail(`${e.message}，已经等了一周，不再自动发送`);
      return run("UPDATE targets SET status='pending', committing=0, tries=1, error=?, next_at=? WHERE id=?", e.message, e.until, t.id); // 顺延，不用卖家管
    }
    const polling = traceable(t.platform, ref);
    if (e.kind === 'unsure' || (polling && e.kind === 'net' && Date.now() - post.at > DAY)) return run("UPDATE targets SET status='check', error=? WHERE id=?", CHECK, t.id);
    if (committing && !polling && (!e.kind || e.kind === 'net')) return run("UPDATE targets SET status='check', error=? WHERE id=?", CHECK, t.id);
    if (e.kind === 'fatal' || !e.kind || (t.tries >= 5 && !polling)) return fail(e.kind ? e.message : '发布出错，请再试一次');
    run("UPDATE targets SET status='pending', committing=0, tries=tries+1, error=?, next_at=? WHERE id=?", e.message, Date.now() + Math.min(60, 2 ** Math.min(t.tries, 6)) * MIN, t.id);
  }
}
export async function publishDue() {
  const due = all("SELECT * FROM targets WHERE status='pending' AND next_at<=? ORDER BY next_at, (SELECT at FROM posts WHERE id=post_id) LIMIT 20", Date.now());
  for (let i = 0; i < due.length; i += 4) await Promise.all(due.slice(i, i + 4).map(publishOne));
}

const live = (t, a) => a && a.status === 'ok' && a.ext_id === t.account_ext;
const keep = (t, c) => run('INSERT OR IGNORE INTO inbox(shop_id,target_id,remote_id,author,text,at) VALUES(?,?,?,?,?,?)', t.shop_id, t.id, c.id, c.author.slice(0, 80), c.text.slice(0, 2000), c.at);
/** X 的回复按账号一次收，再对应到各条内容 */
async function pullX() {
  for (const a of all("SELECT * FROM accounts WHERE platform='x' AND status='ok' AND coalesce(polled_at,0)<? ORDER BY polled_at LIMIT 40", Date.now() - 10 * MIN)) {
    const ts = all("SELECT * FROM targets WHERE shop_id=? AND platform='x' AND status='published' AND account_ext=? AND remote_id IS NOT NULL AND published_at>?", a.shop_id, a.ext_id, Date.now() - 21 * DAY); if (!ts.length) continue;
    run('UPDATE accounts SET polled_at=? WHERE id=?', Date.now(), a.id);
    try {
      const r = await platforms.x.mentions({ ...(await creds(a)), since: a.cursor, from: Math.min(...ts.map(t => t.published_at)) - MIN, ids: ts.map(t => t.remote_id) });
      for (const c of r.list) { const t = ts.find(t => t.remote_id === c.post); if (t && c.text) keep(t, c); }
      if (r.newest) run('UPDATE accounts SET cursor=? WHERE id=?', r.newest, a.id);
    } catch (e) { if (e.kind === 'auth') expire(a); console.warn('收留言失败', 'x', a.id, e.kind, e.detail || e.message); }
  }
}
export async function pullComments() {
  const shops = new Set();
  for (const t of all("SELECT * FROM targets WHERE status='published' AND platform NOT IN('tiktok','x') AND remote_id IS NOT NULL AND published_at>? AND coalesce(comments_at,0)<?-(platform='youtube')*3000000 ORDER BY comments_at LIMIT 40", Date.now() - 21 * DAY, Date.now() - 10 * MIN)) {
    const a = account(t.shop_id, t.platform); if (!live(t, a)) continue;
    run('UPDATE targets SET comments_at=? WHERE id=?', Date.now(), t.id);
    try {
      for (const c of await platforms[t.platform].comments({ ...(await creds(a)), id: t.remote_id })) keep(t, c);
    } catch (e) { if (e.kind === 'auth') expire(a); console.warn('收留言失败', t.id, e.kind, e.detail || e.message); }
  }
  await pullX();
  for (const r of all("SELECT DISTINCT shop_id FROM inbox WHERE zh IS NULL AND status='new'")) shops.add(r.shop_id);
  for (const id of shops) {
    if (!aiReady(id)) continue; // 没接 AI、密钥失效或没余额时先存着，恢复后再翻译
    const list = all("SELECT i.id, i.text, p.id pid, p.title, pr.name, pr.price FROM inbox i JOIN targets t ON t.id=i.target_id JOIN posts p ON p.id=t.post_id JOIN products pr ON pr.id=p.product_id WHERE i.shop_id=? AND i.zh IS NULL AND i.status='new' ORDER BY i.at LIMIT 15", id);
    const items = list.map(c => ({ id: c.id, comment: c.text, post: c.title, product: c.name, price: c.price, facts: all("SELECT f.zh FROM facts f JOIN posts p ON p.product_id=f.product_id WHERE p.id=? AND f.status='ok'", c.pid).map(f => f.zh) }));
    try {
      for (const r of (await ai.comments(shopOf(id), { items })).items) run("UPDATE inbox SET zh=?, kind=?, source=?, replies=?, status=CASE WHEN ?='垃圾' THEN 'ignored' ELSE status END WHERE id=? AND shop_id=?", r.zh, r.kind, r.source, JSON.stringify(r.replies.slice(0, 2)), r.kind, r.id, id);
    } catch (e) { if (!(e instanceof UserError)) console.error('处理留言失败', e); }
  }
}
/** X 每读一条都收费：只看发布后 7 天，每天一次。其余平台看 30 天，每 6 小时一次 */
export async function pullMetrics() {
  for (const t of all("SELECT * FROM targets WHERE status='published' AND remote_id IS NOT NULL AND published_at>?+(platform='x')*1987200000 AND coalesce(metrics_at,0)<?-(platform='x')*64800000 ORDER BY metrics_at LIMIT 40", Date.now() - 30 * DAY, Date.now() - 6 * HOUR)) {
    const a = account(t.shop_id, t.platform); if (!live(t, a)) continue;
    run('UPDATE targets SET metrics_at=? WHERE id=?', Date.now(), t.id);
    try { const m = await platforms[t.platform].metrics({ ...(await creds(a)), id: t.remote_id }); if (m) run('UPDATE targets SET views=?,likes=?,comments=?,shares=?,permalink=coalesce(?,permalink) WHERE id=?', m.views, m.likes, m.comments, m.shares, m.url || null, t.id); }
    catch (e) { if (e.kind === 'auth') expire(a); console.warn('收数据失败', t.id, e.kind, e.detail || e.message); }
  }
}
/** 快发完了就自动写下一周；卖家两周没来就停，避免白花 AI 费用 */
export async function autoPlan() {
  const now = Date.now();
  for (const s of all("SELECT id FROM shops s WHERE seen>? AND EXISTS(SELECT 1 FROM targets WHERE shop_id=s.id AND status='published') AND NOT EXISTS(SELECT 1 FROM posts WHERE shop_id=s.id AND status='draft') AND (SELECT coalesce(max(at),0) FROM posts WHERE shop_id=s.id)<? AND NOT EXISTS(SELECT 1 FROM jobs WHERE shop_id=s.id AND kind='plan' AND created>?)", now - 14 * DAY, now + 2 * DAY, now - 12 * HOUR))
    if (aiReady(s.id) && usable(s.id).length) await startJob(s.id, 'plan', null, () => plan(s.id)).done;
}
/** YouTube 规定：拿到的数据超过 30 天没有刷新就要删 */
export function dropStale(n = Date.now()) {
  run("DELETE FROM inbox WHERE at<? AND target_id IN(SELECT id FROM targets WHERE platform='youtube')", n - 29 * DAY);
  run("UPDATE targets SET views=NULL,likes=NULL,comments=NULL,shares=NULL WHERE platform='youtube' AND metrics_at<?", n - 29 * DAY);
}
const cleanup = () => { const n = Date.now(); dropStale(n); run('DELETE FROM sessions WHERE expires<?', n); run('DELETE FROM oauth_states WHERE expires<?', n); run('DELETE FROM pending_pages WHERE expires<?', n); run('DELETE FROM google_flows WHERE expires<?', n); run('DELETE FROM jobs WHERE created<?', n - 30 * DAY); };

export function startWorker() {
  recover();
  const loop = (fn, ms) => { let on = false; const go = async () => { if (on) return; on = true; try { await fn(); } catch (e) { console.error(e); } on = false; }; go(); return setInterval(go, ms); };
  const quick = process.env.DEMO === '1';
  return [loop(publishDue, quick ? 2000 : 15000), loop(pullComments, quick ? 5000 : MIN), loop(pullMetrics, quick ? 5000 : 5 * MIN), loop(autoPlan, 10 * MIN), loop(cleanup, HOUR)];
}
