// IGDB (owned by Twitch): covers, genres, ratings, descriptions and trailers.
let token = null; // {value, until}

export const hasIgdb = env => !!(env.IGDB_CLIENT_ID && env.IGDB_CLIENT_SECRET);

async function auth(env) {
  if (token && Date.now() < token.until) return token.value;
  const q = new URLSearchParams({client_id: env.IGDB_CLIENT_ID.trim(), client_secret: env.IGDB_CLIENT_SECRET.trim(), grant_type: 'client_credentials'});
  const r = await fetch('https://id.twitch.tv/oauth2/token?' + q, {method: 'POST'});
  if (!r.ok) throw new Error('igdb sign-in ' + r.status);
  const t = await r.json();
  token = {value: t.access_token, until: Date.now() + (t.expires_in - 300) * 1000};
  return token.value;
}

export async function games(env, query) {
  const r = await fetch('https://api.igdb.com/v4/games', {method: 'POST',
    headers: {'Client-ID': env.IGDB_CLIENT_ID.trim(), Authorization: 'Bearer ' + await auth(env), Accept: 'application/json'}, body: query});
  if (r.status === 401) token = null;
  if (!r.ok) throw new Error('igdb ' + r.status);
  return r.json();
}

export const cover = g => g.cover?.image_id ? 'https://images.igdb.com/igdb/image/upload/t_cover_big/' + g.cover.image_id + '.jpg' : '';
export const names = list => (list || []).map(x => x.name).filter(Boolean);
