import {PLANS, PLAY, tables, step, view} from '../psplus.js';
import {tables as syncTables} from '../playnite.js';

export async function onRequestGet({request, env, data}) {
  await syncTables(env.DB);
  return Response.json(await view(env.DB, data.email, new URL(request.url).searchParams.get('have')));
}

// Save the switch, plan and console, or do the next step of the very first list.
export async function onRequestPost({request, env, data}) {
  const b = await request.json().catch(() => null);
  await tables(env.DB); await syncTables(env.DB);
  if (b?.build === true) {
    // Later updates are left to the timer.
    if (!await env.DB.prepare(`SELECT 1 FROM psplus WHERE name = 'catalog'`).first())
      try { await step(env); } catch (e) { console.log(e.message); return Response.json({error: 'lookup failed'}, {status: 502}); }
  } else {
    if (typeof b?.on !== 'boolean' || !PLANS.includes(b.plan) || !PLAY.includes(b.play?.[0])) return Response.json({error: 'Bad request'}, {status: 400});
    await env.DB.prepare('INSERT OR REPLACE INTO psplus_users (user, active, plan, play) VALUES (?,?,?,?)').bind(data.email, b.on ? 1 : 0, b.plan, b.play[0]).run();
  }
  return Response.json(await view(env.DB, data.email));
}
