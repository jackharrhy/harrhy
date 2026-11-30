# `@harrhy/atproto`

ATProto PDS client, sealed session cookies, signed cross-domain auth bounce tokens, and blog entry Lexicons.

## What it provides

- `createSession` / `listRecords` / `getRecord` / `putRecord` / `deleteRecord` / `uploadBlob` — lightweight PDS HTTP client.
- `sealSession` / `unsealSession` — HMAC-signed session cookies with optional shared `Domain`.
- `sealAuthBounce` / `unsealAuthBounce` — short-lived signed handoff tokens for custom-domain and `*.localhost` login.
- `BLOG_ENTRY_COLLECTION` (`com.whtwnd.blog.entry`) with `"public"` and `"private"` visibility.

## Checks

```sh
pnpm --filter @harrhy/atproto run check
```
