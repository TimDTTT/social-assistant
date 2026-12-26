// X 的字数规则：总数 280。拉丁字母算 1，中日韩文字和表情算 2，网址一律算 23
// 规则来源：https://docs.x.com/fundamentals/counting-characters 和官方 twitter-text 的 v3 配置
export const X_MAX = 280;
const seg = new Intl.Segmenter('en', { granularity: 'grapheme' }), LIGHT = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u, URLS = /(?:https?:\/\/)?(?:[\p{L}\d-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s]*)?/giu;
const plain = s => [...seg.segment(s)].reduce((n, { segment: g }) => n + (EMOJI.test(g) && !/^[©®™]$/u.test(g) ? 2 : [...g].reduce((m, c) => m + (LIGHT.some(([a, b]) => c.codePointAt(0) >= a && c.codePointAt(0) <= b) ? 1 : 2), 0)), 0);
export function xLength(text) {
  const s = String(text).normalize('NFC'); let n = 0, at = 0;
  // 没写 https 的网址（shop.com）可能算网址，也可能不算，取大的那个，宁可多算
  for (const m of s.matchAll(URLS)) { n += plain(s.slice(at, m.index)) + (/^https?:/i.test(m[0]) ? 23 : Math.max(23, plain(m[0]))); at = m.index + m[0].length; }
  return n + plain(s.slice(at));
}
/** 从第一句开始放，放得下几句算几句，不会从中间截断。cut 是没放下的句数；第一句就放不下时 text 为空 */
export function fitX(lines, extras) {
  const tail = extras.filter(e => e.must).map(e => e.text), join = (l, t) => [l.join('\n'), ...t].filter(Boolean).join('\n\n');
  let keep = lines.length; while (keep && xLength(join(lines.slice(0, keep), tail)) > X_MAX) keep--;
  if (!keep) return { text: '', cut: lines.length };
  const body = lines.slice(0, keep), out = [];
  for (const e of extras) if (e.must || (e.text && xLength(join(body, [...out, e.text, ...extras.slice(extras.indexOf(e) + 1).filter(z => z.must).map(z => z.text)])) <= X_MAX)) out.push(e.text);
  return { text: join(body, out), cut: lines.length - keep };
}
