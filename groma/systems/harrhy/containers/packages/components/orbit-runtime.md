---
type: C4 Component
title: '@harrhy/orbit Runtime'
status: stable
groma:
  id: orbit-runtime
  parent: packages
  code:
    - scanner: typescript
      file: packages/orbit/src/orb.ts
    - scanner: typescript
      file: packages/orbit/src/index.ts
    - scanner: typescript
      file: packages/orbit/src/store.ts
    - scanner: typescript
      file: packages/orbit/src/types.ts
    - scanner: typescript
      file: packages/orbit/src/do-sqlite.ts
    - scanner: typescript
      file: packages/orbit/src/channel.ts
      symbol: channel
    - scanner: typescript
      file: packages/orbit/src/client.ts
    - scanner: typescript
      file: packages/orbit/src/signal.ts
    - scanner: typescript
      file: packages/orbit/src/watch.ts
  technology: Drizzle DO SQLite, Cap'n Web, remix/data-schema
description: Schema-first Durable Object Orb runtime, Drizzle schema sync, and Cap'n Web RPC.
---

Provides defineOrb, OrbRuntime, connectOrb, syncDrizzleSchema, and watch/channel realtime streams.
