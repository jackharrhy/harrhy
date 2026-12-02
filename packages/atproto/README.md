# `@harrhy/atproto`

Standalone ATProto adapter for OAuth 2.1, public PDS records, and ATProto Spaces (`@atproto/lex-space`, `@atproto/lex-client`, `@atproto/lex-schema`, `@atproto/oauth-client`, `@atproto/jwk-webcrypto`, `@atproto/crypto`).

## What it provides

- **OAuth 2.1 (`oauth.ts`)** — `createAtprotoOAuthClient`, `buildOAuthClientMetadata` (with `space:` scopes), pure WebCrypto ES256 runtime, and JSON KV `StateStore` / `SessionStore` adapters for Workers and Node.
- **ATProto Spaces (`spaces.ts`)** — `ensureSiteAtprotoSpace`, `putSitePageInSpace`, `createOAuthSiteAtprotoSync`, `handleManagedSpaceCheckAccess` (with `verifyAtprotoServiceAuthJwt`), `handleSpaceConfirmRegistration`, and `handleSpaceUpdateNotification`.
- **Lexicons (`lexicons.ts`)** — `com.whtwnd.blog.entry` and the `xyz.harrhy.teacms.site` Space Lexicon (`xyz.harrhy.teacms.page`, `xyz.harrhy.teacms.setting`).
- **PDS & Sessions (`pds.ts`, `session.ts`)** — `AtprotoPdsClient`, DID document resolution (`resolvePdsEndpoint`), HMAC-signed session cookies, and cross-domain auth bounce tokens.

## Checks

```sh
pnpm --filter @harrhy/atproto run check
```
