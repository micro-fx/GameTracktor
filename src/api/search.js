// Keeps the keys on the server, so nobody has to paste them into the app.
// IGDB is used when it is set up; RAWG is the fallback.
import {hasIgdb, games, cover, names} from '../igdb.js';

export async function onRequestGet({request, env}) {
  const q = (new URL(request.url).searchParams.get('q') || '').slice(0, 120);
  if (hasIgdb(env)) {
    try {
      const found = await games(env, `search "${q.replace(/["\\;]/g, ' ')}"; fields name,cover.image_id,genres.name,first_release_date; limit 8;`);
      return Response.json(found.map(x => ({name: x.name, image: cover(x), rid: 'i' + x.id, genre: names(x.genres)[0] || '',
        year: x.first_release_date ? new Date(x.first_release_date * 1000).getUTCFullYear() : 0})));
    } catch (e) { console.log(e.message); if (!env.RAWG_KEY) return Response.json({error: 'search failed'}, {status: 502}); }
  }
  if (!env.RAWG_KEY) return Response.json({error: 'no-key'}, {status: 503});
  const r = await fetch('https://api.rawg.io/api/games?page_size=6&search=' + encodeURIComponent(q) + '&key=' + encodeURIComponent(env.RAWG_KEY));
  if (!r.ok) return Response.json({error: 'search failed'}, {status: 502});
  const {results} = await r.json();
  return Response.json(results.map(x => ({name: x.name, image: x.background_image || '', rid: x.id, genre: x.genres?.[0]?.name || ''})));
}
