# Oʻahu Overdrive

A 3D browser arcade racer with three endless courses and a daily 90-second distance challenge. Kalani Coast draws on satellite imagery of the Kalanianaʻole Highway corridor near Kalani High School. Lava Run and Neon Harbor are fictional courses.

## Play locally

Use Node.js 22.12 or later. Install the locked dependencies and start the game.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:5173. The dev command starts a loopback-only Vite server and a local Cloudflare Worker with a local D1 database. The first run creates a local signing secret automatically. The leaderboard in this environment is isolated from the published leaderboard.

Drive with WASD or the arrows. Hold Space while steering to drift. Hold Shift to use stored boost. Press R to restart and Esc to pause. Touch devices show pedals and steering controls. Endless gates add 11 seconds. Daily Challenge rotates through the three courses at midnight in Hawaiʻi.

## Build and verify

```sh
npm run check
npm run build
```

The frontend in `dist/` is static and uses relative asset paths for GitHub Pages project sites. If no leaderboard API is configured, Endless and Daily Practice work and personal bests stay on the browser.

## Publish the leaderboard

One-time account access requires signing in through the official [Cloudflare Wrangler OAuth flow](https://developers.cloudflare.com/workers/wrangler/commands/general/#login). A Cloudflare Workers account with a workers.dev subdomain is required.

```sh
npx wrangler login
npm run deploy:leaderboard -- https://OWNER.github.io oahu-overdrive-OWNER
```

Use the site’s origin without its repository path and a lowercase Worker name. The deploy command creates or reuses the named D1 database, applies migrations, uploads the Worker, generates a signing secret on first deploy, and checks the public API. Generated production configuration and local secrets are ignored by Git.

Use the returned Worker URL as the GitHub Actions repository variable `LEADERBOARD_API` and run the Pages workflow again.

```sh
gh variable set LEADERBOARD_API --repo OWNER/REPOSITORY --body https://WORKER.SUBDOMAIN.workers.dev
gh workflow run pages.yml --repo OWNER/REPOSITORY
```

Set GitHub Pages to use GitHub Actions. The included workflow builds and checks the static game on `main` and publishes it. For a custom domain, use the custom domain’s HTTPS origin when deploying the Worker.

Ranked scores are calculated by replaying the submitted controls on the server. The public scoreboard shows a display name and best distance for each guest profile. A browser-local guest ID is used for continuity. Clearing local browser data resets that profile and its ghosts. The Worker retains up to 30 days of score data.

## Map references

The [Hawaiʻi Statewide GIS Vivid satellite orthoimagery](https://geodata.hawaii.gov/arcgis/rest/services/SoH_Imagery/Vivid_2022/ImageServer) was the primary reference for Kalani Coast. The [Hawaiʻi DOT project-area aerial map](https://hidot.hawaii.gov/wp-content/uploads/2019/11/Presentation-NV-Community-Informational-Meeting-2019-11-5.pdf#page=3) helped confirm the highway and campus layout. The game uses original 3D geometry and condensed distances.

Third-party engine and font notices are included in `public/licenses/`.
