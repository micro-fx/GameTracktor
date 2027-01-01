# GameTracktor

A game collection tracker for PC, PS5, PS4, Xbox and Switch, installable on Android and usable in any browser.
Each person signs in with an email code and has their own library, synced across devices.

| Library, grid view | Library, rows view | Game page |
|---|---|---|
| ![Library as a grid](docs/library.png) | ![Library as rows](docs/rows.png) | ![Game page with two copies and prices](docs/game.png) |

| Wishlist | Deals | Stats |
|---|---|---|
| ![Wishlist sorted by release date](docs/wishlist.png) | ![Deals sorted by biggest discount](docs/deals.png) | ![Stats with a physical vs digital ring](docs/stats.png) |

| Settings | Omen theme | GTA theme |
|---|---|---|
| ![Settings with the Visual box open](docs/settings.png) | ![Library in the Omen theme](docs/omen.png) | ![Library in the GTA theme](docs/gta.png) |

*Screenshots use made-up games, and some show the design before January 2027.*

## Features

**Library and Wishlist**
- Separate Library and Wishlist pages, with a **Bought it** button to move games across; buying another copy of a game you own keeps its status
- One game, several copies (for example PC on Epic and Xbox), with a shared status
- The same statuses as Playnite: playing, on hold, plan to play, not played, played, beaten, completed or abandoned
- An edition for each copy, such as Ultimate or Phantom
- Physical or digital, PC store (Steam, Xbox, GOG, Epic, Ubisoft, EA, Battle.net, Cracked, Other), and Switch 1 or 2
- Search, grid or compact rows, and a filter sheet that counts the matches as you pick
- Sort by title, release date, playtime or critics score, and the Wishlist by price or biggest price drop since you added the game, in either order
- Release dates on the Wishlist, or TBD

**Game pages**
- A large picture, screenshots, developer and time to beat from IGDB, your own notes, and a menu to edit, fix or remove the game
- Playtime and when you last played, from Playnite, Nintendo and PlayStation. You can also type playtime in; the highest number is shown, never the sum
- Description, genres, themes and game modes, with box art matched by title from IGDB (RAWG as fallback)
- Critics score from IGDB, or Metacritic when IGDB has none; trailer and gameplay links
- Prices from GG.deals in PLN for every platform, DLC and edition

**Discover**
- Games coming to Xbox Game Pass and PS Plus in the next 3 months, with dates and plans. The full list adds later ones and those without a date
- Trending games each week, upcoming releases, critics' picks, and Wishlist games that are out, coming or on sale
- Deals by platform, with quick filters (under 50 zł, lowest ever, 75%+ off, critics 80+) and sorting by popularity, price, discount, release date or title

**Stats**
- Library value, physical vs digital, status, platforms, PC stores and top genres, with filters
- With Game Pass or PS Plus on, a switch between the games you own, each subscription and all games

**Playnite sync**, one way, from Playnite on a PC to the app
- Brings in every game you own, played or not, from all the stores set up in Playnite
- New games wait in a list where you add or skip them; games you already have are recognised
- PlayStation games that came with PS Plus are kept apart from the ones you bought
- Playtime on each game page, with a Library sort, kept up to date by itself

**Nintendo sync**, one way, from your Nintendo Account to the app
- Brings in every Switch and Switch 2 game you've played, cartridge or download, with hours and when you last played
- Switch games you already have, typed in or from Playnite, are matched instead of added twice, and keep their status, notes and format
- New games wait in a list where you pick Digital or Physical, then add or skip them
- Shows your total hours, first game, most played game and the last 7 days. Updates once a day, or with **Sync now**

**PlayStation sync**, one way, from your PlayStation account to the app
- Brings in the PS4 and PS5 games you've bought online or played, with hours and when you last played. It works without a PC
- Games you already have, typed in or from Playnite, are matched instead of added twice, and keep their status, notes and format
- New games wait in a list where you check Digital or Physical, then add or skip them. Games that came with PS Plus are marked
- Updates once a day, or with **Sync now**

**Settings**, as a list where each line opens a sheet
- **Theme, and Layout and size:** mobile, desktop or automatic layout; small, medium or large text and buttons; dark or light mode; seven themes. Saved on each device.
- **Account:** who is signed in, and sign out
- **Playnite:** connect or disconnect, review new games, and get the newest add-on
- **Nintendo and PlayStation:** connect or disconnect, sync now, and review new games
- **Subscriptions, Game Pass and PS Plus:** switch on the ones you have and pick your plan. Their games show in the Library and Stats, apart from the ones you own. Both lists are for Poland and update every day.
- **Backup:** save the whole collection to a JSON file, and restore it

**Offline:** your last loaded list can still be browsed without a connection.

