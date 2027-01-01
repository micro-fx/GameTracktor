// The Xbox Game Pass list, from Microsoft's public catalogue. It needs no key, but isn't documented, so it may change.
// The timer renews one shared list a day, in small steps. Each person's switch, plan and platforms are saved separately.
const CATALOG = 'https://catalog.gamepass.com', MARKET = 'PL', DAY = 864e5, BATCH = 150;
const CONSOLE = 'ConsoleGen8;ConsoleGen9';
export const PLANS = ['essential', 'premium', 'ultimate', 'pc'], PLAY = ['Xbox', 'PC'];
// Plan, where it is played, list id, and the product id of the plan.
const LISTS = [
  ['ultimate', '97c6c862-d28a-4907-a3d5-c401f2296a53', 'cfq7ttc0khs0'],
  ['premium', '09a72c0d-c466-426a-9580-b78955d8173a', 'cfq7ttc0p85b'],
  ['essential', '34031711-5a70-4196-bab7-45757dc2294e', 'cfq7ttc0k5dj']
].flatMap(([plan, id, sub]) => [[plan, 'Xbox', id, `&platformContext=${encodeURIComponent(CONSOLE)}&subscriptionContext=${sub}`], [plan, 'PC', id, `&platformContext=pc&subscriptionContext=${sub}`]]);
// PC Game Pass has its own list, without the EA Play games that come with it. The last two are the games leaving soon.
const OLD_LISTS = [['pc', 'PC', 'fdd9e2a7-0fee-49f6-ad69-4354098401ff'], ['pc', 'PC', '1d33fbb9-b895-4732-a8ca-a55c8b99fa2c'],
  ['soon', 'Xbox', '393f05bf-e596-4ef6-9487-6d4fa0eab987'], ['soon', 'PC', 'cc7fc951-d00f-410e-9e02-5e4628e04163']];

export async function tables(db) {
  await db.batch([
    // name: 'lists' holds which games are in which plan, 'catalog' the finished list.
    'CREATE TABLE IF NOT EXISTS gamepass (name TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS gamepass_products (id TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)',
    `CREATE TABLE IF NOT EXISTS gamepass_users (user TEXT PRIMARY KEY, active INTEGER NOT NULL, plan TEXT NOT NULL, play TEXT NOT NULL)`
  ].map(q => db.prepare(q)));
}

