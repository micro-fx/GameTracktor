// Playnite sync. The add-on on a PC sends that person's whole Playnite library here. New games wait in sync_items
// until they are added or skipped in the app; playtime of games already added is updated straight away.
import {table as gamesTable, PLATS, EXTRAS, STATUSES, minutes, moment} from './games.js';
import {norm} from './prices.js';

const MAX_GAMES = 10000, MAX_BYTES = 5e6;
const reply = (status, body) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});

export async function tables(db) {
  await gamesTable(db);
  await db.batch([
    // One key per person. Only its hash is kept, so the key can't be read back.
    // out: games on platforms the app doesn't have.
    `CREATE TABLE IF NOT EXISTS sync_keys (user TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, last INTEGER NOT NULL DEFAULT 0, out INTEGER NOT NULL DEFAULT 0)`,
    // id: the game's id in Playnite. state: 'new', 'skipped' or 'added'. game: the id of the added game.
    `CREATE TABLE IF NOT EXISTS sync_items (user TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, extra TEXT NOT NULL,
      status TEXT NOT NULL, minutes INTEGER NOT NULL, state TEXT NOT NULL, game TEXT NOT NULL DEFAULT '', PRIMARY KEY (user, id))`
  ].map(q => db.prepare(q)));
  // plus: 1 when the game came from PS Plus instead of being bought. Added to databases made before it existed.
  // last: when it was last played, in seconds.
  for (const column of ['plus', 'last']) {
    try { await db.prepare(`ALTER TABLE sync_items ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`).run(); }
    catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  }
}

export const hash = async key => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))].map(b => b.toString(16).padStart(2, '0')).join('');

function tidy(g) {
  if (!g || typeof g.id !== 'string' || !g.id || g.id.length > 200 || typeof g.name !== 'string' || !g.name.trim() || !PLATS.includes(g.platform)) return null;
  return {id: g.id, name: g.name.trim().slice(0, 120), platform: g.platform, extra: EXTRAS[g.platform]?.includes(g.extra) ? g.extra : '',
    status: STATUSES.includes(g.status) ? g.status : 'backlog', minutes: minutes(g.minutes) || 0, plus: g.plus === true ? 1 : 0, last: moment(g.last) || 0};
}

// Rows are sent as one JSON value, because Cloudflare limits how many queries a request may run.
export const chunks = (list, n = 500) => Array.from({length: Math.ceil(list.length / n)}, (_, i) => list.slice(i * n, i * n + n));

export async function receive(request, env) {
  if (request.method !== 'POST') return reply(405, {error: 'Send games with POST.'});
  if (!env.DB) return reply(500, {error: 'Server is not set up yet.'});
  const key = request.headers.get('Authorization')?.match(/^Bearer ([\w-]{43})$/)?.[1];
  if (!key) return reply(401, {error: 'Wrong key'});
  await tables(env.DB);
  const user = (await env.DB.prepare('SELECT user FROM sync_keys WHERE hash = ?').bind(await hash(key)).first())?.user;
  if (!user) return reply(401, {error: 'Wrong key'});
  if (Number(request.headers.get('Content-Length')) > MAX_BYTES) return reply(413, {error: 'Too many games'});
  const body = await request.json().catch(() => null);
  if (!Array.isArray(body?.games)) return reply(400, {error: 'Bad request'});
  if (body.games.length > MAX_GAMES) return reply(413, {error: 'Too many games'});
  const sent = [...new Map(body.games.map(tidy).filter(Boolean).map(g => [g.id, g])).values()];
  return reply(200, await merge(env.DB, user, sent, minutes(body.out) || 0));
}

