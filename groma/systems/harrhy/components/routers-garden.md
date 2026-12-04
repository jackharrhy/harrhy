---
type: C4 Component
title: Garden
status: stable
groma:
  id: routers-garden
  parent: harrhy
  code:
    - scanner: typescript
      file: apps/hub/src/routers/garden.ts
---

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/routers/garden.ts](../../../../apps/hub/src/routers/garden.ts) | [apps/hub/src/worker.ts](../../../../apps/hub/src/worker.ts) | Invokes supplied callbacks: canViewPrivate, getAuthOrigin, getLastFmApiKey, getSession, getSessionSecret, handlePublicPluginRequest, listGardenNotes, renderGardenNotFoundHtml, renderGardenPageHtml, renderRssXml, resolveNote, serveGardenAsset | typescript |
