// 各平台的官方接口。每次 advance() 推进一步，返回 {wait:秒} 或 {done:true,...}
// 真正“发出去”的那次请求前必须先调用 commit()，这样中途断线时不会重复发布。
import fs from 'node:fs';
import crypto from 'node:crypto';
import cfg from './config.js';
import { DAY, MIN, nextDay } from './util.js';
import { mediaPath, mediaUrl } from './media.js';

/** kind: auth 授权失效 | retry 稍后重试 | fatal 不会自己好 | net 没收到回应 | unsure 可能已发出，只能人工核对 | full 名额用完，until 之后再发 */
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
// YouTube 的 reason 和 X 的状态码
const MSG = {
  youtubeSignupRequired: '这个 Google 账号还没有 YouTube 频道，请先创建', insufficientPermissions: '账号没有给够权限，请重新连接并勾选全部权限', invalidTitle: 'YouTube 不接受这个标题，请修改',
  402: 'X 接口的余额用完了，请联系管理员充值',
};
async function call(url, { full, method = 'GET', q, form, json, headers = {}, body, raw } = {}) {
  const u = new URL(url); for (const [k, v] of Object.entries(q || {})) if (v != null) u.searchParams.set(k, v);
  if (form) { body = new URLSearchParams(Object.entries(form).filter(([, v]) => v != null && v !== '')); method = 'POST'; }
  if (json) { body = JSON.stringify(json); method = 'POST'; headers = { ...headers, 'content-type': 'application/json; charset=UTF-8' }; }
  let r, text;
  try { r = await fetch(u, { method, headers, body, redirect: full ? 'manual' : 'follow', signal: AbortSignal.timeout(raw ? 10 * 6e4 : 6e4) }); text = await r.text(); } catch { throw new PlatformError('net', '连不上平台服务器'); }
  // TikTok 作品 ID 超过 JS 安全整数，先转成字符串
  text = text.replace(/("publicaly_available_post_id"\s*:\s*)\[([^\]]*)\]/, (_, k, v) => k + '[' + v.split(',').map(x => x.trim() && (/^"/.test(x.trim()) ? x : `"${x.trim()}"`)).filter(Boolean).join(',') + ']');
  let d; try { d = text ? JSON.parse(text) : {}; } catch { d = {}; }
  if (full && (r.ok || [308, 404, 410].includes(r.status))) return { status: r.status, headers: r.headers, d };
  const er = d.error, why = er?.errors?.[0]?.reason;
  if (r.ok && (!er || er.code === 'ok')) return d;
  const code = typeof er === 'object' ? er?.code : er, msg = (er?.message || d.error_description || d.error_message || d.detail || d.errors?.[0]?.message || '').slice(0, 300), detail = `${r.status} ${code ?? ''} ${er?.error_subcode ?? why ?? ''} ${msg}`;
  // YouTube 名额：项目的每天在美国太平洋时间零点恢复；频道自己的上限等 24 小时
  if (u.hostname === 'www.googleapis.com' && r.status < 500) {
    const chan = why === 'uploadLimitExceeded', all = ['quotaExceeded', 'dailyLimitExceeded'].includes(why) || (/quota exceeded/i.test(msg) && !/per minute/i.test(msg));
    if (chan || all) throw Object.assign(new PlatformError('full', chan ? '这个 YouTube 频道今天上传太多了' : '今天 YouTube 的上传名额用完了', detail), { until: chan ? Date.now() + DAY : nextDay('America/Los_Angeles') + 5 * MIN });
  }
  if (r.status >= 500 || er?.is_transient || code === 1 || code === 2) throw new PlatformError('net', '平台服务器暂时出错', detail);
  if (r.status === 401 || code === 190 || code === 102 || code === 'access_token_invalid' || code === 'invalid_grant') throw new PlatformError('auth', '账号授权已失效，请重新连接', detail);
  if (r.status === 429 || [4, 17, 32, 613].includes(code) || code === 'rate_limit_exceeded' || /^(user)?rateLimitExceeded$/i.test(why)) throw new PlatformError('retry', '平台限制了发布频率，稍后自动重试', detail);
  if ([10, 200, 'scope_not_authorized'].includes(code)) throw new PlatformError('fatal', '账号没有给够权限，请重新连接并勾选全部权限', detail);
  if (/duplicate content/i.test(msg)) throw new PlatformError('fatal', 'X 不允许发和之前一样的内容，请改几个字', detail);
  throw new PlatformError('fatal', TTMSG[code] || MSG[why] || MSG[r.status] || (er?.error_user_msg || msg ? `平台拒绝了：${er?.error_user_msg || msg}` : '平台拒绝了这次请求'), detail);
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

/* ---------- YouTube Shorts：竖屏或方形、3 分钟以内的视频会自动归为 Shorts ---------- */
const yt = 'https://www.googleapis.com/youtube/v3', gtoken = body => call('https://oauth2.googleapis.com/token', { form: { client_id: cfg.youtube.id, client_secret: cfg.youtube.secret, ...body } });
const YTSCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl';
const YTFAIL = { duplicate: '和频道里已有的视频重复', length: '视频太长', copyright: '版权问题', claim: '版权问题', inappropriate: '内容不符合规定', termsOfUse: '不符合服务条款', uploaderAccountSuspended: '频道已被停用' };
const youtube = {
  authUrl: state => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: cfg.youtube.id, redirect_uri: redirect('youtube'), state, response_type: 'code', scope: YTSCOPE, access_type: 'offline', prompt: 'consent select_account' }),
  async exchange(code) {
    const t = await gtoken({ grant_type: 'authorization_code', code, redirect_uri: redirect('youtube') });
    if (!String(t.scope).split(' ').includes(YTSCOPE)) throw new PlatformError('fatal', MSG.insufficientPermissions);
    const c = (await call(`${yt}/channels`, { q: { part: 'snippet', mine: 'true' }, headers: bearer(t.access_token) })).items?.[0];
    return c ? [{ ext_id: c.id, name: c.snippet.title, token: t.access_token, refresh: t.refresh_token, expires: exp(t.expires_in) }] : [];
  },
  refreshAhead: 10 * 6e4,
  async refresh({ refresh }) { const t = await gtoken({ grant_type: 'refresh_token', refresh_token: refresh }); return { token: t.access_token, refresh: t.refresh_token, expires: exp(t.expires_in) }; },
  revoke: ({ token, refresh }) => call('https://oauth2.googleapis.com/revoke', { form: { token: refresh || token } }),
  async advance({ caption, media, options: o, ref, save, commit, token }) {
    const h = bearer(token), file = mediaPath(media[0].file);
    if (!ref.id) {
      const size = fs.statSync(file).size; let from = 0;
      if (!ref.up) {
        const r = await call('https://www.googleapis.com/upload/youtube/v3/videos', { full: 1, q: { uploadType: 'resumable', part: 'snippet,status,paidProductPlacementDetails' }, headers: { ...h, 'x-upload-content-length': String(size), 'x-upload-content-type': 'video/mp4' },
          json: { snippet: { title: o.title, description: caption, categoryId: '22' }, status: { privacyStatus: o.privacy, selfDeclaredMadeForKids: !!o.kids, containsSyntheticMedia: !!o.ai }, paidProductPlacementDetails: { hasPaidProductPlacement: !!o.paid } } });
        if (!r.headers.get('location')) throw new PlatformError('retry', 'YouTube 没有给出上传地址，稍后自动重试', String(r.status));
        save({ up: r.headers.get('location') });
      } else {
        // 上次传到一半：先问传到哪了，接着传，不会重复发布
        const r = await call(ref.up, { full: 1, method: 'PUT', headers: { ...h, 'content-range': `bytes */${size}` }, body: '' });
        if (r.d.id) save({ id: r.d.id });
        else if (r.status !== 308) { if (ref.sent) throw new PlatformError('unsure', '上传中断'); save({ up: null }); return { wait: 5 }; }
        else from = Number(/-(\d+)$/.exec(r.headers.get('range') || '')?.[1] ?? -1) + 1;
      }
      if (!ref.id) {
        save({ sent: 1 }); commit();
        const r = await call(ref.up, { full: 1, method: 'PUT', raw: true, headers: { ...h, 'content-type': 'video/mp4', 'content-range': `bytes ${from}-${size - 1}/${size}` }, body: (await fs.openAsBlob(file)).slice(from) });
        if (!r.d.id) return { wait: 30 };
        save({ id: r.d.id });
      }
      return { wait: 60 };
    }
    const s = (await call(`${yt}/videos`, { q: { part: 'status', id: ref.id }, headers: h })).items?.[0]?.status;
    if (['failed', 'rejected', 'deleted'].includes(s?.uploadStatus)) throw new PlatformError('fatal', `YouTube 没有接受这个视频（${YTFAIL[s.rejectionReason] || YTFAIL[s.failureReason] || '处理失败'}）`);
    return s?.uploadStatus === 'processed' ? { done: true, id: ref.id, url: `https://www.youtube.com/shorts/${ref.id}` } : { wait: 60 };
  },
  async comments({ id, token, ext }) {
    let r; try { r = await call(`${yt}/commentThreads`, { q: { part: 'snippet', videoId: id, textFormat: 'plainText', order: 'time', maxResults: 50 }, headers: bearer(token) }); } catch (e) { if (/commentsDisabled/.test(e.detail)) return []; throw e; }
    return (r.items || []).map(t => t.snippet.topLevelComment).filter(c => c.snippet.authorChannelId?.value !== ext && c.snippet.textDisplay).map(c => ({ id: c.id, author: c.snippet.authorDisplayName || 'YouTube 用户', text: c.snippet.textDisplay, at: Date.parse(c.snippet.publishedAt) }));
  },
  reply: ({ id, text, token }) => call(`${yt}/comments`, { q: { part: 'snippet' }, headers: bearer(token), json: { snippet: { parentId: id, textOriginal: text } } }),
  async metrics({ id, token }) {
    const s = (await call(`${yt}/videos`, { q: { part: 'statistics', id }, headers: bearer(token) })).items?.[0]?.statistics;
    return s ? { views: s.viewCount == null ? null : +s.viewCount, likes: +(s.likeCount || 0), comments: +(s.commentCount || 0), shares: 0 } : null;
  },
};

/* ---------- X ---------- */
const xa = 'https://api.x.com/2', xbasic = () => ({ authorization: 'Basic ' + Buffer.from(`${encodeURIComponent(cfg.x.id)}:${encodeURIComponent(cfg.x.secret)}`).toString('base64') }), xtoken = body => call(`${xa}/oauth2/token`, { form: { client_id: cfg.x.id, ...body }, headers: xbasic() });
// PKCE 校验码由 state 推出来，不用另外存；没有服务器密钥的人算不出来
const verifier = state => crypto.createHmac('sha256', cfg.secret).update('x-pkce:' + state).digest('base64url');
const x = {
  authUrl: state => 'https://x.com/i/oauth2/authorize?' + new URLSearchParams({ response_type: 'code', client_id: cfg.x.id, redirect_uri: redirect('x'), scope: 'tweet.read tweet.write users.read media offline.access', state, code_challenge: crypto.createHash('sha256').update(verifier(state)).digest('base64url'), code_challenge_method: 'S256' }),
  async exchange(code, state) {
    const t = await xtoken({ grant_type: 'authorization_code', code, redirect_uri: redirect('x'), code_verifier: verifier(state) }), me = (await call(`${xa}/users/me`, { headers: bearer(t.access_token) })).data;
    return [{ ext_id: me.id, name: '@' + me.username, token: t.access_token, refresh: t.refresh_token, expires: exp(t.expires_in) }];
  },
  refreshAhead: 10 * 6e4,
  async refresh({ refresh }) {
    try { const t = await xtoken({ grant_type: 'refresh_token', refresh_token: refresh }); return { token: t.access_token, refresh: t.refresh_token, expires: exp(t.expires_in) }; }
    catch (e) { if (e.kind === 'fatal' && /invalid_(request|grant)/.test(e.detail)) e.kind = 'auth'; throw e; }
  },
  revoke: ({ token, refresh }) => call(`${xa}/oauth2/revoke`, { form: { client_id: cfg.x.id, token: refresh || token, token_type_hint: refresh ? 'refresh_token' : 'access_token' }, headers: xbasic() }),
  async advance({ caption, media, options: o, ref, save, commit, token }) {
    const h = bearer(token);
    if (media[0].kind === 'video') {
      const file = mediaPath(media[0].file), size = fs.statSync(file).size, part = 4 * 2 ** 20;
      if (!ref.vid) save({ vid: (await call(`${xa}/media/upload/initialize`, { headers: h, json: { media_type: 'video/mp4', total_bytes: size, media_category: 'tweet_video' } })).data.id, seg: 0 });
      if (!ref.fin) {
        const blob = await fs.openAsBlob(file);
        for (let i = ref.seg; i * part < size; i++) { const b = new FormData(); b.append('segment_index', String(i)); b.append('media', blob.slice(i * part, (i + 1) * part), 'v.mp4'); await call(`${xa}/media/upload/${ref.vid}/append`, { method: 'POST', raw: true, headers: h, body: b }); save({ seg: i + 1 }); }
        const p = (await call(`${xa}/media/upload/${ref.vid}/finalize`, { method: 'POST', headers: h })).data.processing_info; save({ fin: 1 });
        if (p && p.state !== 'succeeded') return { wait: p.check_after_secs || 10 };
      } else {
        const p = (await call(`${xa}/media/upload`, { q: { command: 'STATUS', media_id: ref.vid }, headers: h })).data.processing_info;
        if (p?.state === 'failed') throw new PlatformError('fatal', 'X 处理视频失败，请换一个视频');
        if (p && p.state !== 'succeeded') return { wait: p.check_after_secs || 10 };
      }
    } else {
      const ids = ref.ids || [];
      for (const m of media.slice(ids.length)) { const b = new FormData(); b.append('media_category', 'tweet_image'); b.append('media', await fs.openAsBlob(mediaPath(m.file), { type: 'image/jpeg' }), 'p.jpg'); ids.push((await call(`${xa}/media/upload`, { method: 'POST', raw: true, headers: h, body: b })).data.id); save({ ids }); }
    }
    commit();
    const id = (await call(`${xa}/tweets`, { headers: h, json: { text: caption, media: { media_ids: ref.vid ? [ref.vid] : ref.ids }, ...(o.ai ? { made_with_ai: true } : {}), ...(o.paid ? { paid_partnership: true } : {}) } })).data.id;
    return { done: true, id, url: `https://x.com/i/status/${id}` };
  },
  /** X 按读到的条数收费，所以每个账号只问“上次之后的新回复”，不逐条内容去问 */
  async mentions({ token, ext, since, from }) {
    const out = []; let page, newest = since;
    for (let i = 0; i < 5; i++) {
      const r = await call(`${xa}/users/${ext}/mentions`, { q: { max_results: 100, pagination_token: page, ...(since ? { since_id: since } : { start_time: new Date(from).toISOString().slice(0, 19) + 'Z' }), 'tweet.fields': 'conversation_id,created_at,author_id,in_reply_to_user_id', expansions: 'author_id', 'user.fields': 'username' }, headers: bearer(token) });
      const who = Object.fromEntries((r.includes?.users || []).map(u => [u.id, u.username])); if (!i && r.meta?.newest_id) newest = r.meta.newest_id;
      for (const t of r.data || []) if (t.in_reply_to_user_id === ext && t.author_id !== ext) out.push({ id: t.id, post: t.conversation_id, author: who[t.author_id] ? '@' + who[t.author_id] : 'X 用户', text: t.text.replace(/^(@\w+\s+)+/, ''), at: Date.parse(t.created_at) });
      if (!(page = r.meta?.next_token)) break;
    }
    return { list: out, newest };
  },
  reply: ({ id, text, token }) => call(`${xa}/tweets`, { headers: bearer(token), json: { text, reply: { in_reply_to_tweet_id: id } } }),
  async metrics({ id, token }) {
    const m = (await call(`${xa}/tweets`, { q: { ids: id, 'tweet.fields': 'public_metrics' }, headers: bearer(token) })).data?.[0]?.public_metrics;
    return m ? { views: m.view_count ?? m.impression_count ?? null, likes: m.like_count ?? 0, comments: m.reply_count ?? 0, shares: (m.retweet_count ?? 0) + (m.quote_count ?? 0) } : null;
  },
};

let set = { facebook, instagram, tiktok, youtube, x };
if (cfg.demo) set = (await import('./demo.js')).platforms;
export const platforms = set;
export const NAMES = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube Shorts', x: 'X' };
/** 已经交给平台、再问一次就能知道结果的状态，中断后可以放心继续 */
export const traceable = (p, ref) => p === 'tiktok' ? !!ref.pub : p === 'youtube' && !!ref.up;
export const configured = p => cfg.demo || !!(cfg[p].id && cfg[p].secret);
