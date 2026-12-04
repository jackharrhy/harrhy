---
type: C4 Component
title: Viewport
status: stable
groma:
  id: viewport
  parent: harrhy
  code:
    - scanner: typescript
      file: packages/board/viewport.ts
      symbol: attachViewport
---

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [packages/board/viewport.ts](../../../../packages/board/viewport.ts) | [apps/telemetry/src/client/telemetry-client.ts](../../../../apps/telemetry/src/client/telemetry-client.ts) | Invokes supplied callback: onView | typescript |
