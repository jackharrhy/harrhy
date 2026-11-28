# @harrhy/ui-app

Explorer and composition workbench for [`@harrhy/ui`](../../packages/ui/README.md) (`ui.harrhy.xyz`).

## Entry points

- `server.ts`, `dev.mjs` — Node Fetch server and watched dev supervisor (default `127.0.0.1:18943`, host allowlist via `UI_HOSTS`).
- `app/routes.ts`, `app/router.tsx`, `app/hosts.ts`, `app/assets.ts` — routes, host policy, and browser source mounts.
- `app/public/explorer.tsx`, `app/public/expanded-stories.tsx` — component specimens with live controls and matching source.
- `app/public/scenes.tsx`, `app/public/workbench.tsx`, `app/public/themes.ts` — composed scenes (`/scenes`, `/scenes/themes`, `/scenes/radio`, `/scenes/sluggers`, `/scenes/clank`) and theme switcher (Basic, Dial, Newspaper, Scorebook, Graphite, Jello).

## Run and check

```sh
pnpm --filter @harrhy/ui-app dev
pnpm --filter @harrhy/ui-app check
pnpm --filter @harrhy/ui-app test:browser
```

See [docs/ui/product.md](../../docs/ui/product.md), [docs/ui/design.md](../../docs/ui/design.md), and [docs/ui/code.md](../../docs/ui/code.md). Private Sluggers fonts are opt-in via `HARRHY_UI_SLUGGERS_PRIVATE_FONTS=1` and never committed.
