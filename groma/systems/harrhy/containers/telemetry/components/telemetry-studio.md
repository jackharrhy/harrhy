---
type: C4 Component
title: Telemetry Studio Views
status: stable
groma:
  id: telemetry-studio
  parent: telemetry
  code:
    - scanner: typescript
      file: apps/telemetry/src/views/shell.tsx
    - scanner: typescript
      file: apps/telemetry/src/client/telemetry-client.ts
    - scanner: typescript
      file: apps/telemetry/src/views/analytics.tsx
      symbol: renderTelemetryAnalyticsView
    - scanner: typescript
      file: apps/telemetry/src/views/archives.tsx
      symbol: renderTelemetryArchivesView
    - scanner: typescript
      file: apps/telemetry/src/views/budget.tsx
      symbol: renderTelemetryBudgetView
    - scanner: typescript
      file: apps/telemetry/src/views/map-globe.tsx
      symbol: renderTelemetryMapGlobeView
    - scanner: typescript
      file: apps/telemetry/src/views/stream.tsx
      symbol: renderTelemetryStreamView
    - scanner: typescript
      file: apps/telemetry/src/views/traces.tsx
  technology: Remix 3, @harrhy/ui, Canvas/Globe
description: Trace waterfall, live stream, edge globe, analytics, budget gears, and archives UI.
---

Server-rendered Studio views hydrated with Cap'n Web updates.
