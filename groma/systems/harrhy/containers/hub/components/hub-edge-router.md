---
type: C4 Component
title: Hub Edge Router
status: stable
groma:
  id: hub-edge-router
  parent: hub
  code:
    - scanner: typescript
      file: apps/hub/src/routers/edge.ts
  technology: Remix 3 (remix/router)
description: Host-agnostic /healthz, telemetry beacon/vitals, static /assets/*, and /asset/site/:siteId/*.
---

Handles shared cross-host edge routes before delegating to per-host sub-routers.

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/routers/edge.ts](../../../../../../apps/hub/src/routers/edge.ts) | [apps/hub/src/worker.ts](../../../../../../apps/hub/src/worker.ts) | Invokes supplied callback: onFallback | typescript |
