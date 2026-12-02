# `@harrhy/telemetry`

Standalone meta OTLP wide-event collector running on a Cloudflare Worker with Durable Object SQLite buffering (`TelemetryOrbObject` via `@harrhy/orbit`) and R2 NDJSON archival (`TELEMETRY_BUCKET`).

## Endpoints

- `POST /v1/logs` — OTLP/JSON (`ExportLogsServiceRequest`) or raw wide-event JSON ingest (bearer-authenticated via `TELEMETRY_TOKEN`)
- `GET /` & `GET /traces/:traceId` — Remix 3 wide-event explorer and trace timeline
- `GET /api/events`, `GET /api/traces/:traceId`, `GET /api/archives`, `GET /api/archives/object`, `POST /api/flush` — query & R2 archive flush API
- `GET /ws` — Cap'n Web live view subscription (`recent`, `archives`)
- `GET /healthz` — unauthenticated health probe

## Development & checks

```sh
pnpm run telemetry:check
pnpm --filter @harrhy/telemetry run dev
```
