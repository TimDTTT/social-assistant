// 三个平台的官方接口。每次 advance() 推进一步，返回 {wait:秒} 或 {done:true,...}
// 真正“发出去”的那次请求前必须先调用 commit()，这样中途断线时不会重复发布。
import fs from 'node:fs';
import cfg from './config.js';
import { mediaPath, mediaUrl } from './media.js';

/** kind: auth 授权失效 | retry 稍后重试 | fatal 不会自己好 | net 没收到回应 */
export class PlatformError extends Error { constructor(kind, msg, detail = '') { super(msg); this.kind = kind; this.detail = detail; } }

const graph = `https://graph.facebook.com/${cfg.graphVersion}`, ig = `https://graph.instagram.com/${cfg.graphVersion}`, tt = 'https://open.tiktokapis.com/v2';
const TTMSG = {
  unaudited_client_can_only_post_to_private_accounts: 'TikTok 应用还没通过审核，目前只能发到设为私密的账号，并选择“仅自己可见”',
  spam_risk_too_many_posts: '今天通过工具发到 TikTok 的数量到上限了，明天再试',
  spam_risk_user_banned_from_posting: 'TikTok 暂时不允许这个账号发布内容',
  reached_active_user_cap: 'TikTok 应用今天的可用人数满了，明天再试',
  url_ownership_unverified: '图片网址还没在 TikTok 后台验证，请联系管理员',
  privacy_level_option_mismatch: '你选的可见范围在这个 TikTok 账号上不可用，请重新选择',
  picture_size_check_failed: 'TikTok 不接受这张图片的尺寸', file_format_check_failed: 'TikTok 不接受这个文件格式', duration_check_failed: '视频长度超出 TikTok 对这个账号的限制',
};
async function call(url, { method = 'GET', q, form, json, headers = {}, body, raw } = {}) {
  const u = new URL(url); for (const [k, v] of Object.entries(q || {})) if (v != null) u.searchParams.set(k, v);
  if (form) { body = new URLSearchParams(Object.entries(form).filter(([, v]) => v != null && v !== '')); method = 'POST'; }
  if (json) { body = JSON.stringify(json); method = 'POST'; headers = { ...headers, 'content-type': 'application/json; charset=UTF-8' }; }
  let r, text;
  try { r = await fetch(u, { method, headers, body, signal: AbortSignal.timeout(raw ? 10 * 6e4 : 6e4) }); text = await r.text(); } catch { throw new PlatformError('net', '连不上平台服务器'); }
  // TikTok 作品 ID 超过 JS 安全整数，先转成字符串
  text = text.replace(/("publicaly_available_post_id"\s*:\s*)\[([^\]]*)\]/, (_, k, v) => k + '[' + v.split(',').map(x => x.trim() && (/^"/.test(x.trim()) ? x : `"${x.trim()}"`)).filter(Boolean).join(',') + ']');
  let d; try { d = text ? JSON.parse(text) : {}; } catch { d = {}; }
  const er = d.error;
  if (r.ok && (!er || er.code === 'ok')) return d;
  const code = typeof er === 'object' ? er?.code : er, msg = (er?.message || d.error_description || d.error_message || '').slice(0, 300), detail = `${r.status} ${code ?? ''} ${er?.error_subcode ?? ''} ${msg}`;
  if (r.status >= 500 || er?.is_transient || code === 1 || code === 2) throw new PlatformError('net', '平台服务器暂时出错', detail);
  if (r.status === 401 || code === 190 || code === 102 || code === 'access_token_invalid' || code === 'invalid_grant') throw new PlatformError('auth', '账号授权已失效，请重新连接', detail);
  if (r.status === 429 || [4, 17, 32, 613].includes(code) || code === 'rate_limit_exceeded') throw new PlatformError('retry', '平台限制了发布频率，稍后自动重试', detail);
  if ([10, 200, 'scope_not_authorized'].includes(code)) throw new PlatformError('fatal', '账号没有给够权限，请重新连接并勾选全部权限', detail);
  throw new PlatformError('fatal', TTMSG[code] || (er?.error_user_msg || msg ? `平台拒绝了：${er?.error_user_msg || msg}` : '平台拒绝了这次请求'), detail);
}
const redirect = p => `${cfg.appUrl}/auth/${p}/callback`, exp = s => s ? Date.now() + s * 1000 : null;
const bearer = t => ({ authorization: `Bearer ${t}` });

const facebook = {
  authUrl: state => `https://www.facebook.com/${cfg.graphVersion}/dialog/oauth?` + new URLSearchParams({ client_id: cfg.facebook.id, redirect_uri: redirect('facebook'), state, response_type: 'code', scope: 'public_profile,pages_show_list,pages_manage_posts,pages_read_engagement,pages_read_user_content,pages_manage_engagement,read_insights' }),
  async exchange(code) {
    const app = { client_id: cfg.facebook.id, client_secret: cfg.facebook.secret };
    const short = await call(`${graph}/oauth/access_token`, { q: { ...app, redirect_uri: redirect('facebook'), code } });
    const long = await call(`${graph}/oauth/access_token`, { q: { ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token } });
    const pages = await call(`${graph}/me/accounts`, { q: { fields: 'id,name,access_token,tasks', limit: 100, access_token: long.access_token } });
    // 由长期用户令牌换来的主页令牌没有固定到期时间
    return pages.data.filter(p => !p.tasks || p.tasks.includes('CREATE_CONTENT')).map(p => ({ ext_id: p.id, name: p.name, token: p.access_token }));
  },
  async advance({ caption, media, ref, save, commit, token, ext }) {
    const f = { access_token: token };
    if (media[0].kind === 'video') {
      if (!ref.video) { const s = await call(`${graph}/${ext}/video_reels`, { form: { ...f, upload_phase: 'start' } }); save({ video: s.video_id, up: s.upload_url }); }
      if (!ref.sent) {
        const file = mediaPath(media[0].file), size = fs.statSync(file).size;
        await call(ref.up, { method: 'POST', raw: true, headers: { authorization: `OAuth ${token}`, offset: '0', file_size: String(size), 'content-type': 'application/octet-stream' }, body: await fs.openAsBlob(file) });
        save({ sent: 1 });
      }
      if (!ref.fin) { commit(); await call(`${graph}/${ext}/video_reels`, { form: { ...f, upload_phase: 'finish', video_id: ref.video, video_state: 'PUBLISHED', description: caption } }); save({ fin: 1 }); }
      const st = await call(`${graph}/${ref.video}`, { q: { ...f, fields: 'status,permalink_url' } });
      if (/error|expired|upload_failed/.test(st.status?.video_status)) throw new PlatformError('fatal', 'Facebook 处理视频失败，请换一个视频');
      return st.status?.video_status === 'ready' ? { done: true, id: ref.video, url: st.permalink_url ? new URL(st.permalink_url, 'https://www.facebook.com').href : null } : { wait: 30 };
    }
    let id;
    if (media.length === 1) { commit(); const r = await call(`${graph}/${ext}/photos`, { form: { ...f, url: mediaUrl(media[0].file), message: caption } }); id = r.post_id || r.id; }
    else {
      const ids = ref.photos || [];
      for (const m of media.slice(ids.length)) { ids.push((await call(`${graph}/${ext}/photos`, { form: { ...f, url: mediaUrl(m.file), published: 'false' } })).id); save({ photos: ids }); }
      commit(); id = (await call(`${graph}/${ext}/feed`, { form: { ...f, message: caption, ...Object.fromEntries(ids.map((x, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: x })])) } })).id;
    }
    return { done: true, id, url: `https://www.facebook.com/${id}` };
  },
  async comments({ id, token, ext }) {
    const r = await call(`${graph}/${id}/comments`, { q: { fields: 'id,message,from,created_time', filter: 'toplevel', order: 'reverse_chronological', limit: 50, access_token: token } });
    return r.data.filter(c => c.from?.id !== ext && c.message).map(c => ({ id: c.id, author: c.from?.name || 'Facebook 用户', text: c.message, at: Date.parse(c.created_time) }));
  },
  reply: ({ id, text, token }) => call(`${graph}/${id}/comments`, { form: { message: text, access_token: token } }),
  async metrics({ id, token }) {
    const r = await call(`${graph}/${id}`, { q: { fields: 'reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)' + (id.includes('_') ? ',shares' : ''), access_token: token } });
    let views = null;
    if (id.includes('_')) try { views = (await call(`${graph}/${id}/insights`, { q: { metric: 'post_media_view', access_token: token } })).data?.[0]?.values?.at(-1)?.value ?? null; } catch (e) { if (e.kind === 'auth') throw e; }
    return { views: typeof views === 'number' ? views : null, likes: r.reactions?.summary?.total_count ?? 0, comments: r.comments?.summary?.total_count ?? 0, shares: r.shares?.count ?? 0 };
  },
};

