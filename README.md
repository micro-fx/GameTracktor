# GameTracktor

Track the games you own and want on PC, PS5, Xbox and Switch.
Each person signs in with an email code and has a separate library, synced across devices.

## Cloudflare setup
1. **Pages:** connect this repository. No framework, no build command, output directory `/`.
2. **Database:** Storage & Databases → D1 → create `gametracktor`. Then Pages project → Settings → Bindings → Add → D1, variable name `DB`.
3. **Sign-in:** Pages project → Settings → Enable access policy → Manage. In Zero Trust → Access → Applications, configure that application, remove the `*` from the subdomain, and save.
   Set the policy to Allow → Emails → each person's address. Then re-enable the access policy in the Pages settings to protect previews again.
4. **Variables** (Pages project → Settings → Variables and Secrets):
   - `TEAM_DOMAIN`: `https://<your-team>.cloudflareaccess.com`
   - `POLICY_AUD`: the Application Audience (AUD) tag of the application for the main site (not the preview one)
   - `RAWG_KEY` (secret): from https://rawg.io/apidocs
5. Redeploy.

The table is created automatically on first use.

## Install on Android
Open the site in Chrome → menu → Add to Home screen → Install.

Game data and images from [RAWG](https://rawg.io).
