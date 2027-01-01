// Nintendo sync. Reads the play history that Nintendo's own Store app shows, with a sign-in the person makes on Nintendo's
// website. Nintendo has no official service for this, so any of it can change. New games wait in nintendo_items until they
// are added or skipped in the app; hours of games already in the Library are updated straight away.
import {table as gamesTable, minutes} from './games.js';
import {norm} from './prices.js';
import {chunks} from './playnite.js';

const CLIENT = '5c38e31cd085304b', ACCOUNTS = 'https://accounts.nintendo.com/connect/1.0.0/', HISTORY = 'https://app-api.znej.nintendo.com/api/v2.0/users/me/play_histories';
const AGENT = 'com.nintendo.znej/3.0.3 (iOS/26.0.1)', DAY = 864e5;
// Something to tell the person. again: the sign-in no longer works, so they have to connect again.
const fail = (message, status = 502, again = false) => Object.assign(new Error(message), {status, again, told: true});

export async function tables(db) {
  await gamesTable(db);
  await db.batch([
    // token: the encrypted sign-in, empty when it stopped working. tried: the last attempt, also when it failed. All times in milliseconds.
    `CREATE TABLE IF NOT EXISTS nintendo (user TEXT PRIMARY KEY, token TEXT NOT NULL, who TEXT NOT NULL DEFAULT '', last INTEGER NOT NULL DEFAULT 0, tried INTEGER NOT NULL DEFAULT 0)`,
    // A connection that was started but not finished.
    `CREATE TABLE IF NOT EXISTS nintendo_pairs (user TEXT PRIMARY KEY, verifier TEXT NOT NULL, state TEXT NOT NULL, made INTEGER NOT NULL)`,
    // id: Nintendo's title id. state: 'new', 'skipped' or 'added'. game: the id of the game in the Library.
    // first and last: when it was played, in seconds. seen: the sync that last listed it.
    `CREATE TABLE IF NOT EXISTS nintendo_items (user TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, extra TEXT NOT NULL, image TEXT NOT NULL, minutes INTEGER NOT NULL, days INTEGER NOT NULL,
      first INTEGER NOT NULL, last INTEGER NOT NULL, seen INTEGER NOT NULL, state TEXT NOT NULL, game TEXT NOT NULL DEFAULT '', PRIMARY KEY (user, id))`,
    // Nintendo only tells the last few days, so they are kept here to build up a history.
    `CREATE TABLE IF NOT EXISTS nintendo_days (user TEXT NOT NULL, day TEXT NOT NULL, id TEXT NOT NULL, minutes INTEGER NOT NULL, PRIMARY KEY (user, day, id))`
  ].map(q => db.prepare(q)));
}

// ---- the sign-in, encrypted with a key that is not in the database ----
export const ready = env => typeof env.NINTENDO_KEY === 'string' && env.NINTENDO_KEY.trim().length >= 32;
const b64 = bytes => btoa(String.fromCharCode(...bytes)), url64 = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const bytes = s => new TextEncoder().encode(s), sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(s)));
const keyOf = async env => crypto.subtle.importKey('raw', await sha(env.NINTENDO_KEY.trim()), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function lock(env, user, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(iv) + '.' + b64(new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: bytes(user)}, await keyOf(env), bytes(text))));
}
async function unlock(env, user, saved) {
  const [iv, data] = saved.split('.').map(s => Uint8Array.from(atob(s), c => c.charCodeAt(0)));
  return new TextDecoder().decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv, additionalData: bytes(user)}, await keyOf(env), data));
}

// ---- Nintendo ----
async function ask(url, options, ms) {
  let r;
  try { r = await fetch(url, {...options, signal: AbortSignal.timeout(ms), headers: {Accept: 'application/json', 'User-Agent': AGENT, ...options.headers}}); }
  catch (e) { throw fail('Couldn’t reach Nintendo. Please try again later.'); }
  const body = await r.json().catch(() => null);
  if (r.ok && body) return body;
  console.log('Nintendo answered ' + r.status + ' at ' + new URL(url).pathname + ': ' + (body?.error || body?.title || ''));
  // Only these two mean the sign-in or the link itself is refused. Anything else may be a fault that passes.
  throw Object.assign(fail('Nintendo didn’t let us in (answer ' + r.status + '). Please try again later.'), {refused: ['invalid_grant', 'invalid_request'].includes(body?.error)});
}
const post = (path, data) => ask(ACCOUNTS + path, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({client_id: CLIENT, ...data})}, 4000);

