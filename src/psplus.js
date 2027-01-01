// The PlayStation Plus list for Poland, from playstation.com. It needs no key, but isn't documented, so it may change.
// It renews once a day in small steps, like the Game Pass list, while someone has PS Plus switched on.
import {title, key} from './gamepass.js';
import {tables as playstationTables} from './playstation.js';

const DAY = 864e5;
export const PLANS = ['essential', 'extra', 'premium'], PLAY = ['PS5', 'PS4'];
// Each list, and the first plan that has it. A higher plan has everything of the ones below it.
const LISTS = {'plus-monthly-games-list': 0, 'plus-games-list': 1, 'ubisoft-classics-list': 1, 'plus-classics-list': 2};

export async function tables(db) {
  await db.batch([
    // name: one of the lists above, or 'catalog' for the finished list.
    'CREATE TABLE IF NOT EXISTS psplus (name TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS psplus_users (user TEXT PRIMARY KEY, active INTEGER NOT NULL, plan TEXT NOT NULL, play TEXT NOT NULL)'
  ].map(q => db.prepare(q)));
}

// Sony's genres, by the names IGDB uses for the rest of the library.
const GENRES = {ADVENTURE: 'Adventure', ROLE_PLAYING_GAMES: 'Role-playing (RPG)', SHOOTER: 'Shooter', SIMULATION: 'Simulator', SIMULATOR: 'Simulator', RACING: 'Racing', PUZZLE: 'Puzzle',
  STRATEGY: 'Strategy', SPORTS: 'Sport', ARCADE: 'Arcade', FIGHTING: 'Fighting', 'MUSIC/RHYTHM': 'Music'};

function tidy(g) {
  const name = title(String(g?.nameEn || g?.name || '')), spots = PLAY.filter(s => g?.device?.includes(s));
  // "PPSA23801_00" in the product id is the game. Sony's concept id isn't used, because it can cover a whole series.
  const id = String(g?.productId || '').split('-')[1];
  if (!name || !/^\w{1,30}$/.test(id) || !spots.length) return null;
  const image = String(g.imageUrl || '');
  // IGDB has no plain action genre. Action games are Adventure here, as on the Game Pass list.
  const genres = [...new Set((g.genre || []).map(x => GENRES[x]).filter(Boolean))];
  // Dates are midnight in Poland, which is the evening before in UTC.
  const day = Math.floor((Date.parse(g.releaseDate) + 72e5) / DAY) * 86400 || 0;
  return {id, name, image: image.startsWith('https://image.api.playstation.com/') ? image.split('?')[0] + '?w=360' : '',
    genres: genres.length ? genres : g.genre?.includes('ACTION') ? ['Adventure'] : [], released: day > 0 && day < 4e9 ? day : 0, spots};
}

const save = (db, name, data) => db.prepare('INSERT OR REPLACE INTO psplus (name, data, at) VALUES (?,?,?)').bind(name, JSON.stringify(data), Date.now()).run();

async function buildList(db, name) {
  const r = await fetch('https://www.playstation.com/bin/imagic/gameslist?locale=pl-pl&categoryList=' + name, {signal: AbortSignal.timeout(20000)});
  if (!r.ok) throw new Error('ps plus ' + r.status);
  const games = (await r.json()).flatMap(x => x.games || []).map(tidy).filter(Boolean);
  // An empty list is a fault, not an empty PS Plus. The old one stays. Only the few monthly games may be missing for a while.
  if (!games.length && LISTS[name]) throw new Error('ps plus: empty list');
  await save(db, name, games);
}

// One entry per game: PS4 and PS5 versions, and editions, are often separate. at: the first plan that has it, by console.
async function buildCatalog(db) {
  const {results} = await db.prepare(`SELECT name, data FROM psplus WHERE name != 'catalog'`).all(), games = new Map(), byId = new Map();
  for (const r of results) if (r.name in LISTS) for (const {id, spots, ...p} of JSON.parse(r.data)) {
    const k = key(p.name) || id, g = byId.get(id) || games.get(k) || {ids: [], ...p, at: {}};
    games.set(k, g); byId.set(id, g);
    if (!g.ids.includes(id)) g.ids.push(id);
    g.image ||= p.image;
    if (p.name.length < g.name.length) g.name = p.name;
    if (p.released && (!g.released || p.released < g.released)) g.released = p.released;
    for (const s of spots) g.at[s] = Math.min(g.at[s] ?? 9, LISTS[r.name]);
  }
  await save(db, 'catalog', [...new Set(games.values())]);
}

// Does one piece of the daily work. Returns false when everything is up to date.
export async function step(env) {
  await tables(env.DB);
  const at = Object.fromEntries((await env.DB.prepare('SELECT name, at FROM psplus').all()).results.map(r => [r.name, r.at]));
  const old = Object.keys(LISTS).find(name => !(Date.now() - at[name] < DAY));
  if (old) await buildList(env.DB, old);
  else if (Object.keys(LISTS).some(name => !(at.catalog >= at[name]))) await buildCatalog(env.DB);
  else return false;
  return true;
}
// The timer has nothing to do while nobody uses PS Plus.
export async function tick(env) {
  await tables(env.DB);
  return !!await env.DB.prepare('SELECT 1 FROM psplus_users WHERE active = 1').first() && step(env);
}

// What the app shows. The games are left out when the app already has this version of the list.
// claimed: saved games that Playnite or PlayStation says came from PS Plus. They stay yours to play when they leave the list.
export async function view(db, user, have) {
  await tables(db); await playstationTables(db);
  const me = await db.prepare('SELECT active, plan, play FROM psplus_users WHERE user = ?').bind(user).first();
  const out = {on: !!me?.active, plan: me?.plan || 'extra', play: [me?.play || 'PS5'], ready: false, tag: '', claimed: [], games: []};
  if (!out.on) return out;
  out.claimed = (await db.prepare(`SELECT game FROM sync_items WHERE user = ?1 AND plus = 1 AND state = 'added' AND game != ''
    UNION SELECT game FROM playstation_items WHERE user = ?1 AND plus = 1 AND state = 'added' AND game != ''`).bind(user).all()).results.map(r => r.game);
  const at = (await db.prepare(`SELECT at FROM psplus WHERE name = 'catalog'`).first())?.at;
  if (!at) return out;
  out.ready = true; out.tag = [at, out.plan, out.play].join('|');
  if (have === out.tag) { delete out.games; return out; }
  const all = JSON.parse((await db.prepare(`SELECT data FROM psplus WHERE name = 'catalog'`).first()).data), rank = PLANS.indexOf(out.plan);
  // A PS5 also plays PS4 games.
  const consoles = out.play[0] === 'PS4' ? ['PS4'] : PLAY;
  out.games = all.flatMap(({at: where, ...g}) => {
    const spots = consoles.filter(s => where[s] <= rank);
    return spots.length ? [{...g, spots, soon: false, ends: 0}] : [];
  });
  return out;
}
