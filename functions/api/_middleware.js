// Every /api request must carry a valid Cloudflare Access token. Fails closed.
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const part = s => JSON.parse(new TextDecoder().decode(bytes(s)));
const deny = (status, error) => Response.json({error}, {status});
let cache = {at: 0, url: '', keys: []};

async function verify(token, env) {
  const issuer = env.TEAM_DOMAIN.replace(/\/+$/, '');
  const [h, p, sig] = token.split('.');
  const header = part(h), claims = part(p);
  const url = issuer + '/cdn-cgi/access/certs';
  if (cache.url !== url || Date.now() - cache.at > 3600e3 || !cache.keys.some(k => k.kid === header.kid)) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('certs');
    cache = {at: Date.now(), url, keys: (await r.json()).keys};
  }
  const jwk = cache.keys.find(k => k.kid === header.kid);
  if (header.alg !== 'RS256' || !jwk) throw new Error('key');
  const alg = {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'};
  const key = await crypto.subtle.importKey('jwk', jwk, alg, false, ['verify']);
  const ok = await crypto.subtle.verify(alg, key, bytes(sig), new TextEncoder().encode(h + '.' + p));
  const now = Date.now() / 1000;
  if (!ok || claims.iss !== issuer || ![claims.aud].flat().includes(env.POLICY_AUD) || !(claims.exp > now) || !claims.email) throw new Error('claims');
  return claims.email.toLowerCase();
}

export async function onRequest(context) {
  const {request, env, data} = context;
  if (!env.TEAM_DOMAIN || !env.POLICY_AUD || !env.DB) return deny(500, 'Server is not set up yet. See README.');
  // Changes must come from this site.
  const origin = request.headers.get('Origin');
  if (request.method !== 'GET' && origin && origin !== new URL(request.url).origin) return deny(403, 'Bad origin');
  try { data.email = await verify(request.headers.get('Cf-Access-Jwt-Assertion') || '', env); }
  catch (e) { return deny(401, 'Sign in required'); }
  const res = await context.next();
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store');
  return out;
}