// The address of Nintendo's sign-in page. The same one is given again for an hour, so reloading the app halfway doesn't spoil it.
export async function start(env, user) {
  if (!ready(env)) return '';
  let pair = await env.DB.prepare('SELECT verifier, state, made FROM nintendo_pairs WHERE user = ?').bind(user).first();
  if (!pair || Date.now() - pair.made > 36e5) {
    const random = n => url64(crypto.getRandomValues(new Uint8Array(n)));
    pair = {verifier: random(32), state: random(36)};
    await env.DB.prepare('INSERT OR REPLACE INTO nintendo_pairs (user, verifier, state, made) VALUES (?,?,?,?)').bind(user, pair.verifier, pair.state, Date.now()).run();
  }
  return ACCOUNTS + 'authorize?' + new URLSearchParams({client_id: CLIENT, redirect_uri: 'npf' + CLIENT + '://auth', response_type: 'session_token_code', scope: 'openid user user.mii user.email user.links[].id',
    session_token_code_challenge: url64(await sha(pair.verifier)), session_token_code_challenge_method: 'S256', state: pair.state, theme: 'login_form'});
}

export async function connect(env, user, link) {
  const found = typeof link === 'string' && link.length < 5000 && link.trim().match(/^npf([0-9a-f]+):\/\/auth#(.+)$/), parts = new URLSearchParams(found ? found[2] : '');
  const code = parts.get('session_token_code');
  if (!code || found[1] !== CLIENT) throw fail('That’s not the right link. Copy it from the red button.', 400);
  const pair = await env.DB.prepare('SELECT verifier, state FROM nintendo_pairs WHERE user = ?').bind(user).first();
  // The link must come from the page this person opened.
  if (!pair || parts.get('state') !== pair.state) throw fail('That link is from an earlier try. Start again from step 1.', 400);
  let token;
  try { token = (await post('api/session_token', {session_token_code: code, session_token_code_verifier: pair.verifier})).session_token; }
  catch (e) { throw e.refused ? fail('That link has run out. Start again from step 1.', 400) : e; }
  if (!token) throw fail('Nintendo’s answer was not what we expected. Please try again later.');
  const now = Date.now();
  await env.DB.batch([env.DB.prepare('DELETE FROM nintendo_pairs WHERE user = ?').bind(user),
    env.DB.prepare('INSERT OR REPLACE INTO nintendo (user, token, tried) VALUES (?,?,?)').bind(user, await lock(env, user, token), now)]);
  await fetchGames(env, user, token);
}

// Asks Nintendo for the games again.
export async function sync(env, user) {
  const row = await env.DB.prepare('SELECT token FROM nintendo WHERE user = ?').bind(user).first();
  if (!row?.token) return;
  await env.DB.prepare('UPDATE nintendo SET tried = ? WHERE user = ?').bind(Date.now(), user).run();
  let token;
  // The key in Cloudflare was changed, so the saved sign-in can't be read any more.
  try { token = await unlock(env, user, row.token); } catch (e) { await env.DB.prepare(`UPDATE nintendo SET token = '' WHERE user = ?`).bind(user).run(); throw fail('Please connect Nintendo again.', 400, true); }
  await fetchGames(env, user, token);
}

async function fetchGames(env, user, token) {
  let access;
  try { access = (await post('api/token', {session_token: token, grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer-session-token'})).access_token; }
  catch (e) {
    if (!e.refused) throw e;
    await env.DB.prepare(`UPDATE nintendo SET token = '' WHERE user = ?`).bind(user).run();
    throw fail('Nintendo’s sign-in ran out. Please connect again.', 400, true);
  }
  const headers = {Authorization: 'Bearer ' + access};
  const [history, me] = await Promise.all([ask(HISTORY, {headers: {...headers, 'Gentry-Locale': 'en-GB'}}, 5000),
    ask('https://api.accounts.nintendo.com/2.0.0/users/me', {headers}, 4000).catch(() => null)]);
  if (!Array.isArray(history.playHistories)) throw fail('Nintendo’s answer was not what we expected. Please try again later.');
  await merge(env.DB, user, history, typeof me?.nickname === 'string' ? me.nickname.slice(0, 40) : '');
}

const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const seconds = v => Math.max(0, Math.floor(Date.parse(v) / 1000)) || 0;
// Nintendo writes ™ in names and adds the console to some of them. Without that, they match the Library and IGDB.
const plain = name => text(name, 200).replace(/[™®©]/g, '').replace(/\s*[-–—:+]?\s*\(?Nintendo Switch 2 Edition\)?.*$/i, '').replace(/\s+/g, ' ').trim().slice(0, 120);
const consoleOf = t => text(t?.platform || t?.deviceType, 40);
const older = t => /3DS|CTR|KTR|Wii|WUP/i.test(consoleOf(t));
// A title id says what the game was made for; the console only says where it was played.
const extraOf = t => /^04/.test(t.titleId) ? 'Switch 2' : /^01/.test(t.titleId) ? 'Switch 1' : /2|BEE|OUNCE/i.test(consoleOf(t)) ? 'Switch 2' : /switch|HAC/i.test(consoleOf(t)) ? 'Switch 1' : '';

function tidy(list) {
  const out = new Map();
  for (const t of list.slice(0, 5000)) {
    const id = text(t?.titleId, 40), name = plain(t?.titleName);
    if (!id || !name || older(t)) continue;
    const g = {id, name, extra: extraOf(t), image: /^https:\/\/[^\s"'<>]{1,400}$/.test(t.imageUrl) ? t.imageUrl : '', minutes: minutes(t.totalPlayedMinutes) || 0, days: minutes(t.totalPlayedDays) || 0, first: seconds(t.firstPlayedAt), last: seconds(t.lastPlayedAt)};
    // The same game played on Switch 1 and Switch 2 comes twice, and is one game.
    const was = out.get(id);
    if (was) { was.minutes += g.minutes; was.days += g.days; was.first = Math.min(was.first || g.first, g.first || was.first); was.last = Math.max(was.last, g.last); } else out.set(id, g);
  }
  return [...out.values()];
}

async function merge(db, user, history, who) {
  const now = Date.now(), sent = tidy(history.playHistories);
  const old = new Map((await db.prepare('SELECT id, state, game FROM nintendo_items WHERE user = ?').bind(user).all()).results.map(r => [r.id, r]));
  const {results: owned} = await db.prepare(`SELECT id, name, extra, edition FROM games WHERE user = ? AND list = 'owned' AND platform = 'Switch'`).bind(user).all();
  const byName = new Map();
  for (const g of owned) { const k = norm(plain(g.name)); byName.set(k, [...byName.get(k) || [], g]); }
  // A Switch game already in the Library is linked instead of suggested, also when it says the other console.
  const mine = t => { const list = byName.get(norm(t.name)) || []; return (list.find(g => g.extra === t.extra) || list.find(g => !g.extra) || list[0])?.id || ''; };
  const played = new Map(), rows = sent.map(t => {
    const was = old.get(t.id), row = {...t, state: was?.state || 'new', game: was?.game || ''};
    if (row.state === 'new') { row.game = mine(t); if (row.game) row.state = 'added'; }
    if (row.game) { const p = played.get(row.game) || [0, 0]; played.set(row.game, [p[0] + t.minutes, Math.max(p[1], t.last)]); }
    return row;
  });
  const days = new Map();
  for (const d of Array.isArray(history.recentPlayHistories) ? history.recentPlayHistories.slice(0, 60) : []) {
    const day = /^\d{4}-\d\d-\d\d/.exec(d?.playedDate)?.[0];
    for (const t of day && Array.isArray(d.dailyPlayHistories) ? d.dailyPlayHistories.slice(0, 200) : []) {
      const id = text(t?.titleId, 40), n = minutes(t?.totalPlayedMinutes), key = day + id;
      if (id && n && !older(t)) days.set(key, [day, id, n + (days.get(key)?.[2] || 0)]);
    }
  }
  const at = (k, i) => `json_extract(value, '$${typeof i === 'number' ? '[' + i + ']' : '.' + k}')`;
  const columns = ['id', 'name', 'extra', 'image', 'minutes', 'days', 'first', 'last', 'state', 'game'];
  await db.batch([
    // Something added or skipped in the app while this ran keeps its state.
    ...chunks(rows).map(list => db.prepare(`INSERT INTO nintendo_items (user, seen, ${columns.join(', ')}) SELECT ?1, ?2, ${columns.map(c => at(c)).join(', ')} FROM json_each(?3) WHERE true
      ON CONFLICT (user, id) DO UPDATE SET ${['seen', 'name', 'extra', 'image', 'minutes', 'days', 'first', 'last'].map(c => c + ' = excluded.' + c).join(', ')},
        state = CASE WHEN state = 'new' THEN excluded.state ELSE state END, game = CASE WHEN state = 'new' THEN excluded.game ELSE game END`).bind(user, now, JSON.stringify(list))),
    // Nintendo's hours have their own column. The app shows the highest of these, Playnite's and what was typed in.
    ...chunks([...played].map(([id, p]) => [id, ...p])).map(list => db.prepare(`UPDATE games SET nin = t.nin, last = max(games.last, t.last) FROM (SELECT ${at('', 0)} AS id, ${at('', 1)} AS nin, ${at('', 2)} AS last FROM json_each(?2)) AS t
      WHERE games.user = ?1 AND games.id = t.id`).bind(user, JSON.stringify(list))),
    ...chunks([...days.values()]).map(list => db.prepare(`INSERT OR REPLACE INTO nintendo_days (user, day, id, minutes) SELECT ?1, ${at('', 0)}, ${at('', 1)}, ${at('', 2)} FROM json_each(?2)`).bind(user, JSON.stringify(list))),
    db.prepare(`UPDATE nintendo SET last = ?, who = CASE WHEN ? = '' THEN who ELSE ? END WHERE user = ?`).bind(now, who, who, user)
  ]);
  // Games Nintendo no longer lists stop waiting. An empty list is more likely a fault than an empty history.
  if (rows.length) await db.prepare(`DELETE FROM nintendo_items WHERE user = ? AND state = 'new' AND seen < ?`).bind(user, now).run();
}

// The daily sync, run by the timer: one person at a time, and a failed one waits six hours.
export async function tick(env) {
  if (!ready(env)) return false;
  await tables(env.DB);
  const now = Date.now(), due = await env.DB.prepare(`SELECT user FROM nintendo WHERE token != '' AND last < ? AND tried < ? ORDER BY tried LIMIT 1`).bind(now - DAY, now - DAY / 4).first();
  if (!due) return false;
  await sync(env, due.user);
  return true;
}

// What the app shows. again: it was connected, but the sign-in ran out.
export async function view(env, user) {
  const db = env.DB, row = await db.prepare('SELECT token, who, last FROM nintendo WHERE user = ?').bind(user).first();
  if (!row?.token) return {ready: ready(env), connected: false, again: !!row, items: []};
  const {results: all} = await db.prepare('SELECT id, name, extra, image, minutes, days, first, last, seen, state, game FROM nintendo_items WHERE user = ?').bind(user).all();
  const listed = all.filter(t => t.seen === row.last), firsts = listed.filter(t => t.first).sort((a, b) => a.first - b.first);
  const show = t => t ? {name: t.name, image: t.image, minutes: t.minutes, days: t.days, first: t.first} : null;
  const from = new Date(Date.now() - 8 * DAY).toISOString().slice(0, 10);
  const {results: days} = await db.prepare('SELECT day, SUM(minutes) AS n FROM nintendo_days WHERE user = ? AND day >= ? GROUP BY day').bind(user, from).all();
  return {ready: ready(env), connected: true, again: false, who: row.who, last: row.last, games: listed.length, minutes: listed.reduce((n, t) => n + t.minutes, 0),
    matched: listed.filter(t => t.state === 'added' && t.game).map(t => t.game), days: Object.fromEntries(days.map(d => [d.day, d.n])),
    start: show(firsts[0]), two: show(firsts.find(t => t.extra === 'Switch 2')), most: show([...listed].sort((a, b) => b.minutes - a.minutes)[0]),
    items: all.filter(t => t.state !== 'added').map(t => ({id: t.id, from: 'Nintendo', name: t.name, platform: 'Switch', extra: t.extra, format: 'Digital', status: t.minutes ? 'played' : 'backlog', minutes: t.minutes, image: t.image, skipped: t.state === 'skipped'}))};
}
