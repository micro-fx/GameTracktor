import {valid, EXTRAS, STATUSES, minutes} from '../games.js';
import {tables, view, hash, chunks} from '../playnite.js';
import {norm} from '../prices.js';

export async function onRequestGet({env, data}) {
  await tables(env.DB);
  return Response.json(await view(env.DB, data.email));
}

// Make a key, or add, skip or put back games.
export async function onRequestPost({request, env, data}) {
  const body = await request.json().catch(() => null), db = env.DB, user = data.email;
  const ids = v => Array.isArray(v) && v.length <= 10000 && v.every(x => typeof x === 'string');
  await tables(db);
  if (body?.connect === true) {
    const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
    await db.prepare('INSERT OR REPLACE INTO sync_keys (user, hash) VALUES (?,?)').bind(user, await hash(secret)).run();
    // The key carries this site's address, so there is only one thing to paste.
    return Response.json({...await view(db, user), key: new URL(request.url).host + '/' + secret});
  }
  if (Array.isArray(body?.add) && body.add.length <= 10000) await add(db, user, body.add);
  else if (ids(body?.skip)) await move(db, user, body.skip, 'new', 'skipped');
  else if (ids(body?.back)) await move(db, user, body.back, 'skipped', 'new');
  else return Response.json({error: 'Bad request'}, {status: 400});
  return Response.json(await view(db, user));
}

// Disconnect: the key stops working. Added and skipped games are remembered for the next time.
export async function onRequestDelete({env, data}) {
  await tables(env.DB);
  await env.DB.batch([env.DB.prepare('DELETE FROM sync_keys WHERE user = ?').bind(data.email),
    env.DB.prepare(`DELETE FROM sync_items WHERE user = ? AND state = 'new'`).bind(data.email)]);
  return Response.json(await view(env.DB, data.email));
}

const move = (db, user, ids, from, to) => db.prepare(`UPDATE sync_items SET state = ? WHERE user = ? AND state = ? AND id IN (SELECT value FROM json_each(?))`)
  .bind(to, user, from, JSON.stringify(ids)).run();

async function add(db, user, picked) {
  const waiting = new Map((await db.prepare(`SELECT id, minutes, last FROM sync_items WHERE user = ? AND state = 'new'`).bind(user).all()).results.map(r => [r.id, r]));
  const {results: games} = await db.prepare('SELECT id, name, list, platform, status, image, genre, about, info, edition, note, typed, last, psn FROM games WHERE user = ?').bind(user).all();
  const wished = new Map(), known = new Map(), passed = new Map();
  for (const g of games) {
    if (g.list === 'pass' || g.list === 'plus') passed.set(g.list + norm(g.name), g);
    if (g.list === 'wish') wished.set(g.platform + norm(g.name), g);
    if (!known.has(norm(g.name)) || g.list === 'owned') known.set(norm(g.name), g);
  }
  // Minutes of versions that were added before.
  const linked = new Map((await db.prepare(`SELECT game, SUM(minutes) AS n FROM sync_items WHERE user = ? AND state = 'added' AND game != '' GROUP BY game`).bind(user).all()).results.map(r => [r.game, r.n]));
  const rows = [];
  for (const p of picked) {
    const item = waiting.get(p?.id);
    if (!item) continue;
    waiting.delete(p.id);
    // A Game Pass or PS Plus game isn't bought, so a wish for it stays. One you already marked in the app keeps its status.
    const pass = p.list === 'pass' || p.list === 'plus', mine = pass && passed.get(p.list + norm(String(p.name)));
    const at = p.platform + norm(String(p.name)), wish = !pass && wished.get(at), twin = wish || known.get(norm(String(p.name)));
    if (wish) wished.delete(at);          // one wish becomes one game
    // Details are copied from the same game on another platform, which also shows the two together.
    const g = {id: wish?.id || mine?.id || crypto.randomUUID(), name: p.name, list: pass ? p.list : 'owned', platform: p.platform, format: p.format, extra: EXTRAS[p.platform]?.includes(p.extra) ? p.extra : '',
      status: mine?.status || (STATUSES.includes(p.status) ? p.status : 'backlog'), minutes: minutes(item.minutes) || 0, image: twin?.image || '', genre: twin?.genre || '', about: twin?.about || '', info: twin?.info || '', edition: (wish || mine)?.edition || '',
      note: (wish || mine)?.note || '', typed: (wish || mine)?.typed || 0, last: Math.max(item.last, mine?.last || 0), psn: mine?.psn || 0};
    if (!valid(g)) continue;
    // PS4 and PS5 versions of a PS Plus game become one entry, with their playtime together.
    const twice = p.list === 'plus' && rows.find(r => r.id === g.id);
    if (twice) { twice.minutes += g.minutes; twice.last = Math.max(twice.last, g.last); twice.more.push(p.id); if (g.platform === 'PS5') twice.platform = 'PS5'; continue; }
    if (p.list === 'plus') { passed.set(p.list + norm(g.name), g); if (mine) g.minutes += linked.get(mine.id) || 0; }
    rows.push({...g, name: g.name.trim(), more: [p.id]});
  }
  if (!rows.length) return;
  const columns = ['id', 'name', 'list', 'platform', 'format', 'image', 'extra', 'status', 'genre', 'about', 'info', 'minutes', 'edition', 'note', 'typed', 'last', 'psn'];
  await db.batch(chunks(rows, 300).flatMap(list => [
    db.prepare(`INSERT OR REPLACE INTO games (user, ${columns.join(', ')}) SELECT ?, ${columns.map(c => `json_extract(value, '$.${c}')`).join(', ')} FROM json_each(?)`).bind(user, JSON.stringify(list)),
    db.prepare(`UPDATE sync_items SET state = 'added', game = t.game FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS game FROM json_each(?2)) AS t
      WHERE sync_items.user = ?1 AND sync_items.id = t.id`).bind(user, JSON.stringify(list.flatMap(g => g.more.map(item => [item, g.id]))))
  ]));
}
