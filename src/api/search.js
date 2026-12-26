// Keeps the RAWG key on the server, so nobody has to paste it into the app.
export async function onRequestGet({request, env}) {
  if (!env.RAWG_KEY) return Response.json({error: 'no-key'}, {status: 503});
  const q = (new URL(request.url).searchParams.get('q') || '').slice(0, 120);
  const r = await fetch('https://api.rawg.io/api/games?page_size=6&search=' + encodeURIComponent(q) + '&key=' + encodeURIComponent(env.RAWG_KEY));
  if (!r.ok) return Response.json({error: 'search failed'}, {status: 502});
  const {results} = await r.json();
  return Response.json(results.map(x => ({name: x.name, image: x.background_image || '', rid: x.id, genre: x.genres?.[0]?.name || ''})));
}
