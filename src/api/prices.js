import {tables, view, refresh, lookup, norm} from '../prices.js';

const off = () => Response.json({ready: false, prices: {}, time: 0, due: 0});

// Saved prices, straight away.
export async function onRequestGet({env, data}) {
  if (!env.GGDEALS_KEY) return off();
  await tables(env.DB);
  return Response.json(await view(env, data.email));
}

// Update one batch of old prices. With {game: id}, that game's other platforms, DLC and editions too.
export async function onRequestPost({request, env, data}) {
  if (!env.GGDEALS_KEY) return off();
  const body = await request.json().catch(() => null);
  await tables(env.DB);
  const {left, ok} = await refresh(env, data.email, typeof body?.game === 'string' ? body.game : '');
  return Response.json({...await view(env, data.email), left, ok});
}

// A pasted GG.deals link replaces the guessed page.
export async function onRequestPut({request, env, data}) {
  if (!env.GGDEALS_KEY) return off();
  const b = await request.json().catch(() => null);
  const slug = typeof b?.url === 'string' && b.url.match(/^https:\/\/(?:www\.)?gg\.deals\/(?:[a-z]{2}\/)?(?:game|dlc|pack)\/([a-z0-9-]{1,200})\/?$/)?.[1];
  const text = (v, max) => typeof v === 'string' && v.length <= max;
  if (!slug || !text(b.game, 120) || !b.game || !text(b.platform, 20) || !b.platform || !text(b.name ?? '', 200)) return Response.json({error: 'Bad link'}, {status: 400});
  await tables(env.DB);
  const found = await lookup(env, [slug]).catch(() => null);
  if (!found) return Response.json({error: 'busy'}, {status: 502});
  if (!found[slug]) return Response.json({error: 'Not found'}, {status: 404});
  // The old starting price belonged to another page.
  await env.DB.prepare('INSERT OR REPLACE INTO price_links (user, game, spot, slug, start) VALUES (?,?,?,?,0)')
    .bind(data.email, norm(b.game), b.platform + (b.name ? '|' + b.name : ''), slug).run();
  return Response.json(await view(env, data.email));
}
