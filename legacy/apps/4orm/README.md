# @harrhy/4orm

Celld-native community app on Remix 3: SQLite Durable Objects own members, content, invitations, and sessions; the `MEDIA` R2 binding owns uploads.

## Run and check

Requires Node 26 and the pinned Celld binary from [celld.json](../../celld.json) (see [docs/celld-runtime.md](../../docs/celld-runtime.md)).

```sh
pnpm --filter @harrhy/4orm check
pnpm --filter @harrhy/4orm test:history
```

For a disposable local Celld review instance (`http://127.0.0.1:18944` with isolated fixture issuer):

```sh
CELLD_BIN=/absolute/path/to/celld node apps/4orm/scripts/review.mjs
```

Compatibility `FOURM_*` env keys and `fourm` worker/bucket/DO names are preserved for existing stores. Ignored `.review/` holds local review state.
