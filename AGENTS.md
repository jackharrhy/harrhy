# Harrhy contributor guidance

Read the [Harrhy vision and pruning guide](.agents/skills/harrhy-vision/SKILL.md) before adding features, refactoring apps, pruning code or docs, or proposing new workspaces. Before editing a workspace, read its README and any local `AGENTS.md`. See the [workspace index](README.md) and the Lean-generated [system topology](formal/TOPOLOGY.md). Live Orb schemas, schedules, and RPC/CLI operation docs are rendered directly in `infra.harrhy.xyz`.

## One way or the highway

There should be one obvious, canonical way to do every job in this repo. **Reach for proven architecture and standards from the world — do not invent bespoke frameworks, routers, auth schemes, or query engines.**

- **HTTP routing & UI (Remix 3):** Always use `createRouter` (`remix/router`), `route`/`get`/`post`/`del` (`remix/routes`), `router.map(routes, { actions })`, and `remix/component` with `@harrhy/ui`. **Never hand-roll `if (url.pathname === ...)` HTTP routers.** For interactive browser UI (toolbars, sidebars, drawers, forms, modals, inspectors, toasts, inline editing), **always write small, focused, composable Remix 3 components** (`remix/component` `Handle`, `on(...)`, `handle.update()`, `createRoot` / hydrated browser entry) split cleanly across modules — **never raw-dog `document.querySelector("[data-...]")` / `document.createElement` / manual DOM-syncing soup**, and **never dump an entire app into one 1,000+ line monolith component**. Reserve imperative DOM strictly for low-level surfaces (canvas/WebGL/MapLibre/pointer-drag engines) mounted inside a Remix component's container element. Read the [Remix skill](.agents/skills/remix/SKILL.md) and installed Remix guides before changing framework behavior.
- **Formal source of truth (`formal/`, Lean 4):** Pure Lean 4 Core (zero Mathlib, `mise run formal`) is the single canonical source of truth for **all** SQLite table schemas, Zanzibar ReBAC models, domain state machines, distributed topology (`formal/TOPOLOGY.md` + `topology-spec.gen.ts`), and Orb mutation catalogs (`*-ops.gen.ts`). Lean emits a single `Lean.ToJson` IR (`formal/ir.gen.json`) consumed by `scripts/emit-formal.ts` (generating `@harrhy/orbit/catalog`, Drizzle schemas, state machines, ReBAC models, DRT vectors, and `formal/TOPOLOGY.md`); brand metadata lives natively in `@harrhy/orbit/brand` and host specs live in `@harrhy/host` (`mise run hosts`). Edit the Lean definitions (`formal/HarrhyFormal/Data/`) and run `mise run formal`; never hand-edit `*.gen.ts` or write parallel hand-rolled DDL, role checks, or state-machine switches.
- **Persistence & Orbs (`@harrhy/orbit` + Drizzle):** Store durable state in Cloudflare SQLite Durable Objects (`workerd`) using `drizzle-orm/durable-sqlite` (`syncDrizzleSchema` + `createOrbDrizzle` against Lean-generated schemas). Zero raw SQL, zero `remix/data-table`, zero D1/Postgres/Celld. Use authenticated, resource-scoped Cap’n Web (`defineOrb`, `OrbRuntime`, `connectOrb`, `watch`/`channel`) for first-party browser reads, mutations, and realtime subscriptions after the Remix document load; keep native HTTP for documents, auth redirects, public feeds/APIs, and file transfers.
- **Authorization (mini-Zanzibar ReBAC):** Model and prove permissions in Lean (`formal/HarrhyFormal/Data/Rebac.lean`) and enforce them via `@harrhy/orbit/rebac` (`createRebacStore`) with append-only `audit_log` rows. Model multi-org relationships uniformly with tables/affiliations — never special-case a single partner with boolean flags.
- **TeaCMS & Hub (`apps/hub` + `packages/teacms`):** `apps/hub` is the unified `workerd` front door (`jackharrhy.com`, client sites, TeaCMS, Mailing Lists, 4orm, Where the Plow, and Silicon Harbour) composing Remix 3 sub-routers over Orbs and per-site R2 buckets.
- **MCP & CLI (`@harrhy/orbit`):** Define queries, methods, and Lean operations once on each Orb; `describe()` / `invoke()` project them across UI, MCP (`createOrbMcpHandler`), and `apps/cli`. Never hand-roll JSON-RPC servers or duplicate CLI commands. For multi-step or cross-Orb queries in a single round-trip, use Code Mode: `harrhy eval --types [orb ...]` to inspect generated TypeScript declarations, then `harrhy eval '<code>'` (sandboxed Psychoscript over Cap’n Web, read-only by default; pass `--write` to mutate) or the operator MCP endpoint at `auth.harrhy.xyz/mcp` (`orb_types` + `orb_eval`).
- **Logging (`@harrhy/logger`):** Emit context-rich OTLP wide events per request/job; read the [logging skill](.agents/skills/logging/SKILL.md).
- **TypeScript first & scarce browser tests:** Use TypeScript for first-party source and tests (never JS with JSDoc). Reserve browser tests for behavior that genuinely requires a real browser.

## Worktrees and pull requests

Use the primary checkout for uncontended work; isolate concurrent writers or tasks with concrete isolation needs. Start new task branches from freshly fetched `origin/main`. Never edit another task’s checkout, and isolate runtime state and ports per worktree.

Use the [PR description skill](.agents/skills/pr-description/SKILL.md) for PR titles and bodies. Before merging, review the diff, run `mise run formal` (when `formal/` changed), `pnpm run ci:preflight`, `pnpm run typecheck:tsrs`, and affected workspace `check` scripts. Never bypass failures or safeguards.

Run `mise run skills` to restore locked guidance from `skills-lock.json`.

<!-- groma:start -->

## Groma

This project uses Groma. Before you scan, inspect, or curate architecture, or change files for a Backlog task, run `groma agent-instructions` and read the guide it names for that job. When it reports a first scan, ask the user whether they want you to curate the architecture. Do not edit Groma-owned architecture files directly.
<!-- groma:end -->
