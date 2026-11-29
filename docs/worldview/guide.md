# Worldview guide

Worldview (`worldview.harrhy.xyz`) is a Remix 3 BSP viewer and map editor backed by `@harrhy/worldview-renderer` and `@harrhy/maps-editor`. `worker.ts` renders `/`, `/viewer`, `/new-map`, `/editor`, and `/projects/*` via `app/controller.tsx`, serves Cap'n Web (`POST /rpc`) and `@harrhy/live-state` (`GET /rpc/live`) alongside `/auth/*`, `/mcp`, `/api/*`, and `/sync/maps/:mapId/*` via its `MapsServiceCell` and `MapCell` SQLite Durable Objects and `BLOBS` R2 bucket, and serves built assets.

## Develop

```sh
pnpm install
pnpm --filter @harrhy/worldview run check
pnpm --filter @harrhy/worldview run dev
```

`dev` builds unhashed client assets into `dist/client-dev`, starts Wrangler at `http://localhost:8790` using `wrangler.dev.jsonc`, and runs a local fixture server on `HARRHY_MAPS_LOCAL_FIXTURE_PORT` (default `8793`). Production builds emit hashed assets into `dist/client`.

Example, local file, and remote URL viewer modes work standalone without external configuration. Hosted sign-in, Artbin asset proxying, and optional external build dispatch read `AUTH_*`, `HARRHY_MAPS_REALTIME_TICKET_SECRET`, `HARRHY_MAPS_ARTBIN_*`, `HARRHY_MAPS_URL`, and `HARRHY_MAPS_*_COMPILER_URL` from `.dev.vars` or Worker secrets.

## Checks and local fixtures

- `pnpm --filter @harrhy/worldview run test:worker`: `@cloudflare/vitest-plugin` Worker, Durable Object (`MapCell` / `MapsServiceCell`), R2 `BLOBS`, Cap'n Web, `@harrhy/live-state`, and MCP checks.
- `pnpm --filter @harrhy/worldview run test:hosted`: browser flow across the consolidated Worldview Wrangler Worker and disposable Auth/compiler HTTP fixtures.
- `pnpm --filter @harrhy/worldview run test:gpu`: headless Chromium WebGPU check (brush editing, Quake/GoldSrc/BSP2/Quake II rendering, overview PNG, walkability sidecar).
- `pnpm --filter @harrhy/worldview run test:embed`: standalone `@harrhy/worldview-renderer/standalone` element test.
- **Local fixtures:** place game/mod directories under ignored `apps/worldview/local/` (or set `HARRHY_MAPS_LOCAL_FIXTURE_ROOT`), with optional `.tea-maps.json` and `.tea-maps-walkability.json` sidecars. Never commit game files or put them in `public/`.
- **Archive and Steam corpus scripts:** `archive:goldsrc`, `archive:goldsrc:client`, `corpus:steam`, `corpus:check`, `test:corpus:gpu`, and `test:corpus:gpu:all` (private corpus; not required by CI).

## Viewer (`/viewer`)

Renders `<tea-map-view>` for generated examples (`?example=quake|quake2`), local fixtures (`?fixture=<id>`), dropped/selected `.bsp` files or local game folders, CORS-enabled remote URLs (`?bsp=<url>&gameBase=<url>`), and signed-in hosted BSP builds with mounted project WADs, palettes, textures, skyboxes, sprites, and sounds.

Supports shareable `?camera=x,y,z,yaw,pitch` links, walk/fly controls, format and entity diagnostics, overview PNG export, walkability navigation graphs, and map audio.

## Editor (`/editor`, `/new-map`, `/projects/*`)

- **Geometry & tools:** four-viewport WebGPU editor (with numeric/source editing fallback when WebGPU is unavailable) supporting brush/face/vertex/edge/clip/hull/sweep/shape/point-entity tools, CSG (`Convex merge`, `Intersect`, `Subtract`, `Hollow`), selection brushes, TrenchBroom-compatible layers and linked groups, UV/material/alignment/Quake II surface inspectors, issues/repairs, and read-only map references.
- **Local persistence:** source-preserving `.map` save/download (patching untouched source when safe, plus normalized export), browser-local WAD/palette imports, and IndexedDB recovery history (up to 20 automatic versions + protected checkpoints).
- **Hosted projects & collaboration:** `/projects/:id` manages hosted maps, mounted R2 resources (≤512 MiB/file, ≤1 GiB/project), and member roles. Hosted editing syncs semantic operations over `/sync/maps/:mapId/*` (`MapCell` DO) with live presence, personalized undo/redo, hosted checkpoints, source comparison/replacement (≤2 MiB), and offline recovery copies stored in `tea-maps-collaboration` IndexedDB.

## WebMCP, security, and hosting

- **WebMCP:** registers `tea_maps_*` inspection and editing tools via [`@harrhy/webmcp`](../../packages/webmcp/README.md) when `document.modelContext` is supported.
- **CSP:** Remix applies per-request nonces to private `no-store` HTML while allowing remote HTTP(S) map fetches.
- **Production:** Worldview runs as a consolidated Worker with `MapCell` and `MapsServiceCell` Durable Objects and `BLOBS` R2 storage (targeted for Cloudflare Workers, with Celld container support in `apps/worldview/Dockerfile`). See [MIT license](../../apps/worldview/LICENSE), [third-party notices](../../THIRD_PARTY_NOTICES.md), [renderer guide](../../packages/maps-renderer/README.md), [editor core guide](../../packages/maps-editor/README.md), and [container policy](../node-images.md).
