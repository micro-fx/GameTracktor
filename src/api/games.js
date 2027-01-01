import {table, valid, upsert} from '../games.js';

export async function onRequestGet({env, data}) {
  await table(env.DB);
  const {results} = await env.DB.prepare('SELECT id, name, list, platform, format, image, extra, status, genre, about, info, minutes, edition, note, typed, last, nin, psn FROM games WHERE user = ?').bind(data.email).all();
  const parse = v => { try { return JSON.parse(v); } catch (e) { return null; } };
  return Response.json({email: data.email, games: results.map(g => ({...g, info: parse(g.info)}))});
}

// Restore a backup.
export async function onRequestPost({request, env, data}) {
  const items = await request.json().catch(() => null);
  if (!Array.isArray(items) || !items.length || items.length > 2000 || !items.every(valid)) return Response.json({error: 'Bad backup'}, {status: 400});
  await table(env.DB);
  for (let i = 0; i < items.length; i += 50) await env.DB.batch(items.slice(i, i + 50).map(g => upsert(env.DB, data.email, g)));
  return Response.json({saved: items.length});
}
