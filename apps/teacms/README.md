# `@harrhy/teacms`

Composable Remix 3 (`remix/router` + `remix/routes`) multi-site CMS backed by an `@harrhy/orbit` `SiteSpace`.

## Exports

- `@harrhy/teacms` — `createTeaCmsRouter` (editor, page CRUD, assets, live preview) and `createPublicSiteRouter` (standalone site delivery).
- `@harrhy/teacms/site-space` — `SiteSpace` schema (`site_pages`, `site_assets`, `site_settings`) with public/private page visibility and typed RPC methods.

## Checks

```sh
pnpm --filter @harrhy/teacms run check
```
