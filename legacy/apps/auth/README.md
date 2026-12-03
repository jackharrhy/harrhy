# @harrhy/auth

Jack Auth’s Remix 3 browser sign-in, consent, app directory, access management, enrollment, and support-login UI (`@harrhy/ui`). ZITADEL remains the separate OIDC issuer; this app stores its own access ledger, Radio enrollment history, appearance state, and short-lived sessions.

## Entry points

- `src/server.mjs`, `src/document.tsx` — Node 26 Remix entry and shared document shell.
- `src/access-routes.mjs`, `src/support-routes.mjs` — management and support-login routes.
- `src/connected-accounts.mjs`, `src/media-service-actions.mjs`, `src/media-provisioning.ts`, `src/identity-onboarding.mjs` — media account inventory, onboarding, and provisioning.
- `config/applications.json`, `config/services.json` — reviewed client and directory policy.
- `scripts/configure-dcr.mjs` — add-only DCR scope vocabulary sync (`--apply` to write).

## Run and check

```sh
pnpm --filter @harrhy/auth dev
pnpm --filter @harrhy/auth check
pnpm --filter @harrhy/auth test:browser:smoke
```

Opt-in real local ZITADEL + Artbin sign-in profile (`local-real/`):

```sh
pnpm run auth:real:init && pnpm run auth:real:up && pnpm run auth:real:seed
pnpm run auth:real:ui   # terminal 1 (http://localhost:18888)
pnpm run auth:real:artbin # terminal 2 (http://localhost:18892)
```

See [architecture](../../docs/auth/architecture.md), [product](../../docs/auth/product.md), [design](../../docs/auth/design.md), [support-login](../../docs/auth/support-login.md), and [media-identities](../../docs/auth/media-identities.md). App `LICENSE` is MIT; `integrations/` retains AGPL-3.0-only notices in `LICENSES/`.
