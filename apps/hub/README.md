# `@harrhy/hub`

Thin `Host`-dispatching Cloudflare Worker / `workerd` public hub composing Remix 3 sub-routers (`remix/router` + `remix/routes`) over Lean-modeled `@harrhy/orbit` Drizzle SQLite Orbs (`SiteOrbObject`, `PluginOrbObject`, `AuthStoreOrbObject`, `HarbourOrbObject`), per-site R2 buckets, `@harrhy/logger` OTLP wide events, `@harrhy/mcp`, and `@harrhy/atproto`.

## Subdomains & storage

- `jack.localhost:4200` / `jackharrhy.com` — Garden public site (`src/routers/garden.ts`, `MEDIA_BUCKET`)
- `teacms.localhost:4200` / `teacms.harrhy.xyz` — TeaCMS editor & Cap'n Web mutations (`@harrhy/teacms`)
- `andrew.localhost:4200` / `andrewgossecomposer.com` — Andrew Gosse site (`ANDREW_MEDIA_BUCKET`)
- `luke.localhost:4200` / `luke.jackharrhy.dev` — Luke Blackmore site (`LUKE_MEDIA_BUCKET`)
- `auth.localhost:4200` / `auth.harrhy.xyz` — ATProto OAuth, PDS login, claim, and `/bounce` handoff (`src/routers/auth.ts`)
- `siliconharbour.localhost:4200` / `siliconharbour.dev` — Silicon Harbour JSON API, RSS 2.0 feeds, and `@harrhy/mcp` backed by `HarbourOrbObject` (`src/routers/harbour.ts`)

## ATProto Spaces XRPC & telemetry

- `GET /xrpc/com.atproto.managedspace.checkAccess` — `managedspace` access oracle backed by `SiteOrbObject` via DO RPC
- `POST /xrpc/com.atproto.space.confirmRegistration` & `POST /xrpc/com.atproto.space.notifySpaceUpdate` — verified Space write notification webhooks
- Optional `TELEMETRY_OTLP_URL` + `TELEMETRY_TOKEN` — ships OTLP/JSON wide events and traceparent spans to [`@harrhy/telemetry`](../telemetry/README.md)

## Development & checks

```sh
pnpm run hub:dev
pnpm run hub:check
```
