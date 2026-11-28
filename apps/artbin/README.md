# @harrhy/artbin-app

Game asset archive, folder organizer, image/BSP preview generator, and API backing `@harrhy/artbin` (CLI) at `https://artbin.jackharrhy.dev`.

## Entry points

- `server.ts`, `app/router.ts`, `app/assets.ts` — Node HTTP server, Remix routes, and browser modules.
- `app/ui/` — archive layouts built on `@harrhy/ui` (Artbin theme, self-hosted Fraunces / IBM Plex fonts).
- `src/db/`, `drizzle/` — SQLite schema and migrations.
- `src/lib/` — asset storage, ImageMagick thumbnails, and `@harrhy/worldview-renderer` BSP previews.
- `app/operations/catalog.ts`, `app/actions/mcp/controller.ts` — MCP tool catalog and endpoint.

## Run and check

Requires Node 26 LTS, ImageMagick, and Playwright Chromium for browser checks.

```sh
pnpm run artbin:dev
pnpm run artbin:check
```

Local dev runs with an admin session unless `ARTBIN_REQUIRE_AUTH=1`. Storage defaults to `data/artbin.db`, `public`, and `tmp/uploads` (override with `ARTBIN_DB_PATH`, `ARTBIN_PUBLIC_DIR`, `ARTBIN_TEMP_DIR`). Jack Auth settings live in `.env.example`.

CLI docs live in [apps/artbin-cli/README.md](../artbin-cli/README.md); shared scan/upload logic lives in `packages/artbin-core`.