const instagram = {
  authUrl: state => 'https://www.instagram.com/oauth/authorize?' + new URLSearchParams({ client_id: cfg.instagram.id, redirect_uri: redirect('instagram'), state, response_type: 'code', scope: 'instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments,instagram_business_manage_insights' }),
  async exchange(code) {
    const s = await call('https://api.instagram.com/oauth/access_token', { form: { client_id: cfg.instagram.id, client_secret: cfg.instagram.secret, grant_type: 'authorization_code', redirect_uri: redirect('instagram'), code } });
    const l = await call('https://graph.instagram.com/access_token', { q: { grant_type: 'ig_exchange_token', client_secret: cfg.instagram.secret, access_token: s.access_token } });
    const me = await call(`${ig}/me`, { q: { fields: 'user_id,username', access_token: l.access_token } });
    return [{ ext_id: String(me.user_id), name: me.username, token: l.access_token, expires: exp(l.expires_in) }];
  },
  refreshAhead: 20 * 864e5,
  async refresh({ token }) { const r = await call('https://graph.instagram.com/refresh_access_token', { q: { grant_type: 'ig_refresh_token', access_token: token } }); return { token: r.access_token, expires: exp(r.expires_in) }; },
  async advance({ caption, media, ref, save, commit, token, ext }) {
    const f = { access_token: token }, make = form => call(`${ig}/${ext}/media`, { form: { ...f, ...form } });
    if (!ref.box) {
      if (media[0].kind === 'video') save({ box: (await make({ media_type: 'REELS', video_url: mediaUrl(media[0].file), caption })).id });
      else if (media.length === 1) save({ box: (await make({ image_url: mediaUrl(media[0].file), caption })).id });
      else {
        const kids = ref.kids || [];
        for (const m of media.slice(kids.length)) { kids.push((await make({ image_url: mediaUrl(m.file), is_carousel_item: 'true' })).id); save({ kids }); }
        save({ box: (await make({ media_type: 'CAROUSEL', children: kids.join(','), caption })).id });
      }
    }
    const s = await call(`${ig}/${ref.box}`, { q: { fields: 'status_code,status', access_token: token } });
    if (s.status_code === 'IN_PROGRESS') return { wait: 20 };
    if (s.status_code === 'EXPIRED') { save({ box: null, kids: null }); return { wait: 5 }; }
    if (s.status_code !== 'FINISHED') throw new PlatformError('fatal', 'Instagram 处理图片或视频失败，请换一张再试', s.status);
    commit(); const r = await call(`${ig}/${ext}/media_publish`, { form: { ...f, creation_id: ref.box } });
    let url = null; try { url = (await call(`${ig}/${r.id}`, { q: { fields: 'permalink', access_token: token } })).permalink; } catch {}
    return { done: true, id: r.id, url };
  },
  async comments({ id, token, name }) {
    const r = await call(`${ig}/${id}/comments`, { q: { fields: 'id,text,username,timestamp', limit: 50, access_token: token } });
    return r.data.filter(c => c.username !== name && c.text).map(c => ({ id: c.id, author: c.username || 'Instagram 用户', text: c.text, at: Date.parse(c.timestamp) }));
  },
  reply: ({ id, text, token }) => call(`${ig}/${id}/replies`, { form: { message: text, access_token: token } }),
  async metrics({ id, token }) {
    const r = await call(`${ig}/${id}`, { q: { fields: 'like_count,comments_count', access_token: token } }); let x = {};
    try { x = Object.fromEntries((await call(`${ig}/${id}/insights`, { q: { metric: 'views,shares', access_token: token } })).data.map(m => [m.name, m.values?.[0]?.value ?? m.total_value?.value])); } catch (e) { if (e.kind === 'auth') throw e; }
    return { views: x.views ?? null, likes: r.like_count ?? 0, comments: r.comments_count ?? 0, shares: x.shares ?? 0 };
  },
};

