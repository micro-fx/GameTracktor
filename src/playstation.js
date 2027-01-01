// PlayStation sync. Reads the games and hours that Sony's own phone app shows, with a sign-in code (NPSSO) the person copies from
// Sony's website. Sony has no official service for this, so any of it can change. New games wait in playstation_items until they
// are added or skipped in the app; hours of games already in the Library are updated straight away.
import {table as gamesTable, minutes} from './games.js';
import {title, key} from './gamepass.js';
import {chunks} from './playnite.js';
import {strong, lock, unlock} from './vault.js';

// The public id of Sony's phone app, the same for everyone. It is not a secret of this app or of the person.
const OAUTH = 'https://ca.account.sony.com/api/authz/v3/oauth/', CLIENT = '09515159-7237-4370-9b40-3806e67c0891', BASIC = 'Basic MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A=';
const BACK = 'com.scee.psxandroid.scecompcall://redirect', SCOPE = 'psn:mobile.v2.core psn:clientapp';
const PLAYED = 'https://m.np.playstation.com/api/gamelist/v2/users/me/titles', BOUGHT = 'https://web.np.playstation.com/api/graphql/v1/op', BOUGHT_HASH = '827a423f6a8ddca4107ac01395af2ec0eafd8396fc7fa204aaf9b7ed2eefa168';
const ME = 'https://us-prof.np.community.playstation.net/userProfile/v1/users/me/profile2?fields=onlineId';
const AGENT = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36', DAY = 864e5;
// Something to tell the person.
const fail = (message, status = 502) => Object.assign(new Error(message), {status, told: true});
const ODD = 'PlayStation’s answer was not what we expected. Please try again later.';

export async function tables(db) {
  await gamesTable(db);
  await db.batch([
    // token: the encrypted sign-in, empty when it stopped working. ends: when it runs out. tried: the last attempt, also when it failed.
    // part: 1 when Sony sent the played games but not the bought ones. All times in milliseconds.
    `CREATE TABLE IF NOT EXISTS playstation (user TEXT PRIMARY KEY, token TEXT NOT NULL, who TEXT NOT NULL DEFAULT '', ends INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL DEFAULT 0, tried INTEGER NOT NULL DEFAULT 0, part INTEGER NOT NULL DEFAULT 0)`,
    // id: the console and the name, because Sony gives one game several ids. state: 'new', 'skipped' or 'added'. game: the id of the game in the Library.
    // plus: 1 when it came from PS Plus instead of being bought. first and last: when it was played, in seconds. seen: the sync that last listed it.
    `CREATE TABLE IF NOT EXISTS playstation_items (user TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, format TEXT NOT NULL, image TEXT NOT NULL, minutes INTEGER NOT NULL,
      first INTEGER NOT NULL, last INTEGER NOT NULL, plus INTEGER NOT NULL, seen INTEGER NOT NULL, state TEXT NOT NULL, game TEXT NOT NULL DEFAULT '', PRIMARY KEY (user, id))`
  ].map(q => db.prepare(q)));
}

export const ready = env => strong(env.PLAYSTATION_KEY);

