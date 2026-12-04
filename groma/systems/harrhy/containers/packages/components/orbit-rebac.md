---
type: C4 Component
title: '@harrhy/orbit/rebac'
status: stable
groma:
  id: orbit-rebac
  parent: packages
  code:
    - scanner: typescript
      file: packages/orbit/src/rebac.ts
    - scanner: typescript
      file: packages/orbit/src/rebac-models.gen.ts
    - scanner: typescript
      file: packages/orbit/src/rebac-schema.gen.ts
  technology: Mini-Zanzibar ReBAC, Lean 4
description: Embedded mini-Zanzibar ReBAC store and Lean-generated Harbour/TeaCMS models.
---

Enforces graph-derived permissions (superadmin -> org#admin -> org#moderator) with append-only audit logs.
