---
type: C4 Component
title: Garden Site (jackharrhy.com)
status: stable
groma:
  id: hub-garden
  parent: hub
  code:
    - scanner: typescript
      file: apps/hub/src/routers/garden.ts
    - scanner: typescript
      file: apps/hub/src/views/garden.tsx
    - scanner: typescript
      file: apps/hub/src/views/now-playing.tsx
    - scanner: typescript
      file: apps/hub/src/client/garden-client.ts
    - scanner: typescript
      file: apps/hub/src/shared/garden.ts
  technology: Remix 3, @harrhy/ui
description: Jack's personal digital garden, RSS feeds, /asset/*, and Last.fm now-playing.
---

Renders public and member-gated Garden notes backed by SiteOrbObject, serves Jack's /asset/* R2 media, and mounts public plugin routes.

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/routers/garden.ts](../../../../../../apps/hub/src/routers/garden.ts) | [apps/hub/src/worker.ts](../../../../../../apps/hub/src/worker.ts) | Invokes supplied callbacks: canViewPrivate, getAuthOrigin, getLastFmApiKey, getSession, getSessionSecret, handlePublicPluginRequest, listGardenNotes, renderGardenNotFoundHtml, renderGardenPageHtml, renderRssXml, resolveNote, serveGardenAsset | typescript |
