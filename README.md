# GameTracktor

A game collection tracker for PC, PS5, Xbox and Switch, installable on Android and usable in any browser.
Each person signs in with an email code and has their own library, synced across devices.

| Library | Rows | Add a game | Stats |
|---|---|---|---|
| ![Library grid](docs/library.png) | ![Library rows](docs/rows.png) | ![Add game form](docs/add.png) | ![Stats](docs/stats.png) |

*Screenshots use made-up games.*

## Features
- Library and wishlist, with a **Bought it** button to move games across
- Physical or digital
- PC store: Steam, Xbox, GOG, Epic, Ubisoft, EA, Battle.net, Cracked, Other
- Switch 1 or Switch 2
- Pictures matched by title, from RAWG
- Search, platform and format filters, grid or rows view, stats
- Backup and restore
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
   | `RAWG_KEY` (secret) | Free key from [RAWG](https://rawg.io/apidocs) |

Merging to `main` redeploys the app.

## Install on Android
Open the site in Chrome → menu → Add to Home screen → Install.

## Privacy
Libraries are stored in your Cloudflare D1 database, so the account owner can see them. Searched titles are sent to RAWG.

Game data and images from [RAWG](https://rawg.io).
