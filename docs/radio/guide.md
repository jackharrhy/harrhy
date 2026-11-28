# Radio guide

Radio is a multi-room synchronized audio player built as a Remix 3 Worker. Each room is a Celld/Cloudflare Durable Object with private SQLite state and hibernatable WebSockets; audio files live in the `TRACKS` R2-compatible object binding (1 GiB/track limit). Synchronization is derived from [freeman-jiang/beatsync](https://github.com/freeman-jiang/beatsync).

## Local development

```sh
pnpm install
cp apps/radio/.dev.vars.example apps/radio/.dev.vars
npm run radio:dev
```

Set the five `AUTH_*` fields and a ≥32-character `RADIO_SESSION_SECRET` in `.dev.vars` (the default Compose values only render the public lobby). Client assets are prebuilt into ignored `dist/client/`.

- `npm run dev:celld --workspace @harrhy/radio`: compatibility run on Celld at <http://127.0.0.1:9876> (`apps/radio/.celld/dev/`).
- `npm run radio:check`: builds assets once, typechecks, runs Remix/Worker/auth-navigation tests, and runs a deploy dry-run.
- `npm run test:auth-navigation --workspace @harrhy/radio`: standalone Playwright Chromium check for OAuth redirects and client-side room navigation (see [remix-navigation.md](../remix-navigation.md)).

## Auth and sessions

Production uses Jack Auth (`AUTH_ISSUER`, `AUTH_CLIENT_ID`, `AUTH_PROJECT_ID`, `AUTH_ORGANIZATION_ID`, `AUTH_PUBLIC_ORIGIN=https://radio.jackharrhy.dev`) with exact PKCE callback `/auth/callback` and per-tab signed state cookies. Eligible users explicitly Join Radio for a member grant.

Signed local cookies (`RADIO_SESSION_SECRET`) bind the immutable Jack Auth subject and expire within one hour; expired WebSockets reject commands with close code `4008`. There are no room-level permissions: every signed-in member can create and mutate rooms. Remix 3.2 supplies per-request CSP nonces on private `no-store` HTML.

## Deployment and storage

One container prepares the storage backend, runs `celld diagnose`, deploys the Worker and built assets, and execs the digest-pinned Celld binary from `apps/radio/Dockerfile` (see [celld-runtime.md](../celld-runtime.md)).

- **Network:** expose only the public listener (`0.0.0.0:44100`) behind Traefik TLS (rate-limit `/join`; set `CELLD_TRUST_FORWARDED_HEADERS=1` only when Traefik strips client headers). Keep the internal listener on loopback.
- **SQLite object store (default):** `CELLD_BUCKET=sqlite:///app/.celld/object-store/objects.sqlite3`, `CELLD_WATCH=/app/.celld/state`. Persist `/app/.celld` writable by `node`. Single-node only; never delete `object-store/` when clearing replicas, and back up SQLite consistently with its WAL.
- **Logical names:** default `wrangler.jsonc` uses `tea-radio` / `tea-radio-tracks` (also used by root `compose.yml` at `radio.localhost`). Set `RADIO_CELLD_DEPLOY_CONFIG=wrangler.celld-cutover.jsonc` for Mug's copied production store (`radio` / `radio-tracks`).
- **Azure/Azurite (optional):** set `CELLD_BUCKET=az://CONTAINER`, `AZURE_STORAGE_USE_EMULATOR`, and `AZURITE_BLOB_STORAGE_URL` (or Azure credentials). Changing `CELLD_BUCKET` does not auto-migrate data.
- **Upgrades:** stop Radio, back up `/app/.celld` (including SQLite + WAL), and record the image digest before upgrading. Do not point an older binary at upgraded state.
- Published as `ghcr.io/jackharrhy/radio:latest` (see [node-images.md](../node-images.md)).

## Real Celld verification

```sh
CELLD_BIN=/absolute/path/to/celld npm run test:celld --workspace @harrhy/radio
```

Supports `--upload-bytes 1073741824` (full 1 GiB limit; set `TMPDIR` to disk-backed storage in containers), `--upgrade-from-binary <old-celld>`, `--backend azurite --azurite-url http://127.0.0.1:10000 --allow-azure-suffix-limitation`, and `--image ghcr.io/jackharrhy/radio:latest`. The smoke verifies streaming upload, browser playback, SHA-256/HEAD/range responses, WebSocket mutations, and `SIGKILL` + empty-replica cold restore.

## Ownership and playback sync

- `worker.ts` (dispatch), `app/data/worker-radio-runtime.ts` (DO/R2 adapters, uploads, range responses), `room-directory-cell.ts` (public lobby), `radio-room-cell.ts` & `radio-room-store.ts` (per-room SQLite, WS, queue, playback), `app/routes.ts` & `app/actions/` (SSR), `app/assets/` (client sync/audio), `__tests__/worker/` (integration tests).
- Clients exchange four-timestamp probes to fit offset and clock skew, map server timestamps to Web Audio via `AudioContext.getOutputTimestamp()`, apply a ±800 ppm rate servo for small drift, re-anchor by seeking at ≥750 ms error, and persist ±10 ms per-browser output calibration.
