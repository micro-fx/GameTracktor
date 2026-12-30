# GameTracktor

A game collection tracker for PC, PS5, PS4, Xbox and Switch, installable on Android and usable in any browser.
Each person signs in with an email code and has their own library, synced across devices.

| Library, grid view | Library, rows view | Game page |
|---|---|---|
| ![Library as a grid](docs/library.png) | ![Library as rows](docs/rows.png) | ![Game page with two copies](docs/game.png) |

| Wishlist | Add a game | Stats |
|---|---|---|
| ![Wishlist sorted by release date](docs/wishlist.png) | ![Add game form](docs/add.png) | ![Stats](docs/stats.png) |

*Screenshots use made-up games.*

## Features
- Separate Library and Wishlist pages, with a **Bought it** button to move games across; buying another copy of a game you own keeps its status
- One game, several copies (for example PC on Epic and Xbox), with a shared status
- Release dates on the wishlist, or TBD
- Status: playing, backlog or completed
- Physical or digital
- PC store: Steam, Xbox, GOG, Epic, Ubisoft, EA, Battle.net, Cracked, Other
- Switch 1 or Switch 2
- Game details: description, genres, themes and game modes
- Critics score from IGDB, or Metacritic when IGDB has none; trailer and gameplay links
- Box art matched by title, from IGDB (RAWG as fallback)
- Search, tick-box filters, and grid or rows view on both Library and Wishlist
- Sort either list A to Z or by release date; games without a date go last
- Prices from GG.deals in PLN: the cheapest on each Wishlist game, and every platform, DLC and edition on the game page
- Sort the Wishlist by price or biggest price drop since you added the game
- Discover: trending games each week, upcoming releases, deals by platform, Wishlist games that are out, coming or on sale, and critics' picks
- Stats: library value, physical vs digital, status, platforms, PC stores and top genres, with filters
- Backup and restore
- Mobile, desktop or automatic screen size, small, medium or large text and buttons, dark or light mode, and seven themes (five colours, Omen with gradient cards, and GTA with a neon sunset), chosen in Settings for each device
- Offline browsing of your last loaded list

## How it works
A Cloudflare Worker with a D1 database, behind Cloudflare Access. No build step.

| Path | What it holds |
|---|---|
| `public/` | The app |
| `src/` | API and sign-in check |
| `wrangler.jsonc` | Cloudflare settings |

## Setup
1. **Deploy:** Workers & Pages → Create application → From Git repository → this repo.
   - Project name: `gametracktor`
   - Build command: empty
   - Deploy command: `npx wrangler deploy`
   - Preview command: `npx wrangler versions upload`, with preview builds off

   The database is created on the first deploy.
2. **Protect it:** the Worker → Security → Enable access.
3. **Email sign-in:** Zero Trust → Integrations → Identity providers → add **One-time PIN**.
4. **Who can sign in:** Zero Trust → Access controls → Applications → this app.
   Add an **Allow** policy with each person's email, and tick One-time PIN under Login methods.
5. **Variables:** the Worker → Settings → Variables and Secrets.

   | Name | Value |
   |---|---|
   | `TEAM_DOMAIN` | `https://<your-team>.cloudflareaccess.com` |
   | `POLICY_AUD` | The Access application's AUD tag |
   | `RAWG_KEY` (secret) | Free key from [RAWG](https://rawg.io/apidocs), as a fallback |
   | `IGDB_CLIENT_ID` | Client ID of an app registered at [dev.twitch.tv](https://dev.twitch.tv/console) |
   | `IGDB_CLIENT_SECRET` (secret) | That app's client secret |
   | `GGDEALS_KEY` (secret) | Optional, for prices: your API key from [GG.deals](https://gg.deals/api/) |

Merging to `main` redeploys the app. A timer runs every 10 minutes to keep Discover up to date: Trending every Monday, upcoming games every day, and prices every 3 days, a few at a time. The first deals take a few hours.

## Install on Android
Open the site in Chrome → menu → Add to Home screen → Install.

## Privacy
Libraries are stored in your Cloudflare D1 database, so the account owner can see them. Searched titles are sent to IGDB and RAWG, and game titles to GG.deals for prices. Normal PC prices come from Steam, by game number only.

Game data and images from [IGDB](https://www.igdb.com) and [RAWG](https://rawg.io). Prices from [GG.deals](https://gg.deals).
