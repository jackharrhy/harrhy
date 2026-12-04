---
type: C4 Component
title: SiteOrb Schema & Contract
status: stable
groma:
  id: teacms-site-orb
  parent: teacms
  code:
    - scanner: typescript
      file: apps/teacms/src/site-orb.ts
    - scanner: typescript
      file: apps/teacms/src/site-schema.gen.ts
    - scanner: typescript
      file: apps/teacms/src/page-visibility.machine.gen.ts
  technology: Drizzle DO SQLite, Lean 4, @harrhy/orbit
description: Lean-generated SiteOrb schema, TeaCMSPage state machine, and typed RPC methods.
---

Defines site_pages, site_assets, site_settings, and site_members plus page/asset/member mutations.
