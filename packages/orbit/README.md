# `@harrhy/orbit`

Unified schema-first stateful realtime primitive built on `remix/data-table`, `remix/data-schema`, and Cap’n Web.

## What it provides

- `defineOrb` and `orbMethod` — typed Orb definitions with SQLite tables, versioned migrations, read views, and validated RPC methods.
- `OrbRuntime` — runs an Orb inside a Durable Object (`workerd` / Cloudflare Workers / Celld) or Node SQLite with pluggable `authorize`, Cap’n Web RPC, acknowledged view & ephemeral subscriptions, and native `Uint8Array` binary channels.
- `@harrhy/orbit/client` — `connectOrb` and `connectOrbSignals` browser clients over Cap’n Web with auto-reconnect and reactive signals.
- `@harrhy/orbit/signal` — zero-dependency reactive primitives (`signal`, `computed`, `effect`, `batch`).
- `@harrhy/orbit/watch` and `@harrhy/orbit/channel` — low-level scoped watches and acknowledged latest-state Cap’n Web channels.

## Checks

```sh
pnpm --filter @harrhy/orbit run check
```
