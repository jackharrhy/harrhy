# @harrhy/atlas

Private agent-owned Markdown spaces on Remix 3 Node SSR with `@harrhy/ui`, server-rendered Mermaid diagrams (`@harrhy/diagrams`), optional trusted TSX page widgets, and optional sitewide quote comments.

> Planned consolidation: Atlas will be absorbed into `@harrhy/clank` as a pane with colocated data. See [.agents/skills/harrhy-vision/SKILL.md](../../.agents/skills/harrhy-vision/SKILL.md).

## Entry points

- `server.ts` — loopback Node host (`127.0.0.1`) and 5-second content/manifest watcher.
- `app/routes.ts`, `app/router.tsx`, `app/ui.tsx` — URL contract, Remix controllers, and document shell.
- `app/spaces.ts`, `app/content/catalog.ts` — external manifest validation and atomic generation swaps.
- `app/images.ts` — bounded same-origin raster image endpoint (`/_atlas/images/:space/:asset`).
- `app/widgets.ts` — optional trusted Remix 3 widget compiler (`HARRHY_ATLAS_WIDGETS`).
- `app/comments/` — optional SQLite quote comments and bridge delivery (`HARRHY_ATLAS_COMMENTS`).

## Run and check

```sh
HARRHY_ATLAS_CONTENT_ROOT=/absolute/content HARRHY_ATLAS_MANIFEST=/absolute/atlas.json PORT=4336 pnpm --filter @harrhy/atlas start
pnpm --filter @harrhy/atlas dev
pnpm --filter @harrhy/atlas check
```

Content, manifests, widgets, and comment state stay outside Git. See [product](../../docs/atlas/product.md) and [design](../../docs/atlas/design.md) for boundaries.
