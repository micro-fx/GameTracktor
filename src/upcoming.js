// Games on their way to Xbox Game Pass and PS Plus, for the Discover page. Neither source needs a key or is documented, so they may change.
import {ask, list, poster, title, key, GENRES} from './gamepass.js';

const SOON = ['095bda36-f5cd-43f2-9ee1-0a72f371fb96', '4165f752-d702-49c8-886b-fb57936f6bae'];      // Microsoft's "Coming to Game Pass", for Xbox and PC
// A plan's product id and its name, lowest plan first. Games on the last two are in Ultimate as well.
const PLANS = [['CFQ7TTC0K5DJ', 'Essential'], ['CFQ7TTC0P85B', 'Premium'], ['CFQ7TTC0KHS0', 'Ultimate'], ['CFQ7TTC0K6L8', 'Ultimate'], ['CFQ7TTC0KGQ8', 'Ultimate']];

// The day in Poland, as midnight UTC in seconds: Microsoft's times are often midnight in Europe, the evening before in UTC.
// A year like 9998 means the date isn't known: 0.
const dayOf = date => { const t = new Date(date); return t > 0 && t.getUTCFullYear() < 2100 ? Date.parse(t.toLocaleDateString('en-CA', {timeZone: 'Europe/Warsaw'})) / 1000 : 0; };

// [{name, on, plan, spots, image, genre, released}]. on: the day it joins, 0 when not announced. plan: the lowest one that gets it.
export async function gamePass() {
  const ids = [...new Set((await Promise.all(SOON.map(id => list('/sigls/v2?id=' + id)))).flat())];
  if (!ids.length) return [];
  const {Products} = await ask('/v3/products?market=PL&language=en-us&hydration=MobileLowAmber0', {Products: ids});
  if (!Products) throw new Error('coming to game pass: no products');
  const games = new Map();
  for (const id of ids) {
    const p = Products[id], joins = p?.passDataByProductId || {};
    if (!p?.name || p.productKind !== 'GAME') continue;
    const days = Object.values(joins).map(x => dayOf(x.entryDateUtc)).filter(Boolean), at = p.availablePlatforms || [];
    const game = {name: title(p.name), on: days.length ? Math.min(...days) : 0, plan: PLANS.find(([sub]) => joins[sub])?.[1] || '',
      spots: [at.some(x => x.startsWith('Xbox')) && 'Xbox', at.includes('PC') && 'PC'].filter(Boolean),
      image: poster(p), genre: (p.categories || []).map(c => GENRES[c]).find(Boolean) || '', released: dayOf(p.releaseDate)};
    // Xbox and PC versions are often separate products.
    const k = key(p.name) || id, old = games.get(k);
    if (!old) { games.set(k, game); continue; }
    old.spots = ['Xbox', 'PC'].filter(s => old.spots.includes(s) || game.spots.includes(s));
    old.on = old.on && game.on ? Math.min(old.on, game.on) : old.on || game.on;
  }
  return [...games.values()];
}

// ---- PS Plus ----
// Sony has no list of what is coming, so this reads the two announcements a month on the PlayStation Blog: the monthly games and the Game Catalog.
const BLOG = 'https://blog.playstation.com/category/ps-plus/feed/';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DATE = `(?:\\w+day,?\\s+)?(${MONTHS.join('|')})\\s+(\\d{1,2})\\b`;
const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', hellip: '…'};
const plain = t => t.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, n, x, name) => n || x ? String.fromCodePoint(n ? +n : parseInt(x, 16)) : ENTITIES[name] ?? all);
// A post as lines of text. Bold text counts as a line of its own, because some posts use it for headings.
const lines = html => plain(html.replace(/<(script|style|svg|button)\b[\s\S]*?<\/\1>/g, '').replace(/<\/strong>(?=(\s|&nbsp;)*\|)/g, '').replace(/<\/?(p|h\d|div|br|li|ul|figure|strong)\b[^>]*>/g, '\n').replace(/<[^>]+>/g, ''))
  .split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);

// One announcement: [{name, on, plan, spots}]. Empty when it isn't one, or is written in a way this doesn't know.
export function readPost(name, published, html) {
  const monthly = /monthly games/i.test(name);
  if (!monthly && !/game catalog/i.test(name)) return [];
  const all = lines(html), heads = all.map(x => x.match(/^(.{2,100}?)\s*\|\s*(PS[45](?:\s*(?:,|&|\/|and)\s*PS[45])*)(?![\w])/)), first = heads.findIndex(Boolean);
  if (first < 0 && !monthly) return [];
  const then = new Date(published), dayIn = m => { const month = MONTHS.indexOf(m[1]); return Date.UTC(then.getUTCFullYear() + (month < then.getUTCMonth() - 6 ? 1 : 0), month, +m[2]) / 1000; };
  // The date for the whole lineup is in the introduction. Dates given per game are for the US, the UK and Japan, unless they say globally or worldwide.
  const intro = all.slice(0, first < 0 ? 12 : first).join(' ');
  const m = ['(?:full lineup|all other titles|all of these)[^.]{0,60}?\\b', '(?:available|play|from|starting)[^.]{0,60}?\\b', ''].map(x => intro.match(new RegExp(x + DATE, 'i'))).find(Boolean);
  if (!m) return [];
  const everywhere = game => { const text = all.find(x => x.includes(game + ' will be') && /globally|worldwide/.test(x)); return text?.slice(text.indexOf(game + ' will be')).match(new RegExp('^[^.]{0,140}?\\b' + DATE)); };
  // A few posts don't name the platforms. The title still lists the monthly games, and IGDB knows where they run.
  if (first < 0) return (name.match(/(?::|–)\s+(.+)$/)?.[1] || '').split(/,\s+/).map(x => title(x.replace(/^(and|&)\s+|\s+and more$/gi, ''))).filter(x => x && x !== 'more')
    .map(x => ({name: x, on: dayIn(m), plan: 'Essential', spots: [], image: '', genre: '', released: 0}));
  let plan = monthly ? 'Essential' : 'Extra';
  return all.flatMap((text, n) => {
    if (!monthly && /^PlayStation Plus Premium\b/.test(text) && text.length < 60) plan = 'Premium';
    return heads[n] ? [{name: title(heads[n][1].replace(/\*+$/, '')), on: dayIn(everywhere(heads[n][1]) || m), plan, spots: ['PS5', 'PS4'].filter(s => heads[n][2].includes(s)), image: '', genre: '', released: 0}] : [];
  });
}

export async function psPlus() {
  // The blog refuses requests without a User-Agent, and Cloudflare sends none by itself.
  const r = await fetch(BLOG, {signal: AbortSignal.timeout(20000), headers: {'User-Agent': 'Mozilla/5.0 (compatible; RSS reader)', Accept: 'application/rss+xml'}});
  if (!r.ok) throw new Error('playstation blog ' + r.status);
  const posts = (await r.text()).split('<item>').slice(1);
  if (!posts.length) throw new Error('playstation blog: no posts');
  const games = new Map(), tag = (post, name) => post.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${name}>`))?.[1] || '';
  // Games join within weeks of the announcement, so older posts aren't worth reading.
  const recent = posts.filter(post => Date.now() - Date.parse(tag(post, 'pubDate')) < 45 * 864e5);
  for (const post of recent) for (const g of readPost(plain(tag(post, 'title')), tag(post, 'pubDate'), tag(post, 'content:encoded'))) if (!games.has(key(g.name))) games.set(key(g.name), g);
  // Older posts are about games that are already there.
  return [...games.values()].filter(g => g.on * 1000 > Date.now() - 2 * 864e5);
}
