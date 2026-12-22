# Architecture

Harrhy is a Remix 3 + `workerd` monorepo of core apps and importable packages, listed in the [root README](../README.md) and mapped in the Lean-generated [system topology](../formal/TOPOLOGY.md). Apps own runtime configuration and deployment artifacts; packages use named workspace imports and never import apps.

## One way or the highway

Reach for proven standards and primitives from the world rather than inventing bespoke abstractions:

- **Routing & UI (Remix 3):** Use `remix/routes` (`route`, `get`, `post`, `del`) for typed URLs, `remix/router` (`createRouter`, `middleware`, `router.map(routes, { actions })`) for HTTP handlers, and `remix/component` + `@harrhy/ui` for UI. Never hand-roll `if (url.pathname === ...)` routers.
- **Formal specifications & codegen (`formal/`):** Pure Lean 4 Core (zero Mathlib, `mise run formal`) defines and proves all SQLite table schemas (BCNF), intra-Orb foreign keys, universal Zanzibar ReBAC properties, domain state machines, distributed topology, and Orb mutation catalogs. Lean emits `*.gen.ts` artifacts and `formal/TOPOLOGY.md`; never hand-edit generated files.
- **Durable Objects, Orbs & Drizzle (`@harrhy/orbit`):** Durable state lives in Cloudflare SQLite Durable Objects (`workerd`) accessed exclusively through `drizzle-orm/durable-sqlite` (`syncDrizzleSchema` + `createOrbDrizzle`). Zero raw SQL and zero `remix/data-table`. First-party browser reads, mutations, and realtime subscriptions use authenticated, resource-scoped Cap’n Web (`defineOrb`, `OrbRuntime`, `connectOrb`, `@harrhy/orbit/watch`, `@harrhy/orbit/channel`) after the Remix document load. Keep native HTTP for documents, auth redirects, public JSON/RSS feeds, and file transfers.
- **Authorization (`@harrhy/orbit/rebac`):** Embedded mini-Zanzibar ReBAC with Lean-proven models (`HARBOUR_REBAC_MODEL`, `TEACMS_REBAC_MODEL`) and append-only `audit_log` tables. Model partner/org hierarchies uniformly via relational affiliations rather than special-cased flags.
- **MCP (`@harrhy/mcp`):** Expose MCP tools over Streamable HTTP via `createNativeHandler` + `Server` (`@modelcontextprotocol/server`), backed by the same query layer that feeds JSON APIs and RSS feeds.
- **Observability (`@harrhy/logger` + `apps/telemetry`):** Emit structured OTLP wide events per request/job; `apps/telemetry` ingests spans/metrics and renders the Lean-generated topology map.

## Active apps today

- **`apps/hub` + `apps/teacms`:** Unified `workerd` front door dispatching by `Host` across Remix 3 sub-routers: Garden (`jackharrhy.com`), TeaCMS (`teacms.harrhy.xyz`, multiplayer editor + plugins + standalone client sites), Auth (`auth.harrhy.xyz`, ATProto OAuth & Spaces), Silicon Harbour (`siliconharbour.dev`, `HarbourOrbObject` + JSON API + RSS 2.0 + `@harrhy/mcp`), and Where the Plow (`plow.jackharrhy.dev`, per-feed `PlowSourceOrbObject` pollers + `PlowOrbObject` live board, subscribers, and Nightmail campaigns).
- **`apps/telemetry`:** Standalone `workerd` OTLP collector, trace waterfall explorer, privacy-first site analytics, and live topology dashboard backed by `TelemetryOrbObject`.
- **`apps/ui` + `packages/ui`:** Shared design system and component showcase.
- **`apps/board` + `packages/board`:** Local Rust CLI and macOS SwiftUI agent status HUD.

## Workspace conventions

- Keep Markdown tables unpadded with `<!-- prettier-ignore -->` immediately before each table so formatting stays clean.
- Prefer interfaces, plain objects, and functions that close over private state. Use classes only where an external API requires one (such as `DurableObject`).
- Put tests in `__tests__/` beside the code they cover; production code must not import tests.
- Give each app or checked package a `check` script (`typecheck` + `test` + `build` where applicable). Run `mise run formal`, `pnpm run ci:preflight`, `pnpm run typecheck:tsrs`, and affected workspace `check` scripts before merging.

References: [Remix guides](https://guides.remix.run/), [Drizzle Durable Objects](https://orm.drizzle.team/docs/connect-cloudflare-do), [Google Zanzibar](https://research.google/pubs/zanzibar-googles-consistent-global-authorization-system/), [Lean 4](https://lean-lang.org/).