const ttToken = async body => { const r = await call(`${tt}/oauth/token/`, { form: { client_key: cfg.tiktok.id, client_secret: cfg.tiktok.secret, ...body } }); return { ext_id: r.open_id, token: r.access_token, refresh: r.refresh_token, expires: exp(r.expires_in) }; };
const tiktok = {
  authUrl: state => 'https://www.tiktok.com/v2/auth/authorize/?' + new URLSearchParams({ client_key: cfg.tiktok.id, redirect_uri: redirect('tiktok'), state, response_type: 'code', scope: 'user.info.basic,video.publish,video.list' }),
  async exchange(code) { const t = await ttToken({ grant_type: 'authorization_code', code, redirect_uri: redirect('tiktok') }); const u = await call(`${tt}/user/info/`, { q: { fields: 'open_id,display_name' }, headers: bearer(t.token) }); return [{ ...t, name: u.data.user.display_name }]; },
  refreshAhead: 36e5,
  refresh: ({ refresh }) => ttToken({ grant_type: 'refresh_token', refresh_token: refresh }),
  /** TikTok 要求每次发布前都读取：昵称、可选的可见范围、哪些互动被关闭 */
  async creator({ token }) { const d = (await call(`${tt}/post/publish/creator_info/query/`, { json: {}, headers: bearer(token) })).data; return { name: d.creator_nickname, privacy: d.privacy_level_options, noComment: d.comment_disabled, noDuet: d.duet_disabled, noStitch: d.stitch_disabled, maxSec: d.max_video_post_duration_sec }; },
  async advance({ caption, media, options: o, ref, save, commit, token }) {
    const h = bearer(token);
    if (!ref.pub) {
      const c = await tiktok.creator({ token });
      if (!c.privacy.includes(o.privacy)) throw new PlatformError('fatal', TTMSG.privacy_level_option_mismatch);
      const info = { privacy_level: o.privacy, disable_comment: !o.comment || c.noComment, brand_organic_toggle: !!o.organic, brand_content_toggle: !!o.branded };
      if (media[0].kind === 'video') {
        if (media[0].duration > c.maxSec) throw new PlatformError('fatal', `这个账号的视频不能超过 ${c.maxSec} 秒`);
        const file = mediaPath(media[0].file), size = fs.statSync(file).size, one = size <= 64 * 2 ** 20, chunk = one ? size : 10 * 2 ** 20, n = one ? 1 : Math.floor(size / chunk);
        const r = (await call(`${tt}/post/publish/video/init/`, { headers: h, json: { post_info: { ...info, title: caption.slice(0, 2200), disable_duet: !o.duet || c.noDuet, disable_stitch: !o.stitch || c.noStitch }, source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunk, total_chunk_count: n } } })).data;
        const blob = await fs.openAsBlob(file);
        for (let i = 0; i < n; i++) {
          const a = i * chunk, b = i === n - 1 ? size : a + chunk;
          if (i === n - 1) { save({ pub: r.publish_id }); commit(); } // 最后一段传完就会自动发布
          await call(r.upload_url, { method: 'PUT', raw: true, headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${a}-${b - 1}/${size}` }, body: blob.slice(a, b) });
        }
      } else {
        commit();
        const r = (await call(`${tt}/post/publish/content/init/`, { headers: h, json: { media_type: 'PHOTO', post_mode: 'DIRECT_POST', post_info: { ...info, title: [...caption.split('\n')[0]].slice(0, 44).join(''), description: caption.slice(0, 4000), auto_add_music: true }, source_info: { source: 'PULL_FROM_URL', photo_images: media.map(m => mediaUrl(m.file)), photo_cover_index: 0 } } })).data;
        save({ pub: r.publish_id });
      }
      return { wait: 15 };
    }
    const s = (await call(`${tt}/post/publish/status/fetch/`, { headers: h, json: { publish_id: ref.pub } })).data;
    if (s.status === 'FAILED') throw new PlatformError('fatal', TTMSG[s.fail_reason] || `TikTok 处理失败（${s.fail_reason || '未说明原因'}）`);
    return s.status === 'PUBLISH_COMPLETE' ? { done: true, id: s.publicaly_available_post_id?.[0] || null, url: null } : { wait: 20 };
  },
  async metrics({ id, token }) {
    const v = (await call(`${tt}/video/query/?fields=id,view_count,like_count,comment_count,share_count,share_url`, { headers: bearer(token), json: { filters: { video_ids: [id] } } })).data.videos?.[0];
    return v ? { views: v.view_count ?? null, likes: v.like_count ?? 0, comments: v.comment_count ?? 0, shares: v.share_count ?? 0, url: v.share_url } : null;
  },
};

let set = { facebook, instagram, tiktok };
if (cfg.demo) set = (await import('./demo.js')).platforms;
export const platforms = set;
export const NAMES = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok' };
export const configured = p => cfg.demo || !!(cfg[p].id && cfg[p].secret);
