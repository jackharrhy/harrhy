# Worldview guide

Worldview (`worldview.harrhy.xyz`) is a Remix 3 BSP viewer and map editor backed by `@harrhy/worldview-renderer` and `@harrhy/maps-editor`. `worker.ts` renders `/`, `/viewer`, `/new-map`, `/editor`, and `/projects/*` via `app/controller.tsx`, proxies `/api/*`, `/auth/*`, and `/mcp` to `@harrhy/maps-service`, forwards `/sync/*` to `@harrhy/maps-collaboration`, and serves built assets.

## Develop

```sh
pnpm install
npm run check --workspace @harrhy/worldview
npm run dev --workspace @harrhy/worldview
```

`dev` builds unhashed client assets into `dist/client-dev`, starts Wrangler at `http://localhost:8790`, and runs a local fixture server on port `8793`. Production builds emit hashed assets into `dist/client`.

Example, local file, and remote URL viewer modes work standalone. Hosted projects and collaboration require `@harrhy/maps-service` (`http://127.0.0.1:8792`) and `@harrhy/maps-collaboration` (`http://127.0.0.1:8787`), e.g. `docker compose up --build -d maps-service`. Override backend origins with `HARRHY_MAPS_SERVICE_ORIGIN` / `HARRHY_MAPS_COLLABORATION_ORIGIN` (`CELLD_VAR_*` in Celld), set `HARRHY_MAPS_URL` to the public Worldview origin, and share `HARRHY_MAPS_REALTIME_TICKET_SECRET` between the service and collaboration Worker.

## Checks and local fixtures

- `npm run test:hosted --workspace @harrhy/worldview`: browser flow across Worldview UI, `maps-service`, `maps-collaboration`, and disposable Auth/compiler fixtures.
- `npm run test:gpu --workspace @harrhy/worldview`: headless Chromium WebGPU check (brush editing, Quake/GoldSrc/BSP2/Quake II rendering, overview PNG, walkability sidecar).
- `npm run test:embed --workspace @harrhy/worldview`: standalone `@harrhy/worldview-renderer/standalone` element test.
- **Local fixtures:** place game/mod directories under ignored `apps/worldview/local/` (or set `HARRHY_MAPS_LOCAL_FIXTURE_ROOT`), with optional `.tea-maps.json` and `.tea-maps-walkability.json` sidecars. Never commit game files or put them in `public/`.
- **Archive and Steam corpus scripts:** `archive:goldsrc`, `archive:goldsrc:client`, `corpus:steam`, `corpus:check`, `test:corpus:gpu`, and `test:corpus:gpu:all` (private corpus; not required by CI).

## Viewer (`/viewer`)

Renders `<tea-map-view>` for generated examples (`?example=quake|quake2`), local fixtures (`?fixture=<id>`), dropped/selected `.bsp` files or local game folders, CORS-enabled remote URLs (`?bsp=<url>&gameBase=<url>`), and signed-in hosted BSP builds with mounted project WADs, palettes, textures, skyboxes, sprites, and sounds.

Supports shareable `?camera=x,y,z,yaw,pitch` links, walk/fly controls, format and entity diagnostics, overview PNG export, walkability navigation graphs, and map audio.

## Editor (`/editor`, `/new-map`, `/projects/*`)

- **Geometry & tools:** four-viewport WebGPU editor (with numeric/source editing fallback when WebGPU is unavailable) supporting brush/face/vertex/edge/clip/hull/sweep/shape/point-entity tools, CSG (`Convex merge`, `Intersect`, `Subtract`, `Hollow`), selection brushes, TrenchBroom-compatible layers and linked groups, UV/material/alignment/Quake II surface inspectors, issues/repairs, and read-only map references.
- **Local persistence:** source-preserving `.map` save/download (patching untouched source when safe, plus normalized export), browser-local WAD/palette imports, and IndexedDB recovery history (up to 20 automatic versions + protected checkpoints).
- **Hosted projects & collaboration:** `/projects/:id` manages hosted maps, mounted resources (≤512 MiB/file), and member roles. Hosted editing syncs semantic operations over `/sync/maps/:mapId/*` with live presence, personalized undo/redo, hosted checkpoints, source comparison/replacement (≤2 MiB), and offline recovery copies stored in `tea-maps-collaboration` IndexedDB.

## WebMCP, security, and hosting

- **WebMCP:** registers `tea_maps_*` inspection and editing tools via [`@harrhy/webmcp`](../../packages/webmcp/README.md) when `document.modelContext` is supported.
- **CSP:** Remix applies per-request nonces to private `no-store` HTML while allowing remote HTTP(S) map fetches.
- **Production:** UI and collaboration Workers run on separate Celld instances alongside the Node `maps-service` container. See [MIT license](../../apps/worldview/LICENSE), [third-party notices](../../THIRD_PARTY_NOTICES.md), [renderer guide](../../packages/maps-renderer/README.md), [editor core guide](../../packages/maps-editor/README.md), and [container policy](../node-images.md).
