---
type: C4 Component
title: Auth
status: stable
groma:
  id: routers-auth
  parent: harrhy
  code:
    - scanner: typescript
      file: apps/hub/src/routers/auth.ts
---

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/routers/auth.ts](../../../../apps/hub/src/routers/auth.ts) | [apps/hub/src/worker.ts](../../../../apps/hub/src/worker.ts) | Invokes supplied callbacks: checkManagedSpaceAccess, createDevSession, createOAuthClient, getAuthKv, getCookieDomain, getDefaultAfterLoginUrl, getLocalDomain, getManagingAppDid, getPdsUrl, getSession, getSessionSecret, getSpaceHostDid, isAllowedBounceOrigin, isDevLocalPds, renderClaimHtml, renderLoginHtml | typescript |
