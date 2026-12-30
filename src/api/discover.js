import {hasIgdb} from '../igdb.js';
import {view} from '../discover.js';

export async function onRequestGet({env}) {
  if (!hasIgdb(env)) return Response.json({error: 'no-key'}, {status: 503});
  try { return Response.json(await view(env)); }
  catch (e) { console.log('discover: ' + e.message); return Response.json({error: 'lookup failed'}, {status: 502}); }
}
