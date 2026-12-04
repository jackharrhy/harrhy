---
type: C4 Component
title: Telemetry Worker
status: stable
groma:
  id: telemetry-worker
  parent: telemetry
  code:
    - scanner: typescript
      file: apps/telemetry/src/worker.ts
    - scanner: typescript
      file: apps/telemetry/src/env.ts
    - scanner: typescript
      file: apps/telemetry/src/auth.ts
    - scanner: typescript
      file: apps/telemetry/src/otlp.ts
    - scanner: typescript
      file: apps/telemetry/src/colos.ts
      symbol: resolveColoCoords
    - scanner: typescript
      file: apps/telemetry/src/topology-spec.gen.ts
  technology: Cloudflare Workers / workerd, Remix 3
description: OTLP HTTP ingest, auth verification, topology API, and Telemetry Studio router.
---

Ingests OTLP wide events from Hub, serves Studio views and policy endpoints, and never ships OTLP itself (zero-loop invariant).
