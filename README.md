# GameTracktor

Track the games you own and want on PC, PS5, Xbox and Switch.
Each person signs in with an email code and has a separate library, synced across devices.

## Cloudflare setup (Workers)
1. **Workers & Pages** → Create application → From Git repository → this repo. Project name `gametracktor`, no build command, deploy command `npx wrangler deploy`. The database is created automatically.
2. **Sign-in:** the Worker → Access → require sign-in for all traffic, allowing only the email addresses you choose.
3. **Variables** (Worker → Settings → Variables and Secrets):
   - `TEAM_DOMAIN`: `https://<your-team>.cloudflareaccess.com`
   - `POLICY_AUD`: the AUD tag of that Access application
   - `RAWG_KEY` (secret): from https://rawg.io/apidocs

## Install on Android
Open the site in Chrome → menu → Add to Home screen → Install.

Game data and images from [RAWG](https://rawg.io).