## Themes
Orange (the default), Red, Pink, Blue and Purple change the accent colour. **Omen** adds navy cards that fade into colour, and **GTA** a neon sunset. All seven share one layout and work in dark and light mode.

## How it works
A Cloudflare Worker with a D1 database, behind Cloudflare Access. No build step.

| Path | What it holds |
|---|---|
| `public/index.html` | The whole app: page, styles and code |
| `public/sw.js` | Offline copy. Raise the number in `CACHE` when the app changes, so phones save a fresh copy |
| `src/` | API, sign-in check, prices and the Discover lists |
| `playnite/` | The Playnite add-on, in C#. `pack.sh` builds it into `public/gametracktor.pext` |
| `docs/` | Screenshots for this page |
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
   | `NINTENDO_KEY` (secret) | Optional, for Connect Nintendo: any random text of at least 32 characters. It encrypts the Nintendo sign-ins, so if you change it, everyone has to connect again |
   | `PLAYSTATION_KEY` (secret) | Optional, for Connect PlayStation: another random text of at least 32 characters. It works the same way for the PlayStation sign-ins |

Merging to `main` redeploys the app. A timer runs every 10 minutes to update Nintendo and PlayStation hours once a day and keep Discover up to date: Trending every Monday, upcoming games every day, games coming to Game Pass (from Microsoft's catalogue) and PS Plus (from PlayStation Blog announcements) every 2 days, and prices every 3 days, a few at a time. The first deals take a few hours.

## Connect Playnite
For Playnite 10. Each person does steps 2 and 3 with their own key.
1. **Once, in Cloudflare:** the add-on can't type in an email code, so its address must be public. Zero Trust → Access controls → Applications → this app → Edit → Destinations → Public path overrides → **Manage public paths**. Add `/playnite`, then Apply and Save. That address only accepts games sent with a valid key.
2. **On your PC, in the app:** Settings → Playnite → **Connect Playnite**. Download the add-on, open it, and restart Playnite.
3. **In Playnite:** Add-ons → Extensions settings → GameTracktor. Paste the key and save. The first sync starts straight away.

Games are sent when Playnite starts, when its library updates and after you play. **Extensions → GameTracktor → Sync now** does it by hand. Hidden games are left out. A key can only send games in, and Disconnect cancels it.

## Connect Nintendo
Add `NINTENDO_KEY` in Cloudflare once (see Setup). Then each person opens Settings → **Nintendo** and follows the three steps: sign in on Nintendo's website, copy the link behind the red button instead of opening it, and paste it in the app. It lasts about two years.

Nintendo has no official service for this. The app reads the same play history as Nintendo's own Store app, so it can stop working when Nintendo changes something. Games you never started, or have hidden on Nintendo, and 3DS and Wii U games are left out.

## Connect PlayStation
Add `PLAYSTATION_KEY` in Cloudflare once (see Setup). Then each person opens Settings → **PlayStation** and follows the three steps: sign in on PlayStation's website, open Sony's page with the sign-in code (NPSSO) and copy it, and paste it in the app. It lasts about two months, and the app says when it's time to do it again.

The code works like a password, so never share it. The app uses it once and doesn't save it. Sony has no official service for this and doesn't support it. The app reads the same lists as Sony's own phone app, so it can stop working when Sony changes something. Sony doesn't know which discs you own, so a disc game shows up once you've played it. PS3 and PS Vita games are left out.

## Add a setting or theme
- **Setting:** add it to the matching sheet (`setPlaynite`, `setPass`, `setPlus`, `setThemes`, `setSizes`) in `public/index.html`. For a new one, copy a sheet and a `class="set"` line in the `settings` section, and add the pair to the list that opens them.
- **Theme:** add it to `LOOKS.accent`, then give it an `--accent` colour (and `--deep` for light mode) in a `[data-accent=…]` rule. Special themes only change colours and lettering, so sizes stay the same everywhere.

## Install on Android
Open the site in Chrome → menu → Add to Home screen → Install.

## Privacy
Libraries are stored in your Cloudflare D1 database, so the account owner can see them. Playnite sync sends game names, platforms, stores, status, playtime and when you last played, never your store sign-ins; only a scrambled copy of the sync key is stored. Connect Nintendo stores your nickname, played games, hours and dates, and the sign-in Nintendo gives, encrypted with `NINTENDO_KEY`, which is not in the database. Disconnect deletes the sign-in and the day by day history. Connect PlayStation stores your PSN name, games, hours and dates, and the sign-in Sony gives, encrypted with `PLAYSTATION_KEY`. Disconnect deletes that sign-in. Searched titles are sent to IGDB and RAWG, and game titles to GG.deals for prices. Normal PC prices come from Steam, by game number only.

Game data and images from [IGDB](https://www.igdb.com) and [RAWG](https://rawg.io). Prices from [GG.deals](https://gg.deals).
