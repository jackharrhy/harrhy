# `@harrhy/orbit`

Unified schema-first stateful realtime primitive built on `drizzle-orm/durable-sqlite`, `remix/data-schema`, and Cap’n Web.

## Entry points

- `defineOrb` and `orbMethod` — typed Orb definitions with Drizzle `sqliteTable` schemas, automatic schema sync, optional data migrations, read views, and validated RPC methods.
- `OrbRuntime` — runs an Orb inside a Durable Object (`workerd` / Cloudflare Workers) or Node `node:sqlite` (`DatabaseSync`) with pluggable `authorize`, Cap’n Web RPC, acknowledged view & ephemeral subscriptions, and native `Uint8Array` binary channels.
- `@harrhy/orbit/client` (`connectOrb`) — typed browser client with automatic reconnect, exponential backoff, view snapshots, presence, and binary channel listeners.
- `@harrhy/orbit/watch` & `@harrhy/orbit/channel` — low-level Cap’n Web acknowledged subscription primitives.

## Check

```sh
pnpm run orbit:check
```
