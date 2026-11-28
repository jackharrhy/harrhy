# Radio Agent Guide

Radio is a multi-room synchronized audio player built with Remix 3 and Celld. Keep server-rendered routes correct first, then layer hydrated WebSocket and Web Audio behavior on top. Each room is one named Durable Object/cell.

Read Harrhy's root `AGENTS.md`, `apps/radio/README.md`, and `.agents/skills/remix/SKILL.md` before editing. Keep unit tests in adjacent `__tests__/` directories and Worker integration tests in `apps/radio/__tests__/worker/`.

## Commands

```sh
npm run dev           # Wrangler dev server
npm run dev:celld     # Local Celld compatibility run
npm run build         # Build client assets
npm run check         # Build, typecheck, tests, deploy dry-run
npm run test:celld    # Production-style Celld crash/restore smoke
npm run typecheck
npm run format && npm run lint
```

## Ownership

Put code in the narrowest owner; do not add generic `app/lib/` or `app/components/` buckets.

- `worker.ts`: Worker startup and public request dispatch.
- `app/routes.ts`, `app/router.ts`, `app/actions/controller.tsx`: URL contract, Remix middleware, and HTTP responses.
- `app/middleware/`: request rendering (`render.tsx`) and subject-bound Jack Auth sessions (`access.ts`).
- `app/data/`: Worker runtime and ranged media (`worker-radio-runtime.ts`), room cell (`radio-room-cell.ts`), room SQLite store (`radio-room-store.ts`), public directory (`room-directory-cell.ts`), protocol, and timing policy.
- `app/assets/`: hydrated browser behavior and radio UI; keep clock estimation, audio-timeline conversion, and drift correction as pure tested models.
- `app/ui/desktop/`: small local UI kit (theme tokens and reusable control/surface mixins). Prefer native semantic elements + Remix `mix` over pass-through wrappers. Visual inspiration is [spiritov/ds.css](https://github.com/spiritov/ds.css) and Nintendo DS PictoChat (inspiration only, not a dependency).

## State, Auth, and Deployment Boundaries

- `.celld/dev/` and `dist/client/` are ignored generated/local state. Audio lives in the `TRACKS` R2-compatible binding (1 GiB/track limit), not a local filesystem.
- The lobby is public; room pages, WebSockets, uploads, and mutations require a signed ≤1h Jack Auth session (explicit Join, no room-level permissions). Listener names come from the trusted session.
- Production runs one single-node Celld runtime behind Traefik TLS (rate-limit `/join`; keep internal listener private) using `sqlite:///app/.celld/object-store/objects.sqlite3` as the authoritative store and `/app/.celld/state` as rebuildable replicas. Never delete `object-store/` during cache cleanup; back up the SQLite DB with its WAL.
- `Dockerfile` pins `/usr/local/bin/celld` by digest from `jackharrhy/celld`. Keep `wrangler.jsonc` on isolated logical names (`tea-radio` / `tea-radio-tracks`); Mug uses `wrangler.celld-cutover.jsonc` via `RADIO_CELLD_DEPLOY_CONFIG` for its copied production store.
- Synchronization is derived from MIT-licensed [freeman-jiang/beatsync](https://github.com/freeman-jiang/beatsync). Keep any inspection clone at ignored `./.upstream/beatsync` and preserve upstream attribution.

## Verification

- Run `npm run radio:check` from the repo root.
- Use Remix route/server tests for rendering, real Worker tests for HTTP/coordination, and component tests only for DOM-specific behavior.
- `npm run test:celld` must verify acknowledged queue changes and audio survive `SIGKILL` with an empty replica directory.
