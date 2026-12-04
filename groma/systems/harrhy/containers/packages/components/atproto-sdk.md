---
type: C4 Component
title: '@harrhy/atproto'
status: stable
groma:
  id: atproto-sdk
  parent: packages
  code:
    - scanner: typescript
      file: packages/atproto/src/index.ts
    - scanner: typescript
      file: packages/atproto/src/lexicons.ts
    - scanner: typescript
      file: packages/atproto/src/oauth.ts
    - scanner: typescript
      file: packages/atproto/src/pds.ts
    - scanner: typescript
      file: packages/atproto/src/session.ts
    - scanner: typescript
      file: packages/atproto/src/spaces.ts
  technology: ATProto OAuth, XRPC, Spaces
description: ATProto OAuth client, PDS sync, session cookies, and Spaces access/webhook handlers.
---

Shared ATProto identity, OAuth, and Spaces primitives used by Hub and TeaCMS.

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [packages/atproto/src/spaces.ts](../../../../../../packages/atproto/src/spaces.ts) | [apps/hub/src/routers/auth.ts](../../../../../../apps/hub/src/routers/auth.ts) | Invokes supplied callbacks: checkAccess, getExpectedToken, onUpdate | typescript |
