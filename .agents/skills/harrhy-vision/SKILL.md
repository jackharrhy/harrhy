---
name: harrhy-vision
description: Canonical product vision, app consolidation map, pruning rules, and anti-slop standards for the Harrhy monorepo. Read before adding features, refactoring apps, pruning code or docs, or proposing new workspaces.
---

# Harrhy Vision & Pruning Guide

Harrhy is being consolidated from a sprawling collection of standalone apps, runtimes, and containers into one cohesive personal platform that is **easy to self-host**, **looks good** (`@harrhy/ui`), and **runs good** (Remix 3, Cap’n Web / `@harrhy/live-state`, Celld, Cloudflare DO / D1 / R2).

## North star

- **Fewer things on the internet:** Move toward `harrhy.xyz` as the hub with a small set of intentional subdomains (`clank.harrhy.xyz`, `world.harrhy.xyz`, `ui.harrhy.xyz`, etc.). Redirect old links into the combined apps instead of keeping standalone legacy services alive.
- **Clank eats the workspace apps from the inside:** `clank` becomes the unified workbench. `atlas`, `slides`, `review`, and `marky` become panes inside Clank with colocated data, enhanced by the multiplayer primitives from `experiments/shared-workspace`.
- **Dogfood TeaCMS:** Unify TeaCMS (`cms` / `cms-edge`) so it powers `jackharrhy.com` (replacing standalone `garden`), `letters-to-steve`, and client sites.
- **Strip Worldview to bare bones, rebuild stronger:** Take inspiration from `klaussilveira/hellforge` (focused, opinionated BSP/idTech level editing). Collapse `maps-*` into `worldview`.
- **One shared World:** `world.harrhy.xyz` is the single multiplayer 3D space on Celld.

## Canonical app map

<!-- prettier-ignore -->
| Group | Workspace | Fate |
| --- | --- | --- |
| Hub & core | `auth` | Keep (central identity) |
| Hub & core | `ui` | Keep (`ui.harrhy.xyz`, design system & showcase) |
| Hub & core | `rotund` | Keep (media world on the edge/barrier) |
| Hub & core | `private-hosting` | Keep (VPS service supervisor) |
| Clank | `clank` | Core workbench (`clank.harrhy.xyz`) |
| Clank | `atlas`, `slides`, `review`, `marky` | Absorb into `clank` as panes with colocated data |
| Clank | `experiments/shared-workspace` | Fold multiplayer primitives (rooms, citations, ACLs) into `clank`, then delete experiment |
| Clank | `pi` | Retire once `clank` stands on its own |
| Publishing | `cms`, `cms-edge` | Unify TeaCMS to power `jackharrhy.com`, `letters-to-steve`, and client sites |
| Publishing | `garden` | Migrate `jackharrhy.com` to TeaCMS (authored via Clank/TeaCMS), then retire |
| Publishing | `letters-to-steve` | Keep, move onto TeaCMS |
| Publishing | `harry-sluggers` | Keep separate for now (upcoming customers) |
| World | `world` | Core multiplayer 3D space (`world.harrhy.xyz`); improve pool and chess here |
| World | `burger` | Land street/building transition inside `world`, then retire `burger` |
| World | `pool` | Retire once pool inside `world` is solid |
| World | `gurgur` | Retire |
| Worldview | `worldview` | Strip to bare bones and rebuild (Hellforge-inspired) |
| Worldview | `maps-service`, `maps-collaboration`, `maps-compiler` | Merge 100% into `worldview` |
| Keep & simplify | `artbin`, `artbin-cli` | Keep; simplify to single-owner (remove unused multi-user upload and support-login bloat) |
| Keep & simplify | `4orm`, `dirstat`, `ref`, `radio`, `8mb`, `lists`, `img` | Keep lean on the standard stack |

## Hard guardrails

1. **No new standalone apps or domains.** New capabilities belong as a pane in `clank`, a room/feature in `world`, a site in TeaCMS, or a feature in an existing keeper app unless the owner explicitly approves a new workspace.
2. **Container count only goes down.** Separate Dockerfiles remain while container consolidation/rollouts are workshopped, but do not add new Dockerfiles for absorbed or experimental apps. Remove Dockerfiles and CI publish entries as apps merge or retire.
3. **Standard stack only.** Build with Remix 3, `@harrhy/ui`, Cap’n Web + `@harrhy/live-state`, and Celld (SQLite DOs / R2-compat) or Cloudflare (DO / D1 / R2). Do not introduce new runtimes or parallel UI kits.
4. **Single-owner by default.** Unless multiplayer or multi-tenant access is an explicit requirement, design for one owner (Jack). Delete unused features instead of hiding them behind feature flags or config toggles.
5. **No leftover migration scaffolding.** Once a cutover or import lands, delete one-off migration shims, parity harnesses, dual-origin hacks, and rollout flags.

## Pruning playbook

Follow the `#350` Worldview prune standard:

- **Cut in clean vertical slices:** When removing a feature or retiring an app, remove its routes, UI, bridges, scripts, tests, Dockerfiles, Compose entries, CI references, and docs in the same PR.
- **Protect live state and URLs:** Never drop live data paths without an explicit migration plan; plan redirects for retired public URLs.
- **Verify cleanly:** Run `pnpm run ci:preflight` (tooling + `knip`) and affected workspace `check` scripts after every prune. Delete dead packages and unused exports that `knip` surfaces.

## Anti-slop documentation rules

- **Keep workspace READMEs short (target ≤40 lines):** State what the app does *today*, its main entry points, and how to run/check it.
- **Current-state only:** Never write rollout diaries, migration chronologies, parity reports, benchmark essays, or AI review dumps in Markdown. Git history preserves removed features and past decisions.
- **Single source of truth:** Do not repeat the same architecture or deployment policy across both `README.md` and `docs/`.
- **Preserve legal files:** Never delete `LICENSE`, `LICENSES/`, or `THIRD_PARTY_NOTICES.md`.
