// 抓取卖家填写的网址。网址不可信：只允许公网地址，防止被用来探测服务器内网。
import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as ufetch } from 'undici';
import { UserError } from './util.js';

const block = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) block.addSubnet(a, p);
const v6 = new net.BlockList(); v6.addSubnet('2000::', 3, 'ipv6'); // IPv6 只放行全球单播
const v6bad = new net.BlockList(); for (const [a, p] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]]) v6bad.addSubnet(a, p, 'ipv6');
export const isPublic = ip => net.isIPv4(ip) ? !block.check(ip) : net.isIPv6(ip) ? v6.check(ip, 'ipv6') && !v6bad.check(ip, 'ipv6') : false;

// 在真正建立连接时校验解析结果，避免“检查时是公网、连接时变内网”
const agent = new Agent({ connect: { timeout: 8000, lookup(host, opt, cb) {
  dns.lookup(host, { all: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || !list.every(x => isPublic(x.address))) return cb(new Error('blocked address'));
    opt.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
} } });

export function checkUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new UserError('这个链接格式不对，请从浏览器地址栏完整复制'); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || (u.port && !['80', '443'].includes(u.port)) || (net.isIP(host) && !isPublic(host)) || !/[.:]/.test(host)) throw new UserError('请填写商品页面的公开网址');
  return u;
}
export async function safeFetch(raw, max, types) {
  let u = checkUrl(raw);
  const signal = AbortSignal.timeout(20000);
  for (let hop = 0; hop < 5; hop++) {
    const r = await ufetch(u, { dispatcher: agent, redirect: 'manual', signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; ProductImporter/1.0)', 'accept-language': 'en' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { await r.body?.cancel(); u = checkUrl(new URL(r.headers.get('location'), u).href); continue; }
    if (!r.ok || !types.test(r.headers.get('content-type') || '')) { await r.body?.cancel(); throw new Error('fetch ' + r.status); }
    const chunks = []; let n = 0;
    for await (const c of r.body) { n += c.length; if (n > max) throw new Error('too large'); chunks.push(c); }
    return { url: u.href, body: Buffer.concat(chunks) };
  }
  throw new Error('too many redirects');
}

const dec = s => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }[k]));
export async function readPage(raw) {
  let page; try { page = await safeFetch(raw, 4e6, /html/); } catch (e) { if (e instanceof UserError) throw e; throw new UserError('这个页面打不开，很多平台会拦截自动读取。请改用“上传图片 + 粘贴卖点”的方式。'); }
  const html = page.body.toString('utf8'), ld = [], imgs = [];
  const walk = o => { if (Array.isArray(o)) return o.forEach(walk); if (!o || typeof o !== 'object') return; if ([].concat(o['@type']).some(t => /^Product(Group)?$/.test(t))) { ld.push(o); [].concat(o.image || []).forEach(i => imgs.push(typeof i === 'string' ? i : i?.url || i?.contentUrl)); } Object.values(o).forEach(walk); };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) try { walk(JSON.parse(m[1])); } catch {}
  const metas = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const k = /(?:property|name)=["']([^"']+)/i.exec(m[0])?.[1], v = /content=(["'])([\s\S]*?)\1/i.exec(m[0])?.[2];
    if (!k || !v) continue;
    if (/^og:image(:secure_url)?$/i.test(k)) imgs.push(dec(v)); else if (/^(og:|product:|description)/i.test(k)) metas.push(`${k}: ${dec(v)}`);
  }
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '';
  const text = dec(html.replace(/<(script|style|noscript|svg|nav|footer|header)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
  const abs = [...new Set(imgs.filter(Boolean).map(i => { try { return new URL(i, page.url).href; } catch { return ''; } }).filter(Boolean))].slice(0, 6);
  return { text: `${dec(title)}\n${metas.join('\n')}\n${JSON.stringify(ld).slice(0, 12000)}\n${text.slice(0, 24000)}`, images: abs };
}
