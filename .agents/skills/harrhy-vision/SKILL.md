---
name: harrhy-vision
description: Canonical product vision, app consolidation map, pruning rules, and anti-slop standards for the Harrhy monorepo. Read before adding features, refactoring apps, pruning code or docs, or proposing new workspaces.
---

# Harrhy Vision & Pruning Guide

Harrhy is being consolidated from a sprawling set of standalone apps, runtimes, and containers into one cohesive personal platform that is **easy to self-host**, **looks good** (`@harrhy/ui`), and **runs good** (Remix 3, Cap’n Web / `@harrhy/live-state`, Celld, Cloudflare DO / D1 / R2).

## North star

- **One hub (`harrhy.xyz`):** Converge `jackharrhy.com` and `jackharrhy.dev` into `harrhy.xyz` with a small set of intentional subdomains (`clank.harrhy.xyz`, `world.harrhy.xyz`, `ui.harrhy.xyz`, etc.). Redirect old links into the combined apps instead of keeping standalone legacy services alive.
- **Clank eats the workspace apps from the inside:** `clank` becomes the unified workbench. `atlas`, `review`, `marky`, and a merged **`ref` + `slides`** canvas (Excalidraw-slides style: boards whose frames are slides) become panes inside Clank with colocated data, powered by the multiplayer primitives from `experiments/shared-workspace`.
- **World eats the spatial & social apps:** `world.harrhy.xyz` is the single multiplayer 3D space on Celld — absorbing `burger` (walk out a door into the street in burger view, then into another building), `pool` + chess, `radio` (in-world listening without a separate web UI), and `4orm` (pages as places/posters in World).
- **Dogfood TeaCMS:** Unify TeaCMS (`cms` / `cms-edge`) so it powers `harrhy.xyz` / `jackharrhy.com` (replacing standalone `garden`), `letters-to-steve`, and client sites.
- **Strip Worldview to bare bones, rebuild stronger:** Take inspiration from `klaussilveira/hellforge` (focused, opinionated BSP/idTech level editing). Collapse `maps-*` 100% into `worldview`.
- **Simplify identity and ops:** Rope `auth` in and simplify it over time. Keep `private-hosting` for VPS hosting (`jack@newport`, `jack@mug`), and evaluate bringing `jackharrhy/infra` cleanly into this repo.

## Target topology

```mermaid
flowchart LR
  Hub["harrhy.xyz (Hub + TeaCMS)"]
  Clank["clank.harrhy.xyz (Workbench)"]
  World["world.harrhy.xyz (3D Space)"]
  WV["worldview (BSP Editor)"]
  UI["ui.harrhy.xyz (@harrhy/ui)"]

  Garden["garden"] -.migrate.-> Hub
  LTS["letters-to-steve"] -.back with.-> Hub
  EightMB["8mb (sat)"] -.route on?.-> Hub

  Atlas["atlas + marky"] --> Clank
  RefSlides["ref + slides (merged canvas)"] --> Clank
  Review["review"] --> Clank
  SharedWS["experiments/shared-workspace"] --> Clank
  Pi["pi"] -.retire.-> Clank

  Burger["burger (street view)"] --> World
  Pool["pool + chess"] --> World
  Radio["radio (in-world)"] --> World
  Fourm["4orm (places/posters)"] --> World
  Gurgur["gurgur"] -.retire.-> World

  Maps["maps-service / collab / compiler"] --> WV
  Artbin["artbin (single-owner)"] -.assets.-> WV
  Artbin -.assets.-> World
```

## Canonical app map

