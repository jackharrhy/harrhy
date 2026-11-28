# Ref guide

Ref is a private shared board for images and links (inspired by [metalfinger/refboard](https://github.com/metalfinger/refboard)). It runs as a Remix 3 Worker with SQLite Durable Objects, hibernatable WebSockets, R2-compatible `MEDIA` storage, and shared controls from [`@harrhy/ui`](../../packages/ui/README.md). Every approved member shares the same boards.

## Run locally

Requires Node.js 26 LTS (26.13.0+). From the repo root:

```sh
pnpm install
cp apps/ref/.dev.vars.example apps/ref/.dev.vars
npm run ref:dev
```

Open <http://127.0.0.1:8787> and sign in via the local [`@harrhy/dev-auth`](../../packages/dev-auth/README.md) OAuth PKCE issuer. Local Wrangler state lives in ignored `apps/ref/.wrangler/`. `/health` checks liveness; `/ready` also reads `DirectoryCell`.

## Auth and origins

Production sign-in requires `AUTH_ISSUER`, `AUTH_CLIENT_ID`, `AUTH_PROJECT_ID`, `AUTH_ORGANIZATION_ID`, and `AUTH_PUBLIC_ORIGIN` (`https://ref.jackharrhy.dev`) with the exact `/auth/callback` registered. Subject-bound sessions live in `DirectoryCell` and expire within one hour.

Setting `HARRHY_REF_ALTERNATE_BROWSER_ORIGIN` (or `CELLD_VAR_HARRHY_REF_ALTERNATE_BROWSER_ORIGIN`) adds a second HTTPS browser origin; trusted ingress must forward that origin and strip client forwarding headers. Session cookies stay host-only; MCP and archive resource IDs stay on `AUTH_PUBLIC_ORIGIN`.

## Architecture and media lifecycle

- `worker.ts`: validates OAuth callbacks, resolves session cookies, and dispatches requests.
- `DirectoryCell`: SQLite store for sessions and the shared board list.
- `BoardCell`: per-board SQLite store for items, link previews, asset metadata, and hibernatable WebSocket broadcasts (~10,000-entry operation log deduplication window).
- `MEDIA`: stores uploaded images (PNG, JPEG, GIF, WebP up to 20 MB) and cached link previews. Uploads stage a `pending_media_writes` intent before writing bytes; unattached writes expire after 15 minutes, uncertain puts leave tombstones retried by daily alarms, and removing the last item referencing an asset reclaims its media.
- `app/assets/board.ts`: DOM canvas editor (pan/zoom, uploads, optimistic edits, reconnect, LOD image decoding). Remix 3.2 supplies per-request CSP nonces for private `no-store` HTML.
- `app/logging.ts`: emits one wide JSON completion event per request via `@harrhy/logger` (see [logging skill](../../.agents/skills/logging/SKILL.md)), exposing `X-Request-Id` and emitting separate job events for board operations, MCP tool calls, and cleanup alarms.

## MCP and browser WebMCP

- **HTTP MCP (`POST /mcp`):** metadata at `/.well-known/oauth-protected-resource/mcp`, 28 MB request limit, authorized only by delegated human OAuth tokens (`member` or `admin` plus `boards-read` and/or `boards-write`; never browser cookies).
  - Read (`boards-read`): `boards_list`, `board_get`, `asset_get`, `export_start`, `export_status`.
  - Write (`boards-write`): `board_create`, `board_rename`, `asset_upload`, `link_add`, `link_refresh`, `item_create`, `item_transform`, `item_remove` (item writes require UUID `operationId` and `baseRevision`).
- **Browser WebMCP (`app/assets/board-webmcp.ts`):** uses [`@harrhy/webmcp`](../../packages/webmcp/README.md) to register `ref_board_context`, `ref_board_select`, `ref_board_focus`, `ref_board_fit`, `ref_item_transform`, and `ref_item_remove` on live authenticated boards when `document.modelContext` is available.

## Export, backup, and restore

- **Portable tar export:** start from **Export archive** (requires a delegated `admin` + `archive-read` token) or via MCP `export_start` / `export_status` (see [export-consent.md](export-consent.md)). One job runs per instance (15 min TTL; limits: 32 boards, 4,000 items, 256 files, 512 MiB).
- **Archive CLI:** requires `REF_ACCESS_TOKEN` or `REF_ACCESS_TOKEN_FILE` (`archive-read` for backup; `archive-read` + `archive-restore` for restore; resource metadata at `/.well-known/oauth-protected-resource/api/archive`). For local checks, mint a token with `node packages/dev-auth/token.mjs /private/token-file`.

```sh
REF_URL=https://ref.example.com npm run backup --workspace @harrhy/ref -- /safe/place/ref-backup
REF_URL=https://new-ref.example.com npm run restore --workspace @harrhy/ref -- /safe/place/ref-backup
```

Restore targets an empty instance, verifies every file before writing, preserves board/item IDs and media, and is resumable if interrupted.

## Checks and hosting

```sh
npm run ref:check
npm run test:images --workspace @harrhy/ref
CELLD_BIN=/absolute/path/to/celld npm run test:celld --workspace @harrhy/ref
```

`test:celld` runs the browser smoke, MCP SDK clients, and `SIGKILL` + empty-replica cold restore against an isolated SQLite store.

Root `compose.yml` serves `ref.localhost` with a local `ref-auth.localhost:8786` issuer. Production runs `apps/ref/Dockerfile` (`ghcr.io/jackharrhy/ref:latest`, pinned Celld runtime per [celld-runtime.md](../celld-runtime.md)) with authoritative SQLite storage under `/app/.celld/object-store/` and replicas under `/app/.celld/state/`. See [node-images.md](../node-images.md).