// ---- Sony ----
async function reach(url, options = {}) {
  try { return await fetch(url, {...options, signal: AbortSignal.timeout(10000), headers: {Accept: 'application/json', 'User-Agent': AGENT, ...options.headers}}); }
  catch (e) { throw fail('Couldn’t reach PlayStation. Please try again later.'); }
}
const turned = status => fail('PlayStation didn’t let us in (answer ' + status + '). Please try again later.');
async function ask(url, options) {
  const r = await reach(url, options), body = await r.json().catch(() => null);
  if (r.ok && body) return body;
  console.log('PlayStation answered ' + r.status + ' at ' + new URL(url).pathname + ': ' + (body?.error?.message || body?.error || ''));
  // Only this one means the sign-in itself is refused. Anything else may be a fault that passes.
  throw Object.assign(turned(r.status), {refused: body?.error === 'invalid_grant'});
}
const tokens = data => ask(OAUTH + 'token', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded', Authorization: BASIC}, body: new URLSearchParams({token_format: 'jwt', ...data})});

// The code from Sony's page is used once, to get a sign-in of our own, and isn't saved.
export async function connect(env, user, code) {
  if (typeof code !== 'string' || !/^[\w-]{64}$/.test(code)) throw fail('That’s not the right code. Copy it again from step 2.', 400);
  const r = await reach(OAUTH + 'authorize?' + new URLSearchParams({access_type: 'offline', client_id: CLIENT, redirect_uri: BACK, response_type: 'code', scope: SCOPE}), {redirect: 'manual', headers: {Cookie: 'npsso=' + code}});
  const to = r.headers.get('Location') || '', pass = to.startsWith(BACK) && new URLSearchParams(to.split('?')[1]).get('code');
  if (!pass) {
    console.log('PlayStation answered ' + r.status + ' to a new sign-in');
    // Without a valid code, Sony sends people on to its sign-in page.
    throw r.status >= 300 && r.status < 400 || r.status === 400 || r.status === 401 ? fail('Sony didn’t accept that code. Do steps 1 and 2 again to get a new one.', 400) : turned(r.status);
  }
  let t;
  try { t = await tokens({code: pass, redirect_uri: BACK, grant_type: 'authorization_code'}); }
  catch (e) { throw e.refused ? fail('Sony didn’t accept that code. Do steps 1 and 2 again to get a new one.', 400) : e; }
  if (!t.access_token || !t.refresh_token) throw fail(ODD);
  await env.DB.prepare('INSERT OR REPLACE INTO playstation (user, token, ends, tried) VALUES (?,?,?,?)').bind(user, await lock(env.PLAYSTATION_KEY, user, t.refresh_token), endOf(t), Date.now()).run();
  await fetchGames(env, user, t.access_token);
}
const endOf = t => Number.isFinite(t.refresh_token_expires_in) && t.refresh_token_expires_in > 0 ? Date.now() + Math.round(t.refresh_token_expires_in) * 1000 : 0;

// Asks Sony for the games again.
export async function sync(env, user) {
  const db = env.DB, row = await db.prepare('SELECT token FROM playstation WHERE user = ?').bind(user).first();
  if (!row?.token) return;
  await db.prepare('UPDATE playstation SET tried = ? WHERE user = ?').bind(Date.now(), user).run();
  const over = async message => { await db.prepare(`UPDATE playstation SET token = '' WHERE user = ?`).bind(user).run(); throw fail(message, 400); };
  let saved, t;
  // The key in Cloudflare was changed, so the saved sign-in can't be read any more.
  try { saved = await unlock(env.PLAYSTATION_KEY, user, row.token); } catch (e) { await over('Please connect PlayStation again.'); }
  try { t = await tokens({refresh_token: saved, grant_type: 'refresh_token', scope: SCOPE}); }
  catch (e) { if (!e.refused) throw e; await over('Sony’s sign-in ran out. Please connect again.'); }
  if (!t.access_token) throw fail(ODD);
  // Sony may give a new sign-in each time.
  if (t.refresh_token) await db.prepare('UPDATE playstation SET token = ?1, ends = CASE WHEN ?2 > 0 THEN ?2 ELSE ends END WHERE user = ?3').bind(await lock(env.PLAYSTATION_KEY, user, t.refresh_token), endOf(t), user).run();
  await fetchGames(env, user, t.access_token);
}

async function fetchGames(env, user, access) {
  const headers = {Authorization: 'Bearer ' + access};
  const [played, bought, me] = await Promise.all([playedGames(headers),
    boughtGames(headers).catch(e => { console.log('Bought games: ' + e.message); return null; }), ask(ME, {headers}).catch(() => null)]);
  await merge(env.DB, user, played, bought, typeof me?.profile?.onlineId === 'string' ? me.profile.onlineId.slice(0, 40) : '');
}

const PAGE = 200, PAGES = 15;      // Cloudflare limits how many requests one sync may make
async function playedGames(headers) {
  const out = [];
  for (let n = 0, offset = 0; n < PAGES; n++) {
    const r = await ask(PLAYED + '?' + new URLSearchParams({categories: 'ps4_game,ps5_native_game', limit: PAGE, offset}), {headers});
    if (!Array.isArray(r.titles)) throw fail(ODD);
    out.push(...r.titles);
    offset += r.titles.length;
    if (!r.titles.length || !(r.totalItemCount > offset)) break;
  }
  return out;
}
async function boughtGames(headers) {
  const out = [];
  for (let n = 0, start = 0; n < PAGES; n++) {
    const r = await ask(BOUGHT + '?' + new URLSearchParams({operationName: 'getPurchasedGameList', variables: JSON.stringify({isActive: true, platform: ['ps4', 'ps5'], start, size: PAGE, sortBy: 'ACTIVE_DATE', sortDirection: 'desc'}),
      extensions: JSON.stringify({persistedQuery: {version: 1, sha256Hash: BOUGHT_HASH}})}), {headers: {...headers, 'Content-Type': 'application/json', 'x-apollo-operation-name': 'pn_psn'}});
    const list = r.data?.purchasedTitlesRetrieve;
    if (!Array.isArray(list?.games)) throw fail(ODD);
    out.push(...list.games);
    start += list.games.length;
    if (!list.games.length || list.pageInfo?.isLast !== false) break;
  }
  return out;
}

// ---- one list from the two ----
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const seconds = v => Math.max(0, Math.floor(Date.parse(v) / 1000)) || 0;
// "PT228H56M33S" is 228 hours, 56 minutes and 33 seconds.
const length = v => { const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:[\d.]+S)?)?$/.exec(v); return m ? minutes((+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0)) || 0 : 0; };
const picture = v => /^https:\/\/[^\s"'<>]{1,400}$/.test(v) ? v : '';

export function tidy(played, bought) {
  const out = new Map(), ids = new Map();
  const put = (platform, name) => {
    const clean = title(text(name, 200)), id = platform + ':' + key(clean);
    if (!key(clean)) return null;
    const g = out.get(id) || {id, name: clean, platform, format: '', image: '', minutes: 0, first: 0, last: 0, plus: 0};
    if (clean.length < g.name.length) g.name = clean;      // the plain name, not that of an edition
    out.set(id, g);
    return g;
  };
  for (const b of bought || []) {
    const platform = text(b?.platform, 10).toUpperCase();
    if (!['PS4', 'PS5'].includes(platform) || b.isPreOrder === true) continue;
    const g = put(platform, b.name), plus = b.membership === 'PS_PLUS' ? 1 : 0;
    if (!g) continue;
    g.plus = g.format ? g.plus && plus : plus;      // bought and claimed counts as bought
    g.format = 'Digital'; g.image ||= picture(b.image?.url);
    if (b.titleId) ids.set(platform + b.titleId, g);
  }
  for (const t of played) {
    const platform = {ps4_game: 'PS4', ps5_native_game: 'PS5'}[t?.category];
    if (!platform) continue;
    const g = [t.titleId, ...Array.isArray(t.concept?.titleIds) ? t.concept.titleIds : []].map(id => ids.get(platform + id)).find(Boolean) || put(platform, t.name);
    if (!g) continue;
    // Played but not bought online: from PS Plus, or else most likely a disc. Without the list of bought games there is no telling.
    if (!g.format) { g.plus = t.service === 'ps_plus' ? 1 : 0; g.format = bought && (!t.service || t.service === 'none') ? 'Physical' : 'Digital'; }
    const first = seconds(t.firstPlayedDateTime);
    g.minutes += length(t.playDuration); g.first = Math.min(g.first || first, first || g.first); g.last = Math.max(g.last, seconds(t.lastPlayedDateTime)); g.image ||= picture(t.imageUrl);
  }
  return [...out.values()].slice(0, 5000);
}

const at = k => `json_extract(value, '$${typeof k === 'number' ? '[' + k + ']' : '.' + k}')`;
async function merge(db, user, played, bought, who) {
  const now = Date.now(), rows = tidy(played, bought), columns = ['id', 'name', 'platform', 'format', 'image', 'minutes', 'first', 'last', 'plus'];
  await db.batch([
    // Something added or skipped in the app keeps its state.
    ...chunks(rows).map(list => db.prepare(`INSERT INTO playstation_items (user, seen, state, ${columns.join(', ')}) SELECT ?1, ?2, 'new', ${columns.map(at).join(', ')} FROM json_each(?3) WHERE true
      ON CONFLICT (user, id) DO UPDATE SET ${['seen', 'name', 'image', 'minutes', 'first', 'last', ...bought ? ['format', 'plus'] : []].map(c => c + ' = excluded.' + c).join(', ')}`).bind(user, now, JSON.stringify(list))),
    db.prepare(`UPDATE playstation SET last = ?, part = ?, who = CASE WHEN ? = '' THEN who ELSE ? END WHERE user = ?`).bind(now, bought ? 0 : 1, who, who, user)
  ]);
  // Games Sony no longer lists stop waiting. An empty or partial list is more likely a fault.
  if (rows.length && bought) await db.prepare(`DELETE FROM playstation_items WHERE user = ? AND state = 'new' AND seen < ?`).bind(user, now).run();
  await settle(db, user);
}

// Links waiting games to the same ones in the Library, typed in or from Playnite, and puts Sony's hours on all linked games.
export async function settle(db, user) {
  const items = (await db.prepare(`SELECT id, name, platform, format, minutes, last, state, game FROM playstation_items WHERE user = ? AND state != 'skipped'`).bind(user).all()).results;
  if (!items.length) return;
  const {results: games} = await db.prepare(`SELECT id, name, list, platform, format, psn, last FROM games WHERE user = ? AND list IN ('owned', 'plus') AND platform IN ('PS4', 'PS5')`).bind(user).all();
  const taken = new Set(items.map(i => i.game).filter(Boolean)), names = new Map(), linked = [];
  for (const g of games) { const k = key(g.name); names.set(k, [...names.get(k) || [], g]); }
  for (const i of items) {
    if (i.state !== 'new') continue;
    const same = names.get(key(i.name)) || [], own = same.filter(g => g.list === 'owned' && g.platform === i.platform && !taken.has(g.id));
    // A PS Plus game is one entry for PS4 and PS5.
    const g = own.find(g => g.format === i.format) || own[0] || same.find(g => g.list === 'plus');
    if (g) { taken.add(g.id); i.game = g.id; linked.push([i.id, g.id]); }
  }
  const sums = new Map(), byId = new Map(games.map(g => [g.id, g]));
  for (const i of items) if (i.game) { const s = sums.get(i.game) || [0, 0]; sums.set(i.game, [s[0] + i.minutes, Math.max(s[1], i.last)]); }
  const changed = [...sums].filter(([id, [n, last]]) => byId.has(id) && (byId.get(id).psn !== n || byId.get(id).last < last)).map(([id, s]) => [id, ...s]);
  const jobs = [
    ...chunks(linked).map(list => db.prepare(`UPDATE playstation_items SET state = 'added', game = t.game FROM (SELECT ${at(0)} AS id, ${at(1)} AS game FROM json_each(?2)) AS t
      WHERE playstation_items.user = ?1 AND playstation_items.id = t.id AND state = 'new'`).bind(user, JSON.stringify(list))),
    // Sony's hours have their own column. The app shows the highest of these, Playnite's and what was typed in.
    ...chunks(changed).map(list => db.prepare(`UPDATE games SET psn = t.psn, last = max(games.last, t.last) FROM (SELECT ${at(0)} AS id, ${at(1)} AS psn, ${at(2)} AS last FROM json_each(?2)) AS t
      WHERE games.user = ?1 AND games.id = t.id`).bind(user, JSON.stringify(list)))];
  if (jobs.length) await db.batch(jobs);
}

// The daily sync, run by the timer: one person at a time, and a failed one waits six hours.
export async function tick(env) {
  if (!ready(env)) return false;
  await tables(env.DB);
  const now = Date.now(), due = await env.DB.prepare(`SELECT user FROM playstation WHERE token != '' AND last < ? AND tried < ? ORDER BY tried LIMIT 1`).bind(now - DAY, now - DAY / 4).first();
  if (!due) return false;
  await sync(env, due.user);
  return true;
}

// What the app shows. again: it was connected, but the sign-in ran out.
export async function view(env, user) {
  const db = env.DB, row = await db.prepare('SELECT token, who, ends, last, part FROM playstation WHERE user = ?').bind(user).first();
  if (!row?.token) return {ready: ready(env), connected: false, again: !!row, items: []};
  const {results: all} = await db.prepare('SELECT id, name, platform, format, image, minutes, first, plus, seen, state, game FROM playstation_items WHERE user = ?').bind(user).all();
  const listed = all.filter(t => t.seen === row.last), show = t => t ? {name: t.name, image: t.image, minutes: t.minutes, first: t.first} : null;
  return {ready: ready(env), connected: true, again: false, who: row.who, last: row.last, ends: row.ends, part: !!row.part, games: listed.length, minutes: listed.reduce((n, t) => n + t.minutes, 0),
    matched: listed.filter(t => t.state === 'added' && t.game).map(t => t.game),
    start: show(listed.filter(t => t.first).sort((a, b) => a.first - b.first)[0]), most: show([...listed].sort((a, b) => b.minutes - a.minutes)[0]),
    items: all.filter(t => t.state !== 'added').map(t => ({id: t.id, from: 'PlayStation', name: t.name, platform: t.platform, extra: '', format: t.format, status: t.minutes ? 'played' : 'backlog', minutes: t.minutes, plus: !!t.plus, image: t.image, skipped: t.state === 'skipped'}))};
}
