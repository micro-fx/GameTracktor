// The Discover page: the same lists for everyone, built from IGDB and priced by GG.deals.
// A timer (see wrangler.jsonc) rebuilds them and checks a few old prices each time it runs.
import {hasIgdb, igdb as request, cover, names, shorten} from './igdb.js';
import {tables as priceTables, lookup, guesses, norm, FREE, FRESH, RETRY} from './prices.js';
import {key} from './gamepass.js';
import {gamePass, psPlus} from './upcoming.js';

// IGDB allows 4 requests a second.
const igdb = async (...a) => { const r = await request(...a); await new Promise(done => setTimeout(done, 250)); return r; };
const DAY = 864e5, TICK = 40;             // GG.deals allows 100 lookups a minute; the rest is left for people using the app
const POOL = 300, SOON = 80, NEW = 21 * DAY;
// IGDB's platform numbers, in the order they are shown.
const SPOTS = [['PC', [6]], ['PS5', [167]], ['PS4', [48]], ['Xbox', [169, 49]], ['Switch 1', [130]], ['Switch 2', [508]]];
const ALL = SPOTS.flatMap(s => s[1]).join(',');
const KINDS = 'game_type = (0,4,8,9,10) & version_parent = null';      // no DLC, editions or bundles
const FIELDS = `fields name,summary,cover.image_id,artworks.image_id,screenshots.image_id,genres.name,themes,platforms,hypes,aggregated_rating,
  first_release_date,release_dates.date,release_dates.human,external_games.url;`;

export async function tables(db) {
  await priceTables(db);
  await db.batch([
    // name: 'week' and 'day' hold the lists, 'watch' the pages to price: [{id, spot, slug}], most popular game first.
    'CREATE TABLE IF NOT EXISTS discover (name TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)',
  ].map(q => db.prepare(q)));
}

// "Dec 31, 2026" is an exact date; "Q2 2027" or "2027" is kept as text.
const vague = human => !human || /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(human) ? '' : human;
const firstSentence = t => { const s = t.match(/^.{20,110}?[.!?](?=\s|$)/)?.[0]; return s || (t.length > 110 ? t.slice(0, 110).replace(/\s+\S*$/, '') + '…' : t); };
function tidy(g) {
  const spots = SPOTS.filter(([, ids]) => ids.some(i => g.platforms?.includes(i))).map(s => s[0]);
  if (!spots.length || !g.cover || !g.first_release_date || g.themes?.includes(42)) return null;      // 42: adults only
  const about = shorten(g.summary), wide = g.artworks?.[0]?.image_id || g.screenshots?.[0]?.image_id;
  return {id: g.id, name: g.name.slice(0, 120), image: cover(g), wide: wide ? 'https://images.igdb.com/igdb/image/upload/t_720p/' + wide + '.jpg' : '',
    spots, released: g.first_release_date, date: vague(g.release_dates?.find(d => d.date === g.first_release_date)?.human),
    genre: names(g.genres)[0] || '', line: firstSentence(about), about, critics: Math.round(g.aggregated_rating || 0), waiting: g.hypes || 0,
    steam: Number(g.external_games?.map(x => String(x.url).match(/store\.steampowered\.com\/app\/(\d{1,9})/)?.[1]).find(Boolean)) || 0};
}
const find = async (env, where) => (await igdb(env, 'games', FIELDS + ' where ' + where)).map(tidy).filter(Boolean);

// Game ids, most popular first. IGDB's measures have different scales, so each counts as a share of its own top game.
async function popular(env, types, limit) {
  const total = new Map();
  for (const type of types) {
    const rows = await igdb(env, 'popularity_primitives', `fields game_id,value; where popularity_type = ${type}; sort value desc; limit ${limit};`);
    for (const r of rows) total.set(r.game_id, (total.get(r.game_id) || 0) + r.value / (rows[0].value || 1));
  }
  return [...total].sort((a, b) => b[1] - a[1]).map(x => x[0]);
}
async function byIds(env, ids) {
  const found = new Map((await find(env, `id = (${ids.join(',')}) & ${KINDS} & platforms = (${ALL}); limit 500;`)).map(g => [g.id, g]));
  return ids.map(id => found.get(id)).filter(Boolean);
}