// "Diablo® IV PC" and "Call of Duty®: WWII (Windows)" are the same games as on Xbox. "(Game Preview)" is early access.
// PlayStation names end in "PS4 & PS5", with or without brackets.
const TAGS = /[\s:|–-]*(\((game preview|pc|windows( 10)?|xbox one|xbox series x\|s)\)|\b(for )?(windows( 10)?( edition)?( \+ launcher)?|xbox)|\b(for )?pc( edition)?|\bconsole( edition)?|\bxbox one( version| edition)?|\bxbox series x\|s|\bcross-gen (bundle|edition)|\b(digital )?standard( edition)?|[[(]?\bPS[45]( ?[&+] ?PS[45])?( version| free upgrade)?[\])]?|\bplaystation ?[45] edition|\((playstation plus|cusa\d+)\))$/i;
export function title(name) {
  let t = name.replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
  for (let was = ''; was !== t;) { was = t; t = t.replace(TAGS, '').trim() || was; }
  return t.slice(0, 120);
}
// Editions that hold the same game share a key. public/index.html has the same rule.
export const key = name => title(name).replace(/[\s:–(-]+(goty|game of the year|((digital )?deluxe|ultimate|gold|premium|complete|goty|game of the year|special|anniversary|legacy|elite|celebration|juggernaut|voidheart|marching fire|ea play|year \d|20\d\d) edition\)?)$/i, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Microsoft's genres, by the names IGDB uses for the rest of the library.
export const GENRES = {'Action & adventure': 'Adventure', 'Role playing': 'Role-playing (RPG)', Simulation: 'Simulator', Platformer: 'Platform', 'Racing & flying': 'Racing', Sports: 'Sport',
  'Puzzle & trivia': 'Puzzle', 'Card & board': 'Card & Board Game', 'Multi-Player Online Battle Arena': 'MOBA', Shooter: 'Shooter', Strategy: 'Strategy', Fighting: 'Fighting', Music: 'Music'};

export async function ask(path, body) {
  const r = await fetch(CATALOG + path, {signal: AbortSignal.timeout(20000), ...(body && {method: 'POST', body: JSON.stringify(body),
    headers: {'Content-Type': 'application/json', 'calling-app-name': 'web', 'calling-app-version': '1', 'MS-CV': 'AAAAAAAAAAAAAAAA.1'}})});
  if (!r.ok) throw new Error('game pass ' + r.status);
  return r.json();
}
export const list = async path => (await ask(path + `&language=en-us&market=${MARKET}`)).map(x => x.id).filter(Boolean);
const save = (db, name, data) => db.prepare('INSERT OR REPLACE INTO gamepass (name, data, at) VALUES (?,?,?)').bind(name, JSON.stringify(data), Date.now()).run();

async function buildLists(db) {
  const found = await Promise.all([...LISTS.map(async ([plan, spot, id, more]) => [plan, spot, await list(`/sigls/v3?id=${id}${more}`)]),
    ...OLD_LISTS.map(async ([plan, spot, id]) => [plan, spot, await list(`/sigls/v2?id=${id}`)])]);
  // An empty plan is a fault, not an empty Game Pass. The old list stays.
  if (found.some(([plan, , ids]) => plan !== 'soon' && !ids.length)) throw new Error('game pass: empty list');
  const games = {};
  for (const [plan, spot, ids] of found) for (const id of ids) {
    if (plan === 'soon' && !games[id]) continue;
    const at = (games[id] ||= {})[spot] ||= [];
    if (!at.includes(plan)) at.push(plan);
  }
  await save(db, 'lists', games);
}

export function poster(p) {
  const image = String(p.posterImage?.uri || p.tileImage?.uri || '').replace(/^\/\//, 'https://');
  return image.startsWith('https://store-images.s-microsoft.com/') ? image + '?w=360' : '';
}
// What is kept of one product, or null when it is an add-on or unknown.
function tidy(p) {
  if (!p?.name || p.productKind !== 'GAME') return null;
  const released = Math.floor(Date.parse(p.releaseDate) / 1000) || 0;
  const ends = Object.values(p.passDataByProductId || {}).map(x => Math.floor(Date.parse(x.exitDateUtc) / 1000) || 0).filter(t => t * 1000 > Date.now());
  return {name: title(p.name), image: poster(p),
    genres: [...new Set((p.categories || []).map(c => GENRES[c]).filter(Boolean))], released: released < 4e9 && released > 0 ? released : 0, ends: ends.length ? Math.min(...ends) : 0};
}

async function buildProducts(db, ids) {
  const {Products} = await ask(`/v3/products?market=${MARKET}&language=en-us&hydration=MobileLowAmber0`, {Products: ids});
  if (!Products) throw new Error('game pass: no products');
  await db.prepare(`INSERT OR REPLACE INTO gamepass_products (id, data, at) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), ? FROM json_each(?)`)
    .bind(Date.now(), JSON.stringify(ids.map(id => [id, JSON.stringify(tidy(Products[id]))]))).run();
}

// One entry per game: Xbox and PC versions are often separate products.
async function buildCatalog(db, lists) {
  const {results} = await db.prepare('SELECT id, data FROM gamepass_products ORDER BY id').all(), games = new Map();
  for (const r of results) {
    const p = JSON.parse(r.data), at = lists[r.id];
    if (!p || !at) continue;
    const k = key(p.name) || r.id, g = games.get(k);
    if (!g) { games.set(k, {ids: [r.id], ...p, at}); continue; }
    g.ids.push(r.id); g.image ||= p.image; g.ends ||= p.ends;
    if (p.name.length < g.name.length) g.name = p.name;
    if (p.released && (!g.released || p.released < g.released)) g.released = p.released;
    g.at = Object.fromEntries(PLAY.map(s => [s, [...new Set([...g.at[s] || [], ...at[s] || []])]]));
  }
  await save(db, 'catalog', [...games.values()]);
}

// Does one piece of the daily work. Returns false when everything is up to date.
export async function step(env) {
  await tables(env.DB);
  const at = Object.fromEntries((await env.DB.prepare('SELECT name, at FROM gamepass').all()).results.map(r => [r.name, r.at]));
  if (!(Date.now() - at.lists < DAY)) { await buildLists(env.DB); return true; }
  if (at.catalog >= at.lists) return false;
  const {results} = await env.DB.prepare(`SELECT k.key AS id FROM gamepass g, json_each(g.data) k LEFT JOIN gamepass_products p ON p.id = k.key
    WHERE g.name = 'lists' AND (p.id IS NULL OR p.at < g.at) LIMIT ?`).bind(BATCH).all();
  if (results.length) await buildProducts(env.DB, results.map(r => r.id));
  else await buildCatalog(env.DB, JSON.parse((await env.DB.prepare(`SELECT data FROM gamepass WHERE name = 'lists'`).first()).data));
  return true;
}

// What the app shows. The games are left out when the app already has this version of the list.
export async function view(db, user, have) {
  await tables(db);
  const me = await db.prepare('SELECT active, plan, play FROM gamepass_users WHERE user = ?').bind(user).first();
  const out = {on: !!me?.active, plan: me?.plan || 'ultimate', play: me?.play.split(',') || PLAY, ready: false, tag: '', games: []};
  if (!out.on) return out;
  const at = (await db.prepare(`SELECT at FROM gamepass WHERE name = 'catalog'`).first())?.at;
  if (!at) return out;
  out.ready = true; out.tag = [at, out.plan, out.play].join('|');
  if (have === out.tag) { delete out.games; return out; }
  const all = JSON.parse((await db.prepare(`SELECT data FROM gamepass WHERE name = 'catalog'`).first()).data);
  out.games = all.flatMap(({at: where, ...g}) => {
    const spots = out.play.filter(s => where[s]?.includes(out.plan));
    if (!spots.length) return [];
    // Most games carry some far-off end date. It only means something for the ones Microsoft lists as leaving.
    const soon = spots.some(s => where[s].includes('soon'));
    return [{...g, spots, soon, ends: soon ? g.ends : 0}];
  });
  return out;
}
