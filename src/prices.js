// Prices from GG.deals, in PLN. Every platform, DLC and edition has its own page there, named by a "slug".
import {games as igdb} from './igdb.js';

const REGION = 'pl', HOUR = 36e5;
export const FRESH = 3 * 24 * HOUR, RETRY = 7 * 24 * HOUR;
const NAMES = 30 * 24 * HOUR;   // prices, pages not found, DLC names
// GG.deals allows 100 lookups a minute. The rest is kept free for opening a game page.
const BATCH = 60, PAGE_BATCH = 40;

// Page names end differently from game to game, so each likely ending is tried once.
const ENDINGS = {
  PC: [''], PS5: ['-ps4-ps5', '-ps5'], PS4: ['-ps4-ps5', '-ps4'],
  Xbox: ['-xbox-one-series', '-xbox-series', '-xbox-one', '-xbox-pc'],
  'Switch 1': ['-nintendo-switch'], 'Switch 2': ['-nintendo-switch-2']
};
export const norm = t => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const slugify = t => t.normalize('NFD').replace(/[\u0300-\u036f'’`™®©.]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// Free to play. GG.deals may list no official price for these, only keyshops selling overpriced extras.
export const FREE = new Set(['Fortnite', 'Apex Legends', 'Rocket League', 'Valorant', 'League of Legends', 'Counter-Strike 2', 'Dota 2', 'Team Fortress 2',
  'Call of Duty: Warzone', 'Overwatch 2', 'Fall Guys', 'Roblox', 'Genshin Impact', 'Honkai: Star Rail', 'Zenless Zone Zero', 'Wuthering Waves',
  'Marvel Rivals', 'Warframe', 'Destiny 2', 'Path of Exile', 'The Sims 4', 'PUBG: Battlegrounds', 'Brawlhalla', 'Pokémon Unite', 'eFootball'].map(norm));
const NOTHING = {retail: 0, keys: 0, low: 0, free: true};
const spotOf = g => g.platform === 'Switch' ? g.extra || 'Switch 1' : g.platform;
export const guesses = (name, spot) => { const base = slugify(name); return base ? (ENDINGS[spot] || []).map(e => base + e) : []; };

export async function tables(db) {
  await db.batch([
    `CREATE TABLE IF NOT EXISTS prices (slug TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)`,
    // slug: a pasted link, or ''. start: the cheapest price when the game was added to the wishlist, or 0.
    `CREATE TABLE IF NOT EXISTS price_links (user TEXT NOT NULL, game TEXT NOT NULL, spot TEXT NOT NULL,
      slug TEXT NOT NULL DEFAULT '', start REAL NOT NULL DEFAULT 0, PRIMARY KEY (user, game, spot))`,
    `CREATE TABLE IF NOT EXISTS price_extras (igdb INTEGER PRIMARY KEY, names TEXT NOT NULL, at INTEGER NOT NULL)`,
    // The normal price of a page: from Steam (since is 0), or the highest price seen in the last half year.
    `CREATE TABLE IF NOT EXISTS price_highs (slug TEXT PRIMARY KEY, high REAL NOT NULL, at INTEGER NOT NULL, since INTEGER NOT NULL)`
  ].map(q => db.prepare(q)));
}

// A slug can also be 'app/' and a Steam number.
// Look up pages and save the answers, including "no such page". Returns null when GG.deals refused.
export async function lookup(env, slugs) {
  const ask = async (path, name, list) => {
    if (!list.length) return {};
    const q = new URLSearchParams({key: env.GGDEALS_KEY.trim(), region: REGION, [name]: list.join(',')});
    const r = await fetch('https://api.gg.deals/v1/prices/' + path + '/?' + q, {signal: AbortSignal.timeout(10000)});
    if (!r.ok) { console.log('gg.deals ' + r.status); return null; }
    return (await r.json()).data || {};
  };
  const apps = slugs.filter(s => s.startsWith('app/'));
  const pages = await ask('by-slug', 'slugs', slugs.filter(s => !s.startsWith('app/')));
  const steam = pages && await ask('by-steam-app-id', 'ids', apps.map(s => s.slice(4)));
  if (!steam) return null;
  const data = {...pages, ...Object.fromEntries(apps.map(s => [s, steam[s.slice(4)]]))}, num = v => Number(v) || 0, now = Date.now();
  const found = Object.fromEntries(slugs.map(s => {
    const x = data?.[s], p = x?.prices || {};
    return [s, x && String(x.url).startsWith('https://gg.deals/')
      ? {url: x.url, retail: num(p.currentRetail), keys: num(p.currentKeyshops), low: num(p.historicalRetail), free: p.currentRetail != null && Number(p.currentRetail) === 0} : null];
  }));
  await env.DB.prepare(`INSERT OR REPLACE INTO prices (slug, data, at)
    SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), ? FROM json_each(?)`)
    .bind(now, JSON.stringify(slugs.map(s => [s, JSON.stringify(found[s])]))).run();
  const seen = slugs.filter(s => found[s]?.retail > 0).map(s => [s, found[s].retail]);
  if (seen.length) await env.DB.prepare(`INSERT INTO price_highs (slug, high, at, since)
    SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?1, ?1 FROM json_each(?2) WHERE true
    ON CONFLICT (slug) DO UPDATE SET high = excluded.high, at = excluded.at WHERE since > 0 AND (excluded.high >= high OR price_highs.at < ?1 - 180 * 864e5)`)
    .bind(now, JSON.stringify(seen)).run();
  return found;
}

// Names of a game's DLC, expansions and special editions, from IGDB.
export async function findExtras(env, id) {
  const old = await env.DB.prepare('SELECT at FROM price_extras WHERE igdb = ?').bind(id).first();
  if (old && Date.now() - old.at < NAMES) return;
  try {
    const [[game], editions] = await Promise.all([
      igdb(env, `fields name,dlcs.name,expansions.name; where id = ${id};`),
      igdb(env, `fields name; where version_parent = ${id}; limit 20;`)]);
    const all = [...(game?.expansions || []), ...editions, ...(game?.dlcs || [])].map(x => x.name).filter(n => n && norm(n) !== norm(game?.name || ''));
    const names = [...new Map(all.map(n => [norm(n), n])).values()].slice(0, 12);
    await env.DB.prepare('INSERT OR REPLACE INTO price_extras (igdb, names, at) VALUES (?,?,?)').bind(id, JSON.stringify(names), Date.now()).run();
  } catch (e) { console.log('extras: ' + e.message); }
}

async function read(db, user) {
  const [games, prices, links, extras] = (await db.batch([
    db.prepare(`SELECT id, name, list, platform, extra, info FROM games WHERE user = ? AND list NOT IN ('pass', 'plus')`).bind(user),
    db.prepare('SELECT slug, data, at FROM prices'),
    db.prepare('SELECT game, spot, slug, start FROM price_links WHERE user = ?').bind(user),
    db.prepare('SELECT igdb, names FROM price_extras')])).map(r => r.results);
  const map = new Map();
  for (const g of games) {
    const key = norm(g.name);
    if (!map.has(key)) map.set(key, {key, name: g.name, ids: [], spots: new Set(), wished: new Set(), igdb: 0});
    const x = map.get(key);
    x.ids.push(g.id); x.spots.add(spotOf(g));
    if (g.list === 'wish') x.wished.add(spotOf(g));
    try { x.igdb ||= JSON.parse(g.info).igdb || 0; } catch (e) {}
  }
  return {
    games: [...map.values()],
    prices: new Map(prices.map(p => [p.slug, {at: p.at, page: JSON.parse(p.data)}])),
    links: new Map(links.map(l => [l.game + '/' + l.spot, l])),
    extras: new Map(extras.map(e => [e.igdb, JSON.parse(e.names)]))
  };
}

// The page for one platform of a game (or of its DLC), and which lookups it still needs.
function resolve(s, key, spot, name, extra) {
  const pasted = s.links.get(key + '/' + spot + (extra ? '|' + name : ''))?.slug;
  const tries = pasted ? [pasted] : guesses(name, spot);
  const hits = tries.filter(t => s.prices.get(t)?.page);
  const slug = hits.find(t => { const p = s.prices.get(t).page; return p.retail || p.keys; }) || hits[0];
  const old = (t, age) => !(Date.now() - s.prices.get(t)?.at < age);
  return {pasted, page: slug && s.prices.get(slug).page, at: slug ? s.prices.get(slug).at : 0, waiting: !slug && tries.some(t => !s.prices.has(t)),
    due: slug ? (old(slug, FRESH) ? [slug] : []) : tries.filter(t => old(t, RETRY))};
}

// "Battlefield 6 Phantom Edition" to "battlefield 6", or '' when it isn't a special edition.
export const standard = name => slugify(name).match(/^(.+)-[a-z0-9]+-edition$/)?.[1].replace(/-/g, ' ') || '';
// A special edition that official stores no longer sell gets the price of the standard one, unless a link was pasted.
function priced(s, g, spot) {
  const r = resolve(s, g.key, spot, g.name), base = standard(g.name);
  if (!base || r.pasted || r.page?.retail || r.page?.free) return r;
  const b = resolve(s, '', spot, base);
  return {...r, page: b.page?.retail ? {...b.page, standard: true} : r.page, due: [...r.due, ...b.due]};
}

const extrasOf = (s, g) => (s.extras.get(g.igdb) || []).flatMap(name => [...g.spots].map(spot => ({name, spot})));
const cheapest = p => Math.min(...[p.retail, p.keys].filter(n => n > 0));

// Everything the app shows. Also notes the starting price of games newly on the wishlist.
export async function view(env, user) {
  const s = await read(env.DB, user), out = {}, due = new Set(), starts = [], wished = new Set();
  let time = 0;
  for (const g of s.games) {
    const platforms = [], seen = new Set();
    for (const spot of [...g.spots, ...Object.keys(ENDINGS).filter(x => !g.spots.has(x))]) {
      const mine = g.spots.has(spot), r = priced(s, g, spot), free = FREE.has(g.key) || r.page?.free;
      if (mine) { r.due.forEach(x => due.add(x)); time = Math.max(time, r.at); }
      if (!r.page) {
        if (mine && free) platforms.push({platform: spot, start: 0, ...NOTHING});
        else if (mine && r.waiting) platforms.push({platform: spot, pending: true});
        continue;
      }
      if (!mine && seen.has(r.page.url)) continue;       // one page can cover PS4 and PS5
      seen.add(r.page.url);
      let start = 0;
      if (g.wished.has(spot) && !free && !r.page.standard) {
        const at = g.key + '/' + spot; wished.add(at);
        start = s.links.get(at)?.start || 0;
        if (!start && (r.page.retail || r.page.keys)) starts.push([g.key, spot, start = cheapest(r.page)]);
      }
      platforms.push({platform: spot, start, ...r.page, ...(free ? NOTHING : {})});
    }
    const extras = extrasOf(s, g).map(x => ({x, page: resolve(s, g.key, x.spot, x.name, true).page})).filter(x => x.page)
      .map(({x, page}) => ({platform: x.spot, name: x.name, ...page}));
    out[g.key] = {platforms, extras};
  }
  for (const [at, l] of s.links) if (l.start && !wished.has(at)) starts.push([l.game, l.spot, 0]);
  if (starts.length) await env.DB.prepare(`INSERT INTO price_links (user, game, spot, start)
    SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?) WHERE true
    ON CONFLICT (user, game, spot) DO UPDATE SET start = excluded.start`).bind(user, JSON.stringify(starts)).run();
  return {ready: true, prices: out, time, due: due.size};
}

// Look up what is missing or old: across all games, or everything about one game when its page is opened.
export async function refresh(env, user, id) {
  let s = await read(env.DB, user);
  const only = id ? s.games.find(g => g.ids.includes(id)) : null;
  if (id && !only) return {left: 0, ok: true};
  if (only?.igdb && env.IGDB_CLIENT_ID && env.IGDB_CLIENT_SECRET) { await findExtras(env, only.igdb); s = await read(env.DB, user); }
  const due = new Set();
  for (const g of only ? [only] : s.games) {
    for (const spot of only ? new Set([...g.spots, ...Object.keys(ENDINGS)]) : g.spots) priced(s, g, spot).due.forEach(x => due.add(x));
    if (only) for (const x of extrasOf(s, g)) resolve(s, g.key, x.spot, x.name, true).due.forEach(y => due.add(y));
  }
  const batch = [...due].slice(0, only ? PAGE_BATCH : BATCH);
  if (!batch.length) return {left: 0, ok: true};
  const ok = !!await lookup(env, batch).catch(e => console.log('gg.deals: ' + e.message));
  return {left: ok ? due.size - batch.length : due.size, ok};
}