const save = (env, name, data) => env.DB.prepare('INSERT OR REPLACE INTO discover (name, data, at) VALUES (?,?,?)').bind(name, JSON.stringify(data), Date.now());

// Every Monday: Trending, Critics' picks, and which popular games to check for deals.
async function buildWeek(env) {
  const now = Math.floor(Date.now() / 1000);
  // 1: visits on IGDB, 2: want to play, 3: playing, 5: most players on Steam in a day
  const hot = await popular(env, [1, 2, 3], 100), known = await popular(env, [3, 1, 5], 400);
  if (!hot.length) throw new Error('no trending games');
  const trending = (await byIds(env, hot.slice(0, 100))).slice(0, 30);
  const pool = (await byIds(env, known.slice(0, 500))).filter(g => g.released < now && !FREE.has(norm(g.name))).slice(0, POOL);
  const critics = await find(env, `aggregated_rating >= 80 & aggregated_rating_count >= 4 & first_release_date > ${now - 180 * 86400} & first_release_date <= ${now}
    & ${KINDS} & platforms = (${ALL}); sort aggregated_rating desc; limit 30;`);
  // Every PC page first, since that covers most games, then the consoles.
  const watch = [], seen = new Set();
  const add = (g, spot, slug) => { if (!seen.has(slug)) { seen.add(slug); watch.push({id: g.id, spot, slug}); } };
  for (const g of pool) if (g.spots.includes('PC')) add(g, 'PC', g.steam ? 'app/' + g.steam : guesses(g.name, 'PC')[0] || 'none');
  for (const g of pool) for (const spot of g.spots) if (spot !== 'PC') for (const slug of guesses(g.name, spot)) add(g, spot, slug);
  await env.DB.batch([save(env, 'week', {trending, critics, pool}), save(env, 'watch', watch.filter(w => w.slug !== 'none'))]);
}

// Every day: Coming soon and the highlights at the top.
async function buildDay(env, trending) {
  const now = Math.floor(Date.now() / 1000), base = `& ${KINDS} & platforms = (${ALL})`;
  const next = await find(env, `first_release_date > ${now} & hypes >= 2 ${base}; sort first_release_date asc; limit 100;`);
  const wanted = await find(env, `first_release_date > ${now} & hypes > 0 ${base}; sort hypes desc; limit 40;`);
  // Small games only count with an exact date, or every "sometime this year" would crowd the last day of it.
  const soon = [...new Map([...wanted, ...next.filter(g => !g.date)].map(g => [g.id, g])).values()].sort((a, b) => a.released - b.released).slice(0, SOON);
  if (!soon.length) throw new Error('no upcoming games');
  const hero = [...wanted.filter(g => g.wide).slice(0, 4), ...trending.filter(g => g.wide && g.released <= now && g.released > now - 90 * 86400).slice(0, 4)];
  const mixed = hero.slice(0, 4).flatMap((g, n) => [g, hero[n + 4]]).filter(Boolean);
  await save(env, 'day', {soon, hero: [...new Map(mixed.map(g => [g.id, g])).values()]}).run();
}

