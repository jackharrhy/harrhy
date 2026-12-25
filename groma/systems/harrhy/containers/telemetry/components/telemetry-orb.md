---
type: C4 Component
title: TelemetryOrb Durable Object
status: stable
groma:
  id: telemetry-orb
  parent: telemetry
  code:
    - scanner: typescript
      file: apps/infra/src/orb.ts
      symbol: InfraOrbObject
    - scanner: typescript
      file: apps/infra/src/store.ts
    - scanner: typescript
      file: apps/infra/src/schema.gen.ts
    - scanner: typescript
      file: apps/infra/src/gear.machine.gen.ts
  technology: Cloudflare SQLite DO, Drizzle, Lean 4
description: 7 BCNF tables, TelemetryGear state machine, analytics rollups, and R2 archival.
---

Persists OTLP events, traces, GoatCounter-style site analytics, and per-service ingestion gears; archives old events to R2.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/infra/src/orb.ts](../../../../../../apps/infra/src/orb.ts) | [Cloudflare R2](../../../../../externals/cloudflare-r2.md "cloudflare-r2") | Archives aged OTLP NDJSON.gz batches | Cloudflare R2 API |
