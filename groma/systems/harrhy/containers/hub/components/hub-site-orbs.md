---
type: C4 Component
title: SiteOrb & PluginOrb Host
status: stable
groma:
  id: hub-site-orbs
  parent: hub
  code:
    - scanner: typescript
      file: apps/hub/src/orbs/site-orb.ts
      symbol: SiteOrbObject
    - scanner: typescript
      file: apps/hub/src/orbs/plugin-orb.ts
  technology: Cloudflare SQLite DO, @harrhy/orbit
description: Durable Object hosts for per-site TeaCMS pages/assets/members and child plugins.
---

Hosts SiteOrbObject (per site) and PluginOrbObject (per site + plugin) with Cap'n Web WebSockets and Drizzle DO SQLite.