<!-- prettier-ignore -->
| Group | Workspace | Fate | Data / migration |
| --- | --- | --- | --- |
| Hub & core | `ui` | Keep (`ui.harrhy.xyz`, design system & showcase) | Stateless |
| Hub & core | `auth` | Keep for now; rope in and simplify over time | Live ZITADEL + SQLite ledger (careful migration) |
| Hub & core | `rotund` | Keep (media world on the edge/barrier) | Config-driven |
| Hub & core | `private-hosting` | Keep (VPS service supervisor on `newport`/`mug`) | Host SQLite state |
| Clank | `clank` | Core workbench (`clank.harrhy.xyz`) | Colocated pane state |
| Clank | `ref`, `slides` | Merge into one board/slides pane in `clank` (Excalidraw-slides style) | Migrate Ref boards/R2 media; Slides fresh/one-time |
| Clank | `atlas`, `marky`, `review` | Absorb into `clank` as panes with colocated data | Migrate Atlas content/comments; Marky files; Review fresh |
| Clank | `experiments/shared-workspace` | Fold multiplayer primitives (rooms, citations, ACLs) into `clank`, then delete | Synthetic only (one-time/delete) |
| Clank | `pi` | Retire once `clank` stands on its own | Drop upstream compat once Clank owns sessions |
| Publishing | `cms`, `cms-edge` | Unify TeaCMS to power `harrhy.xyz` / `jackharrhy.com`, `letters-to-steve`, and client sites | Migrate live SQLite/media sites |
| Publishing | `garden` | Migrate `jackharrhy.com` to TeaCMS + `harrhy.xyz`, then retire | One-time content import + URL redirects |
| Publishing | `letters-to-steve` | Keep, move onto TeaCMS | Migrate letters SQLite/attachments |
| Publishing | `harry-sluggers` | Keep separate for now (upcoming customers) | External PostgreSQL |
| World | `world` | Core multiplayer 3D space (`world.harrhy.xyz`); improve pool and chess here | Celld SQLite DO + R2 |
| World | `burger` | Land street/building transition inside `world`, then retire `burger` | One-time or port map/zones |
| World | `pool` | Retire once pool inside `world` is solid | Ephemeral / drop |
| World | `radio` | Move into `world` (drop standalone web UI) | Migrate or rebind `TRACKS` R2 bucket |
| World | `4orm` | Rejig: pages become places/posters inside `world` | Migrate members/pages/media or archive |
| World | `gurgur` | Retire | One-time / remove |
| Worldview | `worldview` | Strip to bare bones and rebuild (Hellforge-inspired) | Clean rebuild |
| Worldview | `maps-service`, `maps-collaboration`, `maps-compiler` | Merge 100% into `worldview` | Migrate hosted projects |
| Satellites | `artbin`, `artbin-cli` | Keep; simplify to single-owner (remove unused multi-user upload and support-login bloat) | Live SQLite + uploads (preserve) |
| Satellites | `8mb` | Evaluate folding as `/8mb` route on `harrhy.xyz` (drop standalone container) | Optional diagnostics SQLite (can drop) |
| Satellites | `lists` | Evaluate keeping as lean mail engine behind TeaCMS / `harrhy.xyz` | Live SQLite + SES/SQS |
| Satellites | `dirstat` | Evaluate as Clank ops pane or standalone local utility | Read-only local scanner |
| Satellites | `img` | Native Rust/Rune desktop app (zero server footprint) | Local files only |

## Consolidation stages

Work in verifiable stages; every stage keeps live data safe and ends with green checks:

1. **Stage 1 — Deslop & retire dead weight:** Author `harrhy-vision`, prune historical markdown slop, retire `gurgur` (and its packages/Dockerfile/CI), simplify `artbin` to single-owner.
2. **Stage 2 — Collapse Worldview & World:** Merge `maps-*` into `worldview` (Hellforge-inspired rebuild); land `burger` street transitions, better pool/chess, `radio`, and `4orm` posters/places in `world`, then retire standalone `burger`, `pool`, `radio`, and `4orm` UIs.
3. **Stage 3 — Clank eats the workbench:** Absorb `atlas`, `marky`, `review`, and merged `ref` + `slides` as panes in `clank` with `shared-workspace` multiplayer primitives; retire `pi` once Clank stands on its own.
4. **Stage 4 — `harrhy.xyz` Hub, TeaCMS & Infra:** Unify TeaCMS to power `harrhy.xyz` (`jackharrhy.com` / `jackharrhy.dev` redirects), move `letters-to-steve` onto TeaCMS, fold static satellites like `8mb`, simplify `auth`, and consolidate hosting/infra (`newport` / `mug`).

## Hard guardrails

1. **No new standalone apps or domains.** New capabilities belong as a pane in `clank`, a place/feature in `world`, a site in TeaCMS, or a feature in an existing keeper app unless the owner explicitly approves a new workspace.
2. **Container count only goes down.** Separate Dockerfiles remain while container consolidation/rollouts are workshopped, but do not add new Dockerfiles for absorbed or experimental apps. Remove Dockerfiles and CI publish entries as apps merge or retire.
3. **Standard stack only.** Build with Remix 3, `@harrhy/ui`, Cap’n Web + `@harrhy/live-state`, and Celld (SQLite DOs / R2-compat) or Cloudflare (DO / D1 / R2). Do not introduce new runtimes or parallel UI kits.
4. **Single-owner by default.** Unless multiplayer or multi-tenant access is an explicit requirement, design for one owner (Jack). Delete unused features instead of hiding them behind feature flags or config toggles.
5. **No leftover migration scaffolding.** Once a cutover or import lands, delete one-off migration shims, parity harnesses, dual-origin hacks, and rollout flags.

## Pruning playbook

Follow the `#350` Worldview prune standard:

- **Cut in clean vertical slices:** When removing a feature or retiring an app, remove its routes, UI, bridges, scripts, tests, Dockerfiles, Compose entries, CI references, and docs in the same PR.
- **Protect live state and URLs:** Classify data upfront (migrate vs one-time/drop) and plan redirects for retired public URLs.
- **Verify cleanly:** Run `pnpm run ci:preflight` (tooling + `knip`) and affected workspace `check` scripts after every prune. Delete dead packages and unused exports that `knip` surfaces.

## Anti-slop documentation rules

- **Keep workspace READMEs short (target ≤40 lines):** State what the app does *today*, its main entry points, and how to run/check it.
- **Current-state only:** Never write rollout diaries, migration chronologies, parity reports, benchmark essays, or AI review dumps in Markdown. Git history preserves removed features and past decisions.
- **Single source of truth:** Do not repeat the same architecture or deployment policy across both `README.md` and `docs/`.
- **Preserve legal files:** Never delete `LICENSE`, `LICENSES/`, or `THIRD_PARTY_NOTICES.md`.
