// Serves the API. Files in public/ are served by Cloudflare directly.
import {onRequest as auth} from './auth.js';
import * as games from './api/games.js';
import * as game from './api/game.js';
import * as search from './api/search.js';
import * as details from './api/details.js';
import * as prices from './api/prices.js';
import * as discover from './api/discover.js';
import * as sync from './api/sync.js';
import * as gamepass from './api/gamepass.js';
import * as psplus from './api/psplus.js';
import * as nintendo from './api/nintendo.js';
import * as playstation from './api/playstation.js';
import {receive} from './playnite.js';
import {tick} from './discover.js';
import {step} from './gamepass.js';
import {tick as plusTick} from './psplus.js';
import {tick as nintendoTick} from './nintendo.js';
import {tick as playstationTick} from './playstation.js';

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    // The Playnite add-on has its own key instead of an email sign-in.
    if (pathname === '/playnite') return receive(request, env);
    const data = {}, params = {};
    const next = async () => {
      let handlers;
      const id = pathname.match(/^\/api\/games\/([\w-]+)$/);
      if (pathname === '/api/games') handlers = games;
      else if (pathname === '/api/search') handlers = search;
      else if (pathname === '/api/details') handlers = details;
      else if (pathname === '/api/prices') handlers = prices;
      else if (pathname === '/api/discover') handlers = discover;
      else if (pathname === '/api/sync') handlers = sync;
      else if (pathname === '/api/gamepass') handlers = gamepass;
      else if (pathname === '/api/psplus') handlers = psplus;
      else if (pathname === '/api/nintendo') handlers = nintendo;
      else if (pathname === '/api/playstation') handlers = playstation;
      else if (id) { handlers = game; params.id = id[1]; }
      const name = 'onRequest' + request.method[0] + request.method.slice(1).toLowerCase();
      if (!handlers?.[name]) return Response.json({error: 'Not found'}, {status: 404});
      return handlers[name]({request, env, data, params});
    };
    return auth({request, env, data, next});
  },
  // The timer that keeps Nintendo and PlayStation hours, the Game Pass list, the PS Plus list and Discover up to date. One of them at a time, to stay within Cloudflare's limits.
  async scheduled(event, env) {
    let busy = false;
    if (env.DB) try { busy = await nintendoTick(env); } catch (e) { console.log(e.message); }
    if (env.DB && !busy) try { busy = await playstationTick(env); } catch (e) { console.log(e.message); }
    if (env.DB && !busy) try { busy = await step(env); } catch (e) { console.log(e.message); }
    if (env.DB && !busy) try { busy = await plusTick(env); } catch (e) { console.log(e.message); }
    if (!busy) await tick(env);
  }
};
