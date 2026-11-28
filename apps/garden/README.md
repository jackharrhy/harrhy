# @harrhy/garden

Jack Harrhy’s Obsidian-backed personal site (`jackharrhy.com`) on Remix 3 Node SSR.

> Planned consolidation: migrate `jackharrhy.com` onto TeaCMS (dogfooding) and retire standalone `garden`. See [.agents/skills/harrhy-vision/SKILL.md](../../.agents/skills/harrhy-vision/SKILL.md).

## Entry points

- `server.ts` — Node host and dev vault watcher.
- `app/routes.ts`, `app/router.tsx`, `app/ui/` — routes, controllers, and presentation (including persistent `Mug` viewer and `NowPlaying`).
- `app/content/` — Obsidian Markdown indexing, `public: true` filtering, public asset selection, and snapshot export.
- `scripts/` — snapshot export, R2-to-local asset recovery, and Raindrop tools.

## Run and check

Copy `.env.example` to `.env` pointing at your external vault (`Garden` and `Assets`). Vault content never lives in Git.

```sh
pnpm run garden:dev
pnpm run garden:check
pnpm --filter @harrhy/garden run content:export
```

Production reads an exported public-only snapshot at `GARDEN_CONTENT_PATH` and prerenders all published notes on boot.
