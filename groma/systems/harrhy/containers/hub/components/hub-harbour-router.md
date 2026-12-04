---
type: C4 Component
title: Silicon Harbour API, RSS & MCP
status: stable
groma:
  id: hub-harbour-router
  parent: hub
  code:
    - scanner: typescript
      file: apps/hub/src/routers/harbour.ts
  technology: Remix 3, @harrhy/mcp, RSS 2.0
description: Uniform JSON API (/api/*), RSS 2.0 feeds (/rss/*.xml), and /mcp endpoint.
---

Serves siliconharbour.dev queries uniformly by ?affiliation=<slug> (with ?technl=true edge alias) across JSON, RSS 2.0, and Streamable HTTP MCP.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/routers/harbour.ts](../../../../../../apps/hub/src/routers/harbour.ts) | [apps/hub/src/orbs/harbour-orb.ts](../../../../../../apps/hub/src/orbs/harbour-orb.ts) | Queries jobs, orgs, events, and news | DO RPC |
