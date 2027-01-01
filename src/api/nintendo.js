import {valid, EXTRAS, STATUSES} from '../games.js';
import {tables, view, start, connect, sync, ready} from '../nintendo.js';
import {chunks} from '../playnite.js';
import {norm} from '../prices.js';

export async function onRequestGet({env, data}) {
  await tables(env.DB);
  return Response.json(await view(env, data.email));
}

// Start connecting, finish it with the link from Nintendo, sync now, or add, skip or put back games.
export async function onRequestPost({request, env, data}) {
  const body = await request.json().catch(() => null), db = env.DB, user = data.email;
  const ids = v => Array.isArray(v) && v.length <= 5000 && v.every(x => typeof x === 'string');
  await tables(db);
  try {
    if (body?.start === true) return Response.json({url: await start(env, user)});
    if (typeof body?.link === 'string') { if (!ready(env)) return Response.json({error: 'Nintendo isn’t set up in Cloudflare yet.'}, {status: 400}); await connect(env, user, body.link); }
    else if (body?.sync === true) {
      const row = await db.prepare('SELECT last FROM nintendo WHERE user = ?').bind(user).first();
      if (row && Date.now() - row.last > 6e4) await sync(env, user);      // at most once a minute
    }
    else if (Array.isArray(body?.add) && body.add.length <= 5000) await add(db, user, body.add);
    else if (ids(body?.skip)) await move(db, user, body.skip, 'new', 'skipped');
    else if (ids(body?.back)) await move(db, user, body.back, 'skipped', 'new');
    else return Response.json({error: 'Bad request'}, {status: 400});
  } catch (e) {
    if (!e.told) throw e;
    return Response.json({error: e.message}, {status: e.status});
  }
  return Response.json(await view(env, user));
}

// Disconnect: the sign-in and the day by day history are deleted. Games and their hours stay in the Library, and added and skipped ones are remembered.
export async function onRequestDelete({env, data}) {
  await tables(env.DB);
  await env.DB.batch([...['nintendo', 'nintendo_pairs', 'nintendo_days'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE user = ?`).bind(data.email)),
    env.DB.prepare(`DELETE FROM nintendo_items WHERE user = ? AND state = 'new'`).bind(data.email)]);
  return Response.json(await view(env, data.email));
}

const move = (db, user, ids, from, to) => db.prepare(`UPDATE nintendo_items SET state = ? WHERE user = ? AND state = ? AND id IN (SELECT value FROM json_each(?))`)
  .bind(to, user, from, JSON.stringify(ids)).run();

async function add(db, user, picked) {
  const waiting = new Map((await db.prepare(`SELECT id, minutes, last FROM nintendo_items WHERE user = ? AND state = 'new'`).bind(user).all()).results.map(r => [r.id, r]));
  const {results: games} = await db.prepare(`SELECT id, name, list, platform, image, genre, about, info, edition, note, typed FROM games WHERE user = ?`).bind(user).all();
  const wished = new Map(), known = new Map(), rows = [];
  for (const g of games) {
    if (g.list === 'wish') wished.set(g.platform + norm(g.name), g);
    if (!known.has(norm(g.name)) || g.list === 'owned') known.set(norm(g.name), g);
  }
  for (const p of picked) {
    const item = waiting.get(p?.id);
    if (!item) continue;
    waiting.delete(p.id);
    const k = norm(String(p.name)), wish = wished.get(p.platform + k), twin = wish || known.get(k);
    wished.delete(p.platform + k);          // one wish becomes one game
    // Details are copied from the same game on another platform, which also shows the two together. Without one, the app finds them by name.
    const g = {id: wish?.id || crypto.randomUUID(), name: p.name, list: 'owned', platform: p.platform, format: p.format, extra: EXTRAS[p.platform]?.includes(p.extra) ? p.extra : '',
      status: STATUSES.includes(p.status) ? p.status : 'backlog', image: twin?.image || '', genre: twin?.genre || '', about: twin?.about || '', info: twin?.info || '', edition: wish?.edition || '',
      note: wish?.note || '', typed: wish?.typed || 0, minutes: 0, nin: item.minutes, last: item.last};
    if (valid(g)) rows.push({...g, name: g.name.trim(), item: p.id});
  }
  if (!rows.length) return;
  const columns = ['id', 'name', 'list', 'platform', 'format', 'image', 'extra', 'status', 'genre', 'about', 'info', 'minutes', 'edition', 'note', 'typed', 'last', 'nin'];
  await db.batch(chunks(rows, 300).flatMap(list => [
    db.prepare(`INSERT OR REPLACE INTO games (user, ${columns.join(', ')}) SELECT ?, ${columns.map(c => `json_extract(value, '$.${c}')`).join(', ')} FROM json_each(?)`).bind(user, JSON.stringify(list)),
    db.prepare(`UPDATE nintendo_items SET state = 'added', game = t.game FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS game FROM json_each(?2)) AS t
      WHERE nintendo_items.user = ?1 AND nintendo_items.id = t.id`).bind(user, JSON.stringify(list.map(g => [g.item, g.id])))
  ]));
}