async function merge(db, user, sent, out) {
  const old = new Map((await db.prepare('SELECT id, name, platform, extra, status, minutes, state, game, plus, last FROM sync_items WHERE user = ?').bind(user).all()).results.map(r => [r.id, r]));
  const {results: owned} = await db.prepare(`SELECT id, name, list, platform, extra FROM games WHERE user = ? AND list IN ('owned', 'pass', 'plus')`).bind(user).all();
  const linked = new Set([...old.values()].map(r => r.game).filter(Boolean)), free = new Map();
  const put = g => { const k = g.platform + norm(g.name); free.set(k, [...free.get(k) || [], g]); };
  // A Game Pass game is one entry for Xbox and PC, where Playnite calls its store Xbox.
  for (const g of owned) if (!linked.has(g.id)) { if (g.list === 'pass') { put({...g, platform: 'PC', extra: 'Xbox'}); put({...g, platform: 'Xbox', extra: ''}); }
    // So is a PS Plus game, for PS4 and PS5.
    else if (g.list === 'plus') { put({...g, platform: 'PS5', extra: ''}); put({...g, platform: 'PS4', extra: ''}); } else put(g); }
  // A game you had already typed in yourself, on the same platform and store, is linked instead of suggested.
  const names = new Map();
  for (const g of sent) names.set(g.platform + norm(g.name), (names.get(g.platform + norm(g.name)) || 0) + 1);
  const mine = g => {
    const list = (free.get(g.platform + norm(g.name)) || []).filter(x => !linked.has(x.id));
    const n = [list.findIndex(x => x.extra === g.extra), list.findIndex(x => !x.extra || !g.extra),
      // Playnite often can't tell Switch 1 from Switch 2. With one such game in Playnite, it is the same one.
      g.platform === 'Switch' && names.get(g.platform + norm(g.name)) === 1 && list.length ? 0 : -1].find(i => i >= 0) ?? -1;
    if (n < 0) return '';
    linked.add(list[n].id);
    return list[n].id;
  };
  const rows = [], played = new Map(), recent = new Map(), times = new Set();
  let fresh = 0;
  for (const g of sent) {
    const was = old.get(g.id), row = {...g, state: was?.state || 'new', game: was?.game || ''};
    if (row.state === 'new') { row.game = mine(g); if (row.game) row.state = 'added'; else if (!was) fresh++; }
    if (row.game && (!was?.game || was.minutes !== g.minutes || was.last !== g.last)) times.add(row.game);
    if (row.game) recent.set(row.game, Math.max(recent.get(row.game) || 0, g.last));
    if (row.game) played.set(row.game, (played.get(row.game) || 0) + g.minutes);      // PS4 and PS5 versions of a PS Plus game are one entry
    if (!was || Object.keys(row).some(k => row[k] !== was[k])) rows.push(row);
  }
  const still = new Set(sent.map(g => g.id));
  // Games no longer in Playnite stop waiting. An empty list is more likely a fault than an empty library.
  const gone = sent.length ? [...old.values()].filter(r => r.state === 'new' && !still.has(r.id)).map(r => r.id) : [];
  await db.batch([
    // Something added or skipped in the app while this ran keeps its state.
    ...chunks(rows).map(list => db.prepare(`INSERT INTO sync_items (user, id, name, platform, extra, status, minutes, state, game, plus, last)
      SELECT ?1, json_extract(value, '$.id'), json_extract(value, '$.name'), json_extract(value, '$.platform'), json_extract(value, '$.extra'),
        json_extract(value, '$.status'), json_extract(value, '$.minutes'), json_extract(value, '$.state'), json_extract(value, '$.game'), json_extract(value, '$.plus'), json_extract(value, '$.last') FROM json_each(?2) WHERE true
      ON CONFLICT (user, id) DO UPDATE SET name = excluded.name, platform = excluded.platform, extra = excluded.extra, status = excluded.status, minutes = excluded.minutes, plus = excluded.plus, last = excluded.last,
        state = CASE WHEN state = 'new' THEN excluded.state ELSE state END, game = CASE WHEN state = 'new' THEN excluded.game ELSE game END`).bind(user, JSON.stringify(list))),
    ...chunks([...times].map(id => [id, played.get(id), recent.get(id)])).map(list => db.prepare(`UPDATE games SET minutes = t.minutes, last = max(games.last, t.last) FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS minutes, json_extract(value, '$[2]') AS last FROM json_each(?2)) AS t
      WHERE games.user = ?1 AND games.id = t.id`).bind(user, JSON.stringify(list))),
    ...(gone.length ? [db.prepare(`DELETE FROM sync_items WHERE user = ? AND state = 'new' AND id IN (SELECT value FROM json_each(?))`).bind(user, JSON.stringify(gone))] : []),
    db.prepare('UPDATE sync_keys SET last = ?, out = ? WHERE user = ?').bind(Date.now(), out, user)
  ]);
  const {n} = await db.prepare(`SELECT COUNT(*) AS n FROM sync_items WHERE user = ? AND state = 'new'`).bind(user).first();
  return {fresh, waiting: n};
}

// What the app shows: whether a PC is connected, and the games waiting or skipped.
export async function view(db, user) {
  const key = await db.prepare('SELECT last, out FROM sync_keys WHERE user = ?').bind(user).first();
  if (!key) return {connected: false, last: 0, left: 0, items: []};
  const {results} = await db.prepare(`SELECT id, name, platform, extra, status, minutes, state, plus FROM sync_items WHERE user = ? AND state != 'added'`).bind(user).all();
  return {connected: true, last: key.last, left: key.out, items: results.map(({state, ...g}) => ({...g, plus: !!g.plus, format: 'Digital', image: '', skipped: state === 'skipped'}))};
}
