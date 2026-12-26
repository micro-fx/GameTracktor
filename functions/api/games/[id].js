import {table, valid, upsert} from '../../_games.js';

export async function onRequestPut({request, env, data, params}) {
  const g = {...await request.json().catch(() => null), id: params.id};
  if (!valid(g)) return Response.json({error: 'Bad game'}, {status: 400});
  await table(env.DB);
  await upsert(env.DB, data.email, g).run();
  return Response.json({ok: true});
}

export async function onRequestDelete({env, data, params}) {
  await table(env.DB);
  await env.DB.prepare('DELETE FROM games WHERE user = ? AND id = ?').bind(data.email, params.id).run();
  return Response.json({ok: true});
}
