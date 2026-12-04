---
type: C4 Component
title: '@harrhy/logger'
status: stable
groma:
  id: harrhy-logger
  parent: packages
  code:
    - scanner: typescript
      file: packages/logger/src/index.ts
    - scanner: typescript
      file: packages/logger/src/otlp.ts
    - scanner: typescript
      file: packages/logger/src/middleware.ts
  technology: OTLP/JSON Wide Events
description: Request/job wide-event accumulator and OTLP exporter.
---

Collects structured per-request attributes and child spans, shipping OTLP/JSON to Telemetry.
