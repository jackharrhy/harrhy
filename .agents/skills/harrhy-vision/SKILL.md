---
name: harrhy-vision
description: Canonical product vision, target topology, one-way stack rules, pruning rules, and anti-slop standards for the Harrhy monorepo. Read before adding features, refactoring apps, pruning code or docs, or proposing new workspaces.
---

# Harrhy Vision & Pruning Guide

Harrhy is consolidating into one cohesive personal platform that is **easy to self-host**, **looks good** (`@harrhy/ui`), and **runs good** (Remix 3, Drizzle DO SQLite Orbs via `@harrhy/orbit`, Lean 4 formal codegen, and `workerd` / Cloudflare Workers + R2).

## Active core

- **`harrhy.xyz` (`apps/hub` + `apps/teacms`):** The unified front door (`jackharrhy.com`, `jackharrhy.dev`, client/partner sites, and Silicon Harbour). Dogfoods TeaCMS for multiplayer editing, Hub-owned invisible `*.harrhy.xyz` ATProto PDS/Spaces accounts, `HarbourOrb` for Silicon Harbour, `PlowOrb` + per-feed `PlowSourceOrb`s for Where the Plow (`plow.jackharrhy.dev`), and Nightmail API for email/newsletters (no AWS SES/SQS/S3 stack or ZITADEL).
- **`telemetry.harrhy.xyz` (`apps/telemetry`):** Standalone meta OTLP collector, trace waterfall explorer, privacy-first analytics, live edge globe + Lean-driven topology map, and per-source ingestion budget control.
- **`ui.harrhy.xyz` (`apps/ui` + `@harrhy/ui`):** One design system worn across the whole platform.
- **`formal/` (`HarrhyFormal`, Pure Lean 4 Core):** Zero-Mathlib formal specifications, machine-checked proofs, and codegen (`mise run formal`) for all 31 Drizzle SQLite tables, Zanzibar ReBAC models, domain state machines, distributed topology (`formal/TOPOLOGY.md`), and Orb mutation catalogs.
- **`apps/board` (`@harrhy/board-app`):** Zero-dependency local Rust CLI + macOS SwiftUI agent status HUD.

```mermaid
flowchart LR
  Formal["formal/ (Lean 4 -> Drizzle, ReBAC, Machines, Ops, Topology)"]
  Hub["harrhy.xyz (Hub + TeaCMS + HarbourOrb)"]
  Tel["telemetry.harrhy.xyz (Telemetry)"]
  UI["ui.harrhy.xyz (@harrhy/ui)"]
  Mail["nightmail.dev (Email & Newsletters)"]

  Formal -. "codegen (*.gen.ts)" .-> Hub
  Formal -. "codegen (*.gen.ts)" .-> Tel
  Hub -- "OTLP spans & analytics" --> Tel
  Hub -- "REST API" --> Mail
  UI -. "shared UI" .-> Hub
  UI -. "shared UI" .-> Tel
```

Everything outside this active core rests in cold storage under [`legacy/`](../../legacy/README.md), excluded from pnpm and CI.

## One way or the highway (proven world architecture)

Reach for proven, battle-tested architecture from the world instead of inventing bespoke primitives, and stick to **one canonical way** across the entire monorepo:

<!-- prettier-ignore -->
| Concern | Canonical choice | Never do |
| --- | --- | --- |
| HTTP routing & middleware | Remix 3 (`createRouter` from `remix/router`, `route`/`get`/`post`/`del` from `remix/routes`) | Hand-rolled `if (url.pathname === ...)` routers |
| UI & styling | Remix 3 `remix/component` + `@harrhy/ui` | Parallel UI kits or React/Next assumptions |
| Schemas, ReBAC, state machines, topology, Orb ops | Pure Lean 4 Core (`formal/`, `mise run formal`) -> `*.gen.ts` | Hand-editing `*.gen.ts` or parallel hand-rolled DDL/switches |
| Durable persistence | `@harrhy/orbit` SQLite Durable Objects + `drizzle-orm/durable-sqlite` | Raw SQL strings, `remix/data-table`, D1, Postgres, Celld |
| Realtime & browser RPC | `@harrhy/orbit` over Cap'n Web (`defineOrb`/`OrbRuntime`/`connectOrb`) | Ad-hoc WebSocket protocols |
| Permissions & auditing | Embedded mini-Zanzibar ReBAC (`@harrhy/orbit/rebac`) + append-only `audit_log` | Hardcoded role checks or partner-specific booleans |
| MCP servers | `@harrhy/mcp` (`createNativeHandler` + `Server`) | Hand-rolled JSON-RPC endpoints |
| Observability | `@harrhy/logger` OTLP wide events -> `apps/telemetry` | Scattered `console.log` telemetry |

## Hard guardrails

1. **No new standalone apps or domains.** New capabilities belong as a site/plugin/Orb in Hub/TeaCMS or a feature in an existing core app unless explicitly approved.
2. **Container count only goes down.** Prefer `workerd` (Cloudflare Workers or self-hosted `workerd serve wrangler.jsonc`); do not add new Node/Bun Dockerfiles.
3. **One stack, one way.** Remix 3, `@harrhy/ui`, `@harrhy/orbit` + Drizzle DO SQLite, Lean 4 (`formal/`), Zanzibar ReBAC, `@harrhy/mcp`, and `workerd`.
4. **Single-owner by default.** Unless multiplayer or partner access is an explicit feature, build for one owner (Jack). Delete unused features instead of hiding them behind flags.
5. **No leftover migration scaffolding.** Once a cutover lands, delete one-off migration shims, parity harnesses, dual-origin hacks, and rollout flags.

## Pruning playbook

- **Cut in vertical slices:** Remove routes, UI, bridges, scripts, tests, Dockerfiles, CI references, and docs in the same PR.
- **Protect live state and URLs:** Decide upfront what migrates vs what is dropped, and plan redirects for retired public URLs.
- **Verify cleanly:** Run `mise run formal` (if `formal/` changed), `pnpm run ci:preflight` (formatting, `tsrslint`, `knip`), `pnpm run typecheck:tsrs`, and affected workspace `check` scripts.

## Anti-slop documentation rules

- **Short workspace READMEs (target ≤40 lines):** What the app does *today*, main entry points, and how to run/check it.
- **Current-state only:** No rollout diaries, migration chronologies, parity logs, benchmark essays, or AI review dumps. Git history holds what was removed.
- **Single source of truth:** Do not duplicate policies across `README.md` and `docs/`. Preserve `LICENSE`, `LICENSES/`, and `THIRD_PARTY_NOTICES.md`.
