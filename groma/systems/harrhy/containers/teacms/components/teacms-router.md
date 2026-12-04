---
type: C4 Component
title: TeaCMS & Public Site Routers
status: stable
groma:
  id: teacms-router
  parent: teacms
  code:
    - scanner: typescript
      file: apps/teacms/src/router.ts
  technology: Remix 3 (remix/router)
description: Composable Remix 3 routers for TeaCMS editing and standalone public sites.
---

Exports createTeaCmsRouter and createPublicSiteRouter composed by apps/hub.
