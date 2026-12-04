---
type: C4 Component
title: Hub Worker Entry
status: stable
groma:
  id: hub-worker
  parent: hub
  code:
    - scanner: typescript
      file: apps/hub/src/worker.ts
    - scanner: typescript
      file: apps/hub/src/env.ts
    - scanner: typescript
      file: apps/hub/src/logging.ts
    - scanner: typescript
      file: apps/hub/src/telemetry-enrichment.ts
    - scanner: typescript
      file: apps/hub/src/site-adapter.ts
  technology: Cloudflare Workers / workerd, Remix 3
description: Host-dispatching fetch entry, env bindings, OTLP logging, and DO adapters.
---

Dispatches requests through hub-edge-router first, then routes by Host to Auth, TeaCMS, Silicon Harbour, standalone client sites, or Jack's Garden.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/worker.ts](../../../../../../apps/hub/src/worker.ts) | [apps/telemetry/src/worker.ts](../../../../../../apps/telemetry/src/worker.ts) | Ships OTLP wide events | OTLP/JSON HTTP |
| [apps/hub/src/worker.ts](../../../../../../apps/hub/src/worker.ts) | [Cloudflare R2](../../../../../externals/cloudflare-r2.md "cloudflare-r2") | Stores and serves per-site media and WASM | Cloudflare R2 API |
