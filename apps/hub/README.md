# `@harrhy/hub`

Thin `Host`-dispatching Cloudflare Worker / `workerd` public hub composing Remix 3 sub-routers (`remix/router` + `remix/routes`) over Lean-modeled `@harrhy/orbit` Drizzle SQLite Orbs (`SiteOrbObject`, `PluginOrbObject`, `AuthStoreOrbObject`, `HarbourOrbObject`, `PlowOrbObject`, `PlowSourceOrbObject`), per-site R2 buckets, `@harrhy/logger` OTLP wide events, `@harrhy/mcp`, and `@harrhy/atproto`.

## Subdomains & storage

- `jack.localhost:4200` / `jackharrhy.com` — Garden public site (`src/routers/garden.ts`, `MEDIA_BUCKET`)
- `teacms.localhost:4200` / `teacms.harrhy.xyz` — TeaCMS editor & Cap'n Web mutations (`@harrhy/teacms`)
- `andrew.localhost:4200` / `andrewgossecomposer.com` — Andrew Gosse site (`ANDREW_MEDIA_BUCKET`)
- `luke.localhost:4200` / `luke.jackharrhy.dev` — Luke Blackmore site (`LUKE_MEDIA_BUCKET`)
- `auth.localhost:4200` / `auth.harrhy.xyz` — ATProto OAuth, PDS login, claim, and `/bounce` handoff (`src/routers/auth.ts`)
- `siliconharbour.localhost:4200` / `siliconharbour.dev` — Silicon Harbour JSON API, RSS 2.0 feeds, and `@harrhy/mcp` backed by `HarbourOrbObject` (`src/routers/harbour.ts`)
- `plow.localhost:4200` / `plow.harrhy.xyz` (`plow.jackharrhy.dev` redirects) — Where the Plow map with address search, `/replay` studio (area replays exported to MP4 in the browser), JSON API, MCP, double opt-in mail, and `/manage` (`src/routers/plow.ts`). One alarm-driven `PlowSourceOrbObject` per AVL feed keeps 14 days of positions hot and archives older days to `PLOW_BUCKET`; `PlowOrbObject` streams the live board over Cap'n Web. `PlowCameraOrbObject` keeps the 511 NL highway camera, City of St. John's road camera and NTV webcam registry, archives provincial and city frames to `PLOW_BUCKET`, and records plows spotted near cameras. `PlowWeatherOrbObject` archives ECCC radar frames to `PLOW_BUCKET` (30 days), keeps weather warnings and St. John's observations, and fetches the HRDPS wind grid and snowfall run every 30 minutes for the wind particle and snowfall layers. `PlowStreetsOrbObject` copies the city's street-priority layer, matches St. John's plow trails to street segments every two minutes (time since a plow passed, history kept 400 days), and keeps the city's snow-removal notices. `PlowPowerOrbObject` polls Newfoundland Power's outage map every two minutes and keeps the outage and area history their map doesn't (shown on the map only, not in the public API). `PlowClosuresOrbObject` keeps NL Schools closures and storm notices from town and MUN news feeds. `PlowTransitOrbObject` polls Metrobus FleetView every 20 seconds, keeps bus positions (14 days hot, then daily archives in `PLOW_BUCKET`) and lateness, and syncs route outlines from GTFS daily (shown on the map only, not in the public API). Mail goes through Nightmail when `NIGHTMAIL_API_KEY` + `NIGHTMAIL_PLOW_LIST_ID` are set, otherwise to a dev outbox shown in `/manage`. With `NL511_API_KEY`, cameras come from 511's developer API and `/api/roads` + `/api/road-events` serve winter road conditions and incidents (drawn on the map), and `/api/ferries` ferry status. Secrets live in the gitignored `apps/hub/.dev.vars`; both `pnpm dev` and `pnpm serve` load it. To replay real plow days locally, export archives from a production snapshot in the where-the-plow repo (`cli.py db-pull`, `db-use-prod`, `export-archives`) and load them with `pnpm seed:plow --from <where-the-plow>/data/harrhy-archives`.

## Firewall

`FireOrbObject` is the hub's own small firewall. Hourly it pulls Spamhaus DROP and FireHOL level1, and it bans for a day any address that asks for paths no hub site serves but scanners always try (`.php`, `/.env`, `/.git`, `wp-login`, ...) three times within five minutes; one stray request is forgiven. Each isolate caches the compiled rules in memory and re-syncs every 30 seconds in the background, so a request costs an address parse and a binary search, never a DO call. Blocked requests get a bare `403` and skip routing and telemetry; the Orb keeps daily counts instead. Private and reserved space is never blocked. Both layers start in `log` mode (matches are counted and tagged `fire.rule` in telemetry, but let through). Manage it with `harrhy fire` (`status`, `bans`, `check <ip>`, `ban`, `unban`, `allow`, `mode <feeds|tripwire> <off|log|block>`, `refresh`), which calls the operator-only `/api/fire` on the auth host.

## ATProto Spaces XRPC & telemetry

- `GET /xrpc/com.atproto.managedspace.checkAccess` — `managedspace` access oracle backed by `SiteOrbObject` via DO RPC
- `POST /xrpc/com.atproto.space.confirmRegistration` & `POST /xrpc/com.atproto.space.notifySpaceUpdate` — verified Space write notification webhooks
- Optional `TELEMETRY_OTLP_URL` + `TELEMETRY_TOKEN` — ships OTLP/JSON wide events and traceparent spans to [`@harrhy/telemetry`](../telemetry/README.md)

## Development & checks

```sh
pnpm run hub:dev
pnpm run hub:check
```

`hub:check` includes the seeded randomized tests (`PLOW_TEST_SEED=<n>` reproduces a failure, `PLOW_TEST_RUNS=<n>` soaks); `pnpm --filter @harrhy/hub run test:browser` builds and runs the Where the Plow browser and e2e tests in Playwright.