// Every two days, or every day while a list is empty: the games on their way to Game Pass and PS Plus, each with its IGDB entry when there is one.
const JOINING = {pass: [gamePass, [169, 49, 6]], plus: [psPlus, [167, 48]]}, RENEW = 2 * DAY, AGAIN = 6 * 36e5;
async function buildJoining(env, name) {
  const [load, platforms] = JOINING[name], list = await load(), hits = new Map();
  // IGDB writes names its own way, so its slug ("nubbys-number-factory") counts too.
  const quote = t => '"' + t.replace(/["\\]/g, '') + '"', slug = t => t.normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (list.length) for (const g of await find(env, `(${list.map(x => `name ~ ${quote(x.name)} | slug = ${quote(slug(x.name))}`).join(' | ')}) & ${KINDS} & platforms = (${platforms.join(',')}); limit 500;`).catch(e => { console.log('joining ' + name + ': ' + e.message); return []; })) {
    const k = key(g.name); hits.set(k, [...hits.get(k) || [], g]);
  }
  await save(env, name, list.map(({on, plan, spots, ...x}) => {
    // Of several games with one name, the one released closest to this one, or else the newest.
    const near = g => x.released ? Math.abs(g.released - x.released) : -g.released;
    const g = (hits.get(key(x.name)) || []).sort((a, b) => near(a) - near(b))[0];
    // Without an IGDB entry, the store's own facts are enough to show it.
    if (!spots.length) spots = g?.spots.filter(s => s.startsWith('PS')) || ['PS5'];
    return {on, plan, spots, game: g || {id: name + '-' + key(x.name), name: x.name, image: x.image, wide: '', spots, released: x.released, date: x.released ? '' : 'TBD', genre: x.genre, line: '', about: '', critics: 0, waiting: 0}};
  })).run();
}
// A source that fails keeps its old list, and is tried again after six hours.
async function joining(env) {
  const at = Object.fromEntries((await env.DB.prepare(`SELECT name, at, data = '[]' AS empty FROM discover WHERE name IN ('pass', 'plus')`).all()).results.map(r => [r.name, r]));
  for (const name of Object.keys(JOINING)) {
    const wait = at[name] && !at[name].empty ? RENEW : DAY;
    if (Date.now() - at[name]?.at < wait) continue;
    try { await buildJoining(env, name); }
    catch (e) {
      console.log('joining ' + name + ': ' + e.message);
      await env.DB.prepare(`INSERT INTO discover (name, data, at) VALUES (?, '[]', ?) ON CONFLICT (name) DO UPDATE SET at = excluded.at`).bind(name, Date.now() - wait + AGAIN).run();
    }
    return true;
  }
  return false;
}

const lastMonday = () => { const d = new Date(); d.setUTCHours(4, 0, 0, 0); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d > Date.now() ? d - 7 * DAY : +d; };
const today = () => { const d = new Date(); d.setUTCHours(4, 0, 0, 0); return d > Date.now() ? d - DAY : +d; };

// Rebuild the lists that are due. Returns true when it did something.
async function build(env) {
  const at = Object.fromEntries((await env.DB.prepare(`SELECT name, at FROM discover`).all()).results.map(r => [r.name, r.at]));
  if (!(at.week >= lastMonday())) { await buildWeek(env); at.day = 0; }
  else if (at.day >= today()) return false;
  const week = await env.DB.prepare(`SELECT json_extract(data, '$.trending') AS t FROM discover WHERE name = 'week'`).first();
  await buildDay(env, JSON.parse(week.t));
  return true;
}

// Steam's normal prices, to work out discounts on PC. GG.deals has no normal price. Nothing breaks without them.
async function normalPrices(env, slugs) {
  const ids = slugs.filter(s => s.startsWith('app/')).map(s => s.slice(4));
  if (!ids.length) return;
  try {
    const r = await fetch('https://store.steampowered.com/api/appdetails?filters=price_overview&cc=pl&appids=' + ids.join(','), {signal: AbortSignal.timeout(10000)});
    if (!r.ok) throw new Error(r.status);
    const data = await r.json(), list = ids.map(id => [id, data?.[id]?.data?.price_overview]).filter(([, p]) => p?.currency === 'PLN' && p.initial > 0).map(([id, p]) => ['app/' + id, p.initial / 100]);
    if (list.length) await env.DB.prepare(`INSERT OR REPLACE INTO price_highs (slug, high, at, since)
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?, 0 FROM json_each(?) WHERE true`).bind(Date.now(), JSON.stringify(list)).run();
  } catch (e) { console.log('steam: ' + e.message); }
}

// Check the pages whose price is missing or old, a few at a time.
async function price(env) {
  const now = Date.now();
  const {results} = await env.DB.prepare(`SELECT json_extract(w.value, '$.slug') AS slug FROM discover d, json_each(d.data) w
    LEFT JOIN prices p ON p.slug = json_extract(w.value, '$.slug')
    WHERE d.name = 'watch' AND (p.slug IS NULL OR p.at < CASE WHEN p.data = 'null' THEN ? ELSE ? END)
    ORDER BY p.slug IS NOT NULL, w.key LIMIT ?`).bind(now - RETRY, now - FRESH, TICK).all();
  const slugs = results.map(r => r.slug);
  if (!slugs.length || !await lookup(env, slugs)) return;
  await normalPrices(env, slugs);
}

// Runs on the timer.
export async function tick(env) {
  if (!env.DB || !hasIgdb(env)) return;
  await tables(env.DB);
  try { if (await build(env)) return; } catch (e) { console.log('discover: ' + e.message); }
  try { if (await joining(env)) return; } catch (e) { console.log('joining: ' + e.message); }
  if (env.GGDEALS_KEY) await price(env).catch(e => console.log('discover prices: ' + e.message));
}

// Everything the page shows.
export async function view(env) {
  await tables(env.DB);
  const read = async () => Object.fromEntries((await env.DB.prepare(`SELECT name, data FROM discover WHERE name IN ('week', 'day', 'pass', 'plus')`).all()).results.map(r => [r.name, JSON.parse(r.data)]));
  let s = await read();
  if (!s.week || !s.day) { await build(env); s = await read(); }       // just installed: the timer hasn't run yet
  const now = Date.now();
  // On sale: at least 10% under the normal price. Without a known normal price, only a lowest ever price counts.
  // since is 0 when Steam gave the normal price, else when we first saw the page; after three weeks at one price it isn't a sale.
  const {results} = await env.DB.prepare(`SELECT json_extract(w.value, '$.id') AS id, json_extract(w.value, '$.spot') AS spot,
      json_extract(p.data, '$.url') AS url, json_extract(p.data, '$.retail') AS now, json_extract(p.data, '$.low') AS low, h.high AS high, h.since AS since
    FROM discover d, json_each(d.data) w JOIN prices p ON p.slug = json_extract(w.value, '$.slug') LEFT JOIN price_highs h ON h.slug = p.slug
    WHERE d.name = 'watch' AND p.data != 'null' AND json_extract(p.data, '$.retail') > 0
      AND (json_extract(p.data, '$.retail') <= h.high * 0.9 OR (json_extract(p.data, '$.retail') <= json_extract(p.data, '$.low') AND h.since > ?))
    ORDER BY w.key`).bind(now - NEW).all();
  const last = await env.DB.prepare(`SELECT MAX(p.at) AS at FROM discover d, json_each(d.data) w JOIN prices p ON p.slug = json_extract(w.value, '$.slug') WHERE d.name = 'watch'`).first();
  const offers = new Map(), released = new Map(s.week.pool.map(g => [g.id, g.released * 1000]));
  for (const r of results) {
    // A game's first price is also its lowest ever, so a newer game needs a real discount.
    if (r.now > r.high * .9 && now - released.get(r.id) < 365 * DAY) continue;
    const list = offers.get(r.id) || offers.set(r.id, []).get(r.id), old = list.find(o => o.spot === r.spot);
    const offer = {spot: r.spot, now: r.now, was: r.now <= r.high * .9 ? r.high : 0, low: r.low > 0 && r.now <= r.low, url: r.url};
    if (!old) list.push(offer); else if (offer.now < old.now) Object.assign(old, offer);        // Xbox can have several pages
  }
  const games = {}, ids = list => list.map(({steam, ...g}) => { games[g.id] ||= g; return g.id; });
  const out = {hero: ids(s.day.hero), trending: ids(s.week.trending), critics: ids(s.week.critics),
    soon: ids(s.day.soon.filter(g => g.released * 1000 > now)), deals: ids(s.week.pool.filter(g => offers.has(g.id)))};
  // Soonest first, those without a date last. A game leaves once its day has passed.
  const day = Date.parse(new Date().toLocaleDateString('en-CA', {timeZone: 'Europe/Warsaw'})) / 1000;
  for (const name of Object.keys(JOINING)) out[name] = (s[name] || []).filter(x => !x.on || x.on >= day).sort((a, b) => (a.on || 9e9) - (b.on || 9e9))
    .map(({game, ...x}) => ({...x, id: ids([game])[0]}));
  for (const [id, list] of offers) if (games[id]) games[id].deals = list.sort((a, b) => a.now - b.now);
  return {...out, games, dealsAt: last?.at || 0};
}
