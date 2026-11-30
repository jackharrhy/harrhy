# `@harrhy/orbit`

Schema-first durable Spaces built on `remix/data-table`, `remix/data-table/sqlite`, `remix/data-table/migrations`, and `remix/data-schema`.

## What it provides

- `defineSpace` and `spaceMethod` — typed Space definitions with SQLite tables, versioned migrations, read views, and validated RPC methods.
- `SchemaSpaceRuntime` — runs a Space inside a Durable Object (or Node SQLite in tests) with role-based access (`owner` / `editor` / `viewer`) and `operatorDid` super-admin override.
- `createDurableObjectSqliteClient` — adapts Durable Object `SqlStorage` to `remix/data-table/sqlite`.
- `connectSchemaSpace` — browser WebSocket client for typed view subscriptions and method calls.

## Checks

```sh
pnpm --filter @harrhy/orbit run check
```
