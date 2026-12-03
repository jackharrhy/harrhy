---
name: harrhy-vision
description: Canonical product vision, target topology, pruning rules, and anti-slop standards for the Harrhy monorepo. Read before adding features, refactoring apps, pruning code or docs, or proposing new workspaces.
---

# Harrhy Vision & Pruning Guide

Harrhy is consolidating into one cohesive personal platform that is **easy to self-host**, **looks good** (`@harrhy/ui`), and **runs good** (Remix 3, `@harrhy/orbit` over Cap’n Web, `workerd`/Celld, Cloudflare DO / D1 / R2).

## Active core

- **`harrhy.xyz` (`apps/hub` + `apps/teacms`):** The unified front door (`jackharrhy.com`, `jackharrhy.dev`, client/partner sites, and future absorbed apps like Silicon Harbour, `lists`, `letters-to-steve`, `artbin`, `rotund`, and `harry-sluggers`). Dogfoods TeaCMS for multiplayer editing and Hub-owned PDS identity.
- **`telemetry.harrhy.xyz` (`apps/telemetry`):** Standalone meta OTLP collector, trace waterfall explorer, privacy-first analytics, live edge globe + `@harrhy/board` topology map, and per-source ingestion budget control.
- **`lists.harrhy.xyz` (`apps/lists`):** SES mailing lists & campaigns (scheduled to converge into Hub).
- **`ui.harrhy.xyz` (`apps/ui` + `@harrhy/ui`):** One design system worn across the whole platform.
- **`apps/auth`:** Temporary Jack Auth bridge while `apps/lists` migrates onto Hub-owned identity; retires to `legacy/` once unused.

```mermaid
flowchart LR
  Hub["harrhy.xyz (Hub + TeaCMS)"]
  Tel["telemetry.harrhy.xyz (Telemetry)"]
  Lists["lists.harrhy.xyz (Lists -> Hub)"]
  UI["ui.harrhy.xyz (@harrhy/ui)"]

  Hub -- "OTLP spans & analytics" --> Tel
  Lists -. "converges into" .-> Hub
  UI -. "shared UI" .-> Hub
  UI -. "shared UI" .-> Tel
  UI -. "shared UI" .-> Lists
```

Everything outside this active core (3D `world` + `worldview` Rust crates, `artbin`, `letters-to-steve`, `rotund`, `harry-sluggers`, `ref`, `slides`, `4orm`, `atlas`, `marky`, `review`, `dirstat`, `img`, `private-hosting`, `experiments/shared-workspace`, and their unreferenced packages) rests in cold storage under [`legacy/`](../../legacy/README.md), excluded from pnpm and CI until actively pulled back into the Hub or revived. Custom agent/coding workbenches (`clank` / `pi`) are retired in favor of external tools.

Active migration stages live in [docs/consolidation-roadmap.md](../../docs/consolidation-roadmap.md).

## Hard guardrails

1. **No new standalone apps or domains.** New capabilities belong as a site/plugin in Hub/TeaCMS or a feature in an existing core app unless explicitly approved.
2. **Container count only goes down.** Delete Dockerfiles and CI publish entries as apps merge into Cloudflare Workers / Hub or retire to `legacy/`.
3. **Standard stack only.** Remix 3, `@harrhy/ui`, `@harrhy/orbit` (Cap’n Web + SQLite Orbs), and `workerd`/Celld or Cloudflare (DO / D1 / R2). No new runtimes or parallel UI kits.
4. **Single-owner by default.** Unless multiplayer or partner access is an explicit feature, build for one owner (Jack). Delete unused features instead of hiding them behind flags.
5. **No leftover migration scaffolding.** Once a cutover lands, delete one-off migration shims, parity harnesses, dual-origin hacks, and rollout flags.

## Pruning playbook

- **Cut in vertical slices:** Remove routes, UI, bridges, scripts, tests, Dockerfiles, Compose entries, CI references, and docs in the same PR.
- **Protect live state and URLs:** Decide upfront what migrates vs what is one-time/dropped, and plan redirects for retired public URLs.
- **Verify cleanly:** Run `pnpm run ci:preflight` (tooling + `knip`) and affected workspace `check` scripts after every prune.

## Anti-slop documentation rules

- **Short workspace READMEs (target ≤40 lines):** What the app does *today*, main entry points, and how to run/check it.
- **Current-state only:** No rollout diaries, migration chronologies, parity logs, benchmark essays, or AI review dumps. Git history holds what was removed.
- **Single source of truth:** Do not duplicate policies across `README.md` and `docs/`. Preserve `LICENSE`, `LICENSES/`, and `THIRD_PARTY_NOTICES.md`.
