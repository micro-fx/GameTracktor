// The description of one game, looked up by its RAWG id.
export async function onRequestGet({request, env}) {
  if (!env.RAWG_KEY) return Response.json({error: 'no-key'}, {status: 503});
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^\d{1,10}$/.test(id)) return Response.json({error: 'Bad id'}, {status: 400});
  const r = await fetch('https://api.rawg.io/api/games/' + id + '?key=' + encodeURIComponent(env.RAWG_KEY));
  if (!r.ok) return Response.json({error: 'lookup failed'}, {status: 502});
  const x = await r.json();
  let about = (x.description_raw || '').replace(/\s+/g, ' ').trim();
  if (about.length > 600) about = about.slice(0, 600).replace(/\s+\S*$/, '') + '…';
  return Response.json({about, genre: x.genres?.[0]?.name || ''});
}
