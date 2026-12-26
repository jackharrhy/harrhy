# `@harrhy/orbit`

Generic, zero-app-coupled schema-first stateful realtime primitive built on `drizzle-orm/durable-sqlite`, Cap’n Web, mini-Zanzibar ReBAC, and the `OrbitFormal` Lean 4 kernel (`packages/orbit/formal/`).

## Entry points

- `defineOrb` and `orbMethod` — typed Orb definitions with Drizzle `sqliteTable` schemas, automatic schema sync, optional data migrations, read/query policies, and validated RPC methods.
- `OrbRuntime` — runs an Orb inside a Durable Object (`workerd` / Cloudflare Workers) or Node `node:sqlite` (`DatabaseSync`) with Cap’n Web RPC, acknowledged view & ephemeral subscriptions, and native `Uint8Array` binary channels.
- `@harrhy/orbit/rebac` — embedded mini-Zanzibar evaluator, Drizzle `orbit_tuples` + append-only `orbit_audit_log` store, and DRT vector interfaces.
- `@harrhy/orbit/codegen` — generic AOT TypeScript & Markdown emitters consuming `OrbitFormal` IR JSON.
- `@harrhy/orbit/client` (`connectOrb`), `@harrhy/orbit/watch`, `@harrhy/orbit/channel`, `@harrhy/orbit/mcp`, `@harrhy/orbit/eval`.

## Check

```sh
lake -d packages/orbit/formal build
pnpm run orbit:check
```
