// 演示模式：不连接任何平台，也不调用 AI。文字由固定句式拼出，只用来体验流程和自动测试。
import { charge } from './usage.js';
const T = {
  卖点实测: n => [['Here is the part most product pages skip.', '这是大多数商品页不会讲的部分。'], [`Meet the ${n}, up close.`, `近距离看看${n}。`]],
  使用场景: n => [['Some days just go better with the right gear.', '东西带对了，这一天就顺多了。'], [`The ${n}, right where it belongs.`, `${n}，正好用在该用的地方。`]],
  商品介绍: n => [['Small details, made to be used every day.', '小细节，为每天使用而做。'], [`This is the ${n}.`, `这就是${n}。`]],
  提问互动: n => [['Quick question: what do you never leave home without?', '问一下：你出门绝不会忘带的是什么？'], [`We vote for the ${n}.`, `我们投${n}一票。`]],
  实用技巧: n => [['One simple habit that saves you time.', '一个能省时间的小习惯。'], [`Keep the ${n} where you can reach it.`, `把${n}放在顺手的地方。`]],
};
const WHY = { 卖点实测: '先把最能打动人的一点讲清楚。', 使用场景: '让客户想象自己用上它的样子。', 商品介绍: '给第一次看到的人一个完整印象。', 提问互动: '提问更容易收到留言。', 实用技巧: '有用的内容更容易被收藏。' };
const sleep = ms => new Promise(r => setTimeout(r, Number(process.env.DEMO_DELAY ?? ms)));
const lines = a => a.map(([text, zh]) => ({ text, zh }));
export const ai = {
  verify: async () => {},
  async readProduct(shop, { text }) {
    charge(shop.id); await sleep(1500);
    const s = text.split(/[\n，,。；;]+/).map(x => x.trim()).filter(Boolean), price = /[$€£¥]\s?\d+(?:\.\d+)?/.exec(text)?.[0] || '';
    return { name_zh: (s[0] || '新商品').slice(0, 20), name_local: 'Demo Product', price, facts: [...s.slice(1, 7).filter(x => x !== price).map(zh => ({ zh, question: null, why: null })), { zh: '可以用水冲洗', question: '这个商品可以直接用水冲洗吗？', why: '资料里没有写，写错容易引发退货' }] };
  },
  async plan(shop, { products, media, count }) {
    charge(shop.id); await sleep(2500);
    const topics = Object.keys(T);
    return { posts: Array.from({ length: count }, (_, i) => { const p = products[i % products.length], m = media.filter(x => x.product_id === p.id), topic = topics[i % 5], pick = m[Math.floor(i / products.length) % m.length]; return { product_id: p.id, media_ids: [pick.id], topic, title: `${topic}：${p.name}`.slice(0, 16), why: WHY[topic], lines: lines(T[topic](p.name_local).map(([a, b]) => [a, b.replaceAll(p.name_local, p.name)]).concat(p.price && i % 2 === 0 ? [[p.price, `售价 ${p.price}`]] : [])), tags: ['smallbusiness', 'shopsmall', 'newfinds'] }; }) };
  },
  async adapt(shop, { posts, products }) {
    charge(shop.id); await sleep(1500);
    const V = {
      facebook: (n, l) => [['If you are looking for something simple, take a look at this one.', '如果你想找个简单好用的，可以看看这款。'], ...l, ['Would you use it at home or outdoors?', '你会在家用，还是带出门用？']],
      instagram: n => [[`A closer look at the ${n}.`, `凑近看看${n}。`], ['Simple shape. Easy to live with.', '简单的样子，放哪都合适。']],
      tiktok: n => [[`ok so this is the ${n} and yes it is that simple`, `这就是${n}，对，就这么简单`]],
      youtube: n => [[`${n}, shown up close in under a minute.`, `一分钟内看清${n}。`], ['See how it looks and where it fits.', '看看它的样子，和适合放在哪里。']],
      x: n => [[`Most gear tries to do too much. The ${n} does not.`, `很多东西想做的太多，${n}不是。`]],
    };
    return { posts: posts.map(p => { const n = products.find(x => x.id === p.product_id).name_local; return { key: p.key, versions: p.platforms.map(k => ({ platform: k, title: k === 'youtube' ? `${n} up close` : '', title_zh: k === 'youtube' ? `近看${n}` : '', lines: lines(V[k](n, p.lines.filter(t => /[$€£¥]/.test(t)).map(t => [t, `售价 ${t}`]))), tags: p.tags.slice(0, { facebook: 2, x: 1 }[k] || 3) })) }; }) };
  },
  async edit(shop, { post, instruction }) {
    charge(shop.id); await sleep(900); const map = f => post.versions.map(v => ({ ...v, lines: f(v.lines) }));
    if (/短/.test(instruction)) return { versions: map(l => l.slice(0, 1)), changed: post.versions.some(v => v.lines.length > 1), note: '', remember: null };
    if (/价格/.test(instruction)) return { versions: map(l => l.filter(x => !/[$€£¥]/.test(x.text))), changed: true, note: '', remember: '不要在内容里提价格' };
    return { versions: post.versions, changed: false, note: '演示模式不会真的改写，只支持“短一点”和“别提价格”', remember: null };
  },
  async comments(shop, { items }) { charge(shop.id); await sleep(300); return { items: items.map(c => ({ id: c.id, zh: '（演示翻译）这个还有货吗？', kind: '询问', source: '商品资料里没有库存信息，AI 不会猜', replies: [{ zh: '谢谢关注！商品页上可以看到最新库存。', text: 'Thanks for asking! You can see current stock on the product page.' }, { zh: '你好！请私信我们，我们帮你查。', text: 'Hi! Send us a message and we will check for you.' }] })) }; },
  async reddit(shop, { product, rules, instruction }) {
    charge(shop.id); await sleep(1800);
    const base = { title: '', title_zh: '', lines: [], disclosure_line: -1, mod_message: null };
    if (/no (self.?)?promo|禁止推广/i.test(rules)) return { ...base, fit: 'no', reason: '（演示）社区规则写明禁止推广。', tips: ['换一个允许卖家发帖的社区'] };
    const ask = /mod|管理员/i.test(rules), n = product.name_local, l = lines([[`I run a small shop and we sell the ${n}, so I am not a neutral voice here.`, `我开一家小店，${n}就是我们卖的，所以我的话不算中立。`], ['Before we make the next batch, I would like to hear from people who use this kind of thing often.', '做下一批之前，想听听常用这类东西的人怎么说。'], ['What is the one thing that usually bothers you about it?', '最让你不满意的一点通常是什么？']]);
    return { fit: ask ? 'ask' : 'ok', reason: ask ? '（演示）规则要求推广前先问管理员。' : '（演示）规则允许卖家表明身份后发帖。', tips: ['发完后留在帖子里回答问题'], title: `I sell a ${n}. What would you change about it?`, title_zh: `我卖${product.name}，你觉得哪里该改？`, lines: /短/.test(instruction) ? [l[0], l[2]] : l, disclosure_line: 0, mod_message: ask ? { text: `Hi, I run a small shop that sells the ${n}. May I post one question about it here? I will say clearly that I am the seller.`, zh: `你好，我开一家小店，卖${product.name}。可以在这里发一篇提问帖吗？我会写明自己是卖家。` } : null };
  },
  async translate(shop, { zh }) { charge(shop.id); await sleep(500); return { text: `[demo translation] ${zh}` }; },
};
const sent = new Map(); let n = 0;
const plat = (name, async_) => ({
  authUrl: s => `/auth/${name}/callback?code=demo&state=${s}`,
  exchange: async () => name === 'facebook' ? [{ ext_id: 'pg1', name: '演示主页', token: 'demo' }, { ext_id: 'pg2', name: '演示主页 2', token: 'demo' }] : [{ ext_id: name + '1', name: 'demo_shop', token: 'demo' }],
  creator: async () => ({ name: '演示账号 demo_shop', privacy: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'], noComment: false, noDuet: false, noStitch: true, maxSec: 600 }),
  async advance({ ref, save, commit, caption }) { if (async_ && !ref.pub) { commit(); save({ pub: 1 }); return { wait: 0 }; } if (!async_) commit(); const id = `demo-${name}-${++n}-${Date.now()}`; sent.set(id, caption); return { done: true, id, url: null }; },
  mentions: async ({ ids }) => ({ list: ids.map(id => ({ id: id + '-c1', post: id, author: '@megan_r', text: 'Is this still in stock?', at: Date.now() })), newest: null }),
  comments: async ({ id }) => [{ id: id + '-c1', author: 'Megan R.', text: 'Is this still in stock?', at: Date.now() }],
  reply: async () => ({}),
  metrics: async ({ id }) => { const k = [...id].reduce((a, c) => a + c.charCodeAt(0), 0); return { views: 120 + k % 400, likes: 5 + k % 30, comments: 1, shares: k % 5 }; },
});
export const platforms = { facebook: plat('facebook'), instagram: plat('instagram'), tiktok: plat('tiktok', true), youtube: plat('youtube'), x: plat('x') };
