---
type: C4 Component
title: Telemetry Worker
status: stable
groma:
  id: telemetry-worker
  parent: telemetry
  code:
    - scanner: typescript
      file: apps/infra/src/worker.ts
    - scanner: typescript
      file: apps/infra/src/env.ts
    - scanner: typescript
      file: apps/infra/src/auth.ts
    - scanner: typescript
      file: apps/infra/src/otlp.ts
    - scanner: typescript
      file: apps/infra/src/geo.ts
    - scanner: typescript
      file: apps/infra/src/mmdb.ts
    - scanner: typescript
      file: apps/infra/src/topology-spec.gen.ts
  technology: Cloudflare Workers / workerd, Remix 3
description: OTLP HTTP ingest, auth verification, topology API, and Telemetry Studio router.
---

Ingests OTLP wide events from Hub, serves Studio views and policy endpoints, and never ships OTLP itself (zero-loop invariant).
