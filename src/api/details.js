// Everything about one game, looked up by the id a search returned.
import {hasIgdb, games, cover, names} from '../igdb.js';

const shorten = t => { t = (t || '').replace(/\s+/g, ' ').trim(); return t.length > 900 ? t.slice(0, 900).replace(/\s+\S*$/, '') + '…' : t; };
const norm = t => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Metacritic has no public API, but RAWG carries its score for many games.
async function metacritic(env, name) {
  if (!env.RAWG_KEY) return 0;
  try {
    const r = await fetch('https://api.rawg.io/api/games?page_size=5&search=' + encodeURIComponent(name) + '&key=' + encodeURIComponent(env.RAWG_KEY));
    const hit = (await r.json()).results.find(x => norm(x.name) === norm(name));
    return hit?.metacritic || 0;
  } catch (e) { return 0; }
}

export async function onRequestGet({request, env}) {
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^i?\d{1,10}$/.test(id)) return Response.json({error: 'Bad id'}, {status: 400});
  if (id.startsWith('i')) {
    if (!hasIgdb(env)) return Response.json({error: 'no-key'}, {status: 503});
    const [x] = await games(env, `fields name,summary,cover.image_id,genres.name,themes.name,game_modes.name,rating,aggregated_rating,videos.name,videos.video_id,first_release_date,release_dates.date,release_dates.human; where id = ${id.slice(1)};`);
    if (!x) return Response.json({error: 'Not found'}, {status: 404});
    const video = x.videos?.find(v => /trailer/i.test(v.name || '')) || x.videos?.[0];
    const released = x.first_release_date || 0;
    const date = x.release_dates?.find(d => d.date === released)?.human || '';   // e.g. "Q2 2027"
    return Response.json({about: shorten(x.summary), genre: names(x.genres)[0] || '', image: cover(x), info: {
      source: 'igdb', igdb: x.id, released, date, genres: names(x.genres), tags: [...names(x.themes), ...names(x.game_modes)],
      critics: Math.round(x.aggregated_rating || 0), players: Math.round(x.rating || 0),
      metacritic: await metacritic(env, x.name), trailer: video?.video_id || ''}});
  }
  if (!env.RAWG_KEY) return Response.json({error: 'no-key'}, {status: 503});
  const r = await fetch('https://api.rawg.io/api/games/' + id + '?key=' + encodeURIComponent(env.RAWG_KEY));
  if (!r.ok) return Response.json({error: 'lookup failed'}, {status: 502});
  const x = await r.json();
  return Response.json({about: shorten(x.description_raw), genre: x.genres?.[0]?.name || '', image: '', info: {
    source: 'rawg', genres: names(x.genres), tags: [], critics: 0, players: 0, metacritic: x.metacritic || 0, trailer: ''}});
}
