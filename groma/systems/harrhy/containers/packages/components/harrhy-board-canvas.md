---
type: C4 Component
title: '@harrhy/board'
status: stable
groma:
  id: harrhy-board-canvas
  parent: packages
  code:
    - scanner: typescript
      file: packages/board/viewport.ts
      symbol: attachViewport
    - scanner: typescript
      file: packages/board/geometry.ts
    - scanner: typescript
      file: packages/board/wheel.ts
      symbol: wheelNavigation
  technology: TypeScript Canvas Geometry
description: Pan/zoom viewport and topology canvas math.
---

Shared infinite-canvas geometry and wheel/zoom helpers.

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [packages/board/viewport.ts](../../../../../../packages/board/viewport.ts) | [apps/telemetry/src/client/telemetry-client.ts](../../../../../../apps/telemetry/src/client/telemetry-client.ts) | Invokes supplied callback: onView | typescript |
