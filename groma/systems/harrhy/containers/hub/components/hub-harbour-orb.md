---
type: C4 Component
title: HarbourOrb Durable Object
status: stable
groma:
  id: hub-harbour-orb
  parent: hub
  code:
    - scanner: typescript
      file: apps/hub/src/orbs/harbour-orb.ts
      symbol: HarbourOrbObject
    - scanner: typescript
      file: apps/hub/src/orbs/harbour-store.ts
    - scanner: typescript
      file: apps/hub/src/orbs/harbour-schema.gen.ts
      symbol: harbourSchema
    - scanner: typescript
      file: apps/hub/src/orbs/harbour-ops.gen.ts
    - scanner: typescript
      file: apps/hub/src/orbs/harbour-job.machine.gen.ts
  technology: Cloudflare SQLite DO, Drizzle, Lean 4
description: 16 BCNF tables, 22 Lean-proved mutations, Zanzibar ReBAC, and HarbourJob machine.
---

Canonical SQLite Durable Object for Silicon Harbour with terminal blocked-job protection, flood_mode containment, scoped audit logs, and uniform queries.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/orbs/harbour-orb.ts](../../../../../../apps/hub/src/orbs/harbour-orb.ts) | [packages/orbit/src/rebac.ts](../../../../../../packages/orbit/src/rebac.ts) | Enforces Zanzibar permissions | In-process ReBAC |
