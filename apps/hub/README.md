# `@harrhy/hub`

Thin `Host`-dispatching Cloudflare Worker / `workerd` public hub composing Remix 3 sub-routers over `@harrhy/orbit` Orbs (`SiteOrbObject`, `PluginOrbObject`, `AuthStoreOrbObject`), per-site R2 buckets, `@harrhy/logger` OTLP wide events, and `@harrhy/atproto`.

## Subdomains & storage

- `jack.localhost:4200` / `jackharrhy.com` — Garden public site (`src/routers/garden.ts`, `MEDIA_BUCKET`)
- `teacms.localhost:4200` / `teacms.harrhy.xyz` — TeaCMS editor & Cap'n Web mutations (`@harrhy/teacms`)
- `andrew.localhost:4200` / `andrewgossecomposer.com` — Andrew Gosse site (`ANDREW_MEDIA_BUCKET`)
- `luke.localhost:4200` / `luke.jackharrhy.dev` — Luke Blackmore site (`LUKE_MEDIA_BUCKET`)
- `auth.localhost:4200` / `auth.harrhy.xyz` — ATProto OAuth, PDS login, claim, and `/bounce` handoff (`src/routers/auth.ts`)

## ATProto Spaces XRPC & telemetry

- `GET /xrpc/com.atproto.managedspace.checkAccess` — `managedspace` access oracle backed by `SiteOrbObject` via DO RPC
- `POST /xrpc/com.atproto.space.confirmRegistration` & `POST /xrpc/com.atproto.space.notifySpaceUpdate` — verified Space write notification webhooks
- Optional `TELEMETRY_OTLP_URL` + `TELEMETRY_TOKEN` — ships OTLP/JSON wide events and traceparent spans to [`@harrhy/telemetry`](../telemetry/README.md)

## Development & checks

```sh
pnpm run hub:dev
pnpm run hub:check
```
