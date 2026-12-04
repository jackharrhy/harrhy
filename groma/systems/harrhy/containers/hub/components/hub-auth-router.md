---
type: C4 Component
title: Hub Auth & Spaces XRPC
status: stable
groma:
  id: hub-auth-router
  parent: hub
  code:
    - scanner: typescript
      file: apps/hub/src/routers/auth.ts
    - scanner: typescript
      file: apps/hub/src/views/auth.tsx
    - scanner: typescript
      file: apps/hub/src/orbs/auth-store-orb.ts
      symbol: AuthStoreOrbObject
  technology: Remix 3, ATProto OAuth, AuthStoreOrbObject
description: ATProto OAuth login, /bounce handoff, dev PDS, and managedspace XRPC oracle.
---

Serves auth.harrhy.xyz login/claim/OAuth flows and handles /xrpc/com.atproto.managedspace.checkAccess and Space update webhooks.

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/routers/auth.ts](../../../../../../apps/hub/src/routers/auth.ts) | [apps/hub/src/worker.ts](../../../../../../apps/hub/src/worker.ts) | Invokes supplied callbacks: checkManagedSpaceAccess, createDevSession, createOAuthClient, getAuthKv, getCookieDomain, getDefaultAfterLoginUrl, getLocalDomain, getManagingAppDid, getPdsUrl, getSession, getSessionSecret, getSpaceHostDid, isAllowedBounceOrigin, isDevLocalPds, renderClaimHtml, renderLoginHtml | typescript |

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/routers/auth.ts](../../../../../../apps/hub/src/routers/auth.ts) | [ATProto PDS & Spaces](../../../../../externals/atproto-pds-spaces.md "atproto-pds-spaces") | Authenticates OAuth and handles Spaces XRPC | ATProto OAuth / XRPC |
