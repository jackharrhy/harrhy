---
type: C4 Component
title: Edge
status: stable
groma:
  id: edge
  parent: harrhy
  code:
    - scanner: typescript
      file: apps/hub/src/routers/edge.ts
---

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/routers/edge.ts](../../../../apps/hub/src/routers/edge.ts) | [apps/hub/src/worker.ts](../../../../apps/hub/src/worker.ts) | Invokes supplied callback: onFallback | typescript |
