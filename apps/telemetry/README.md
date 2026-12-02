# `@harrhy/telemetry`

Standalone **Telemetry** (`telemetry.harrhy.xyz`) — Harrhy's meta observability, distributed tracing, and privacy-first web analytics studio running on a Cloudflare Worker with Durable Object SQLite (`TelemetryOrbObject` via `@harrhy/orbit`) and hourly gzipped R2 NDJSON archival (`TELEMETRY_BUCKET`).

## Views & Features

- **Stream (`/`)** — Live Cap'n Web wide-event explorer with Datadog-style clickable volume histogram, Mini-BubbleUp outlier breakdown, and slide-over raw JSON inspector
- **Traces (`/traces` & `/traces/:traceId`)** — Multi-span trace list and bespoke SVG/CSS Grid trace waterfall with nested parent→child span hierarchy and execution breakdown bar
- **Analytics (`/analytics`)** — Privacy-first GoatCounter replacement (`All Sites` or per-site `jack` / `andrew` / `luke`) backed by forever hourly/daily rollups, zero cookies, daily-salted visitor hashes, and Core Web Vitals (`LCP`, `INP`, `CLS`)
- **Map & Globe (`/map`)** — Interactive `cobe` v2 WebGL 3D globe with visitor city → Cloudflare edge colo arcs + live Infrastructure Topology Map on `@harrhy/board` (pan, zoom, fit, draggable HTML node cards, and full-view expand on every pane)
- **Budget & Gears (`/budget`)** — Live DO SQLite storage & write budget meters with per-source 4-gear policy controls (`sneeze` / `cruise` / `eco` / `shed` + Auto-Brake) synced back to emitters via `POST /v1/logs` responses
- **Archives (`/archives`)** — 14-day hot DO SQLite retention with hourly gzipped R2 archive batches (`logs/YYYY/MM/DD/HH/...ndjson.gz`) and manual flush control

## Endpoints

- `POST /v1/logs` — OTLP/JSON (`ExportLogsServiceRequest`) or raw wide-event JSON ingest (bearer-authenticated via `TELEMETRY_TOKEN`), returning `{ ok, accepted, policies }`
- `GET /v1/policy` & `POST /api/policy` — Read and update per-source Gear Shift policies
- `GET /api/events`, `GET /api/traces/:traceId`, `GET /api/analytics`, `GET /api/topology`, `GET /api/budget`, `GET /api/archives`, `GET /api/archives/object`, `POST /api/flush`, `POST /api/simulate` (dev mode)
- `GET /ws` — Cap'n Web live view subscription (`recent`, `archives`, `policies`) + live `telemetry:pulses` stream + `setSourcePolicy` RPC
- `GET /healthz` — Unauthenticated health probe

## Development & checks

```sh
pnpm run telemetry:check
pnpm --filter @harrhy/telemetry run dev
```
