import {valid, STATUSES} from '../games.js';
import {tables, view, connect, sync, settle, ready} from '../playstation.js';
import {chunks} from '../playnite.js';
import {key} from '../gamepass.js';

export async function onRequestGet({env, data}) {
  await tables(env.DB);
  await settle(env.DB, data.email);      // games added from Playnite or by hand since the last sync
  return Response.json(await view(env, data.email));
}

// Connect with the code from Sony, sync now, or add, skip or put back games.
export async function onRequestPost({request, env, data}) {
  const body = await request.json().catch(() => null), db = env.DB, user = data.email;
  const ids = v => Array.isArray(v) && v.length <= 5000 && v.every(x => typeof x === 'string');
  await tables(db);
  try {
    if (typeof body?.code === 'string') { if (!ready(env)) return Response.json({error: 'PlayStation isn’t set up in Cloudflare yet.'}, {status: 400}); await connect(env, user, body.code); }
    else if (body?.sync === true) {
      const row = await db.prepare('SELECT last FROM playstation WHERE user = ?').bind(user).first();
      if (row && Date.now() - row.last > 6e4) await sync(env, user);      // at most once a minute
    }
    else if (Array.isArray(body?.add) && body.add.length <= 5000) { await settle(db, user); await add(db, user, body.add); await settle(db, user); }
    else if (ids(body?.skip)) await move(db, user, body.skip, 'new', 'skipped');
    else if (ids(body?.back)) await move(db, user, body.back, 'skipped', 'new');
    else return Response.json({error: 'Bad request'}, {status: 400});
  } catch (e) {
    if (!e.told) throw e;
    return Response.json({error: e.message}, {status: e.status});
  }
  return Response.json(await view(env, user));
}

// Disconnect: the sign-in is deleted. Games and their hours stay in the Library, and added and skipped ones are remembered.
export async function onRequestDelete({env, data}) {
  await tables(env.DB);
  await env.DB.batch([env.DB.prepare('DELETE FROM playstation WHERE user = ?').bind(data.email),
    env.DB.prepare(`DELETE FROM playstation_items WHERE user = ? AND state = 'new'`).bind(data.email)]);
  return Response.json(await view(env, data.email));
}

const move = (db, user, ids, from, to) => db.prepare(`UPDATE playstation_items SET state = ? WHERE user = ? AND state = ? AND id IN (SELECT value FROM json_each(?))`)
  .bind(to, user, from, JSON.stringify(ids)).run();

// Only makes the entries. settle() then puts the hours on them.
async function add(db, user, picked) {
  const waiting = new Set((await db.prepare(`SELECT id FROM playstation_items WHERE user = ? AND state = 'new'`).bind(user).all()).results.map(r => r.id));
  const {results: games} = await db.prepare(`SELECT id, name, list, platform, image, genre, about, info, edition, note, typed FROM games WHERE user = ?`).bind(user).all();
  const wished = new Map(), known = new Map(), plus = new Map(), rows = [], links = [];
  for (const g of games) {
    const k = key(g.name);
    if (g.list === 'wish') wished.set(g.platform + k, g);
    if (!known.has(k) || g.list === 'owned') known.set(k, g);
  }
  for (const p of picked) {
    if (typeof p?.name !== 'string' || !waiting.delete(p.id)) continue;
    const k = key(p.name), list = p.list === 'plus' ? 'plus' : 'owned';
    // PS4 and PS5 versions of a PS Plus game become one entry.
    const twice = list === 'plus' && plus.get(k);
    if (twice) { if (p.platform === 'PS5') twice.platform = 'PS5'; links.push([p.id, twice.id]); continue; }
    // A PS Plus game isn't bought, so a wish for it stays.
    const wish = list === 'owned' && wished.get(p.platform + k), twin = wish || known.get(k);
    // Details are copied from the same game on another platform, which also shows the two together. Without one, the app finds them by name.
    const g = {id: wish?.id || crypto.randomUUID(), name: p.name, list, platform: p.platform, format: p.format, status: STATUSES.includes(p.status) ? p.status : 'backlog',
      image: twin?.image || '', genre: twin?.genre || '', about: twin?.about || '', info: twin?.info || '', edition: wish?.edition || '', note: wish?.note || '', typed: wish?.typed || 0};
    if (!valid(g)) continue;
    wished.delete(p.platform + k);          // one wish becomes one game
    g.name = g.name.trim(); rows.push(g); links.push([p.id, g.id]);
    if (list === 'plus') plus.set(k, g);
  }
  if (!rows.length) return;
  const columns = ['id', 'name', 'list', 'platform', 'format', 'image', 'status', 'genre', 'about', 'info', 'edition', 'note', 'typed'];
  await db.batch([
    ...chunks(rows, 300).map(list => db.prepare(`INSERT OR REPLACE INTO games (user, ${columns.join(', ')}) SELECT ?, ${columns.map(c => `json_extract(value, '$.${c}')`).join(', ')} FROM json_each(?)`).bind(user, JSON.stringify(list))),
    ...chunks(links).map(list => db.prepare(`UPDATE playstation_items SET state = 'added', game = t.game FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS game FROM json_each(?2)) AS t
      WHERE playstation_items.user = ?1 AND playstation_items.id = t.id`).bind(user, JSON.stringify(list)))
  ]);
}
