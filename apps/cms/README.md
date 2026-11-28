# @harrhy/cms (TeaCMS)

Multi-site Remix 3 Node CMS selecting sites by hostname, with block and visual editors, operator dashboard, `@harrhy/rich-text`, and `@harrhy/mcp`.

## Entry points

- `server.ts`, `config.ts`, `app.ts` — Node host, site registry, and router wiring.
- `app/` — routes, controllers, block/visual editors (`@harrhy/ui` Clean theme), and SQLite stores.
- `operator/` — operator dashboard and store.
- `sites/<id>/` — site-specific presentations and assets (`@harrhy/cms/sites/andrew`, `@harrhy/cms/sites/luke`).
- `db/` — SQLite migrations.
- `backup/` — optional daily SQLite/media snapshots (`HARRHY_CMS_BACKUP_DIR`).

## Run and check

```sh
pnpm run cms:dev
pnpm run cms:check
pnpm --filter @harrhy/cms run test:browser
```

Auth uses Jack Auth (`HARRHY_AUTH_*` + `HARRHY_CMS_OPERATOR_ORIGIN`) in production and local password mode when Auth is unconfigured. See [operations](../../docs/cms/operations.md), [backups](../../docs/cms/backups.md), [MCP](../../docs/cms/mcp.md), and [AGENTS.md](AGENTS.md).
