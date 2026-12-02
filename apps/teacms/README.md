# `@harrhy/teacms`

Composable Remix 3 (`remix/router` + `remix/routes`) multi-site CMS backed by an `@harrhy/orbit` `SiteOrb`.

## Exports

- `@harrhy/teacms` — `createTeaCmsRouter` (editor, page CRUD, assets, live preview) and `createPublicSiteRouter` (standalone site delivery).
- `@harrhy/teacms/site-orb` — `SiteOrb` schema (`site_pages`, `site_assets`, `site_settings`, `site_members`) with public/private page visibility, ATProto URI tracking (`published_uri`, `space_uri`), and typed RPC methods.
- `@harrhy/teacms/plugins` — `defineSitePlugin`, plugin Orb client contracts, and public form guards.

## Checks

```sh
pnpm --filter @harrhy/teacms run check
```
