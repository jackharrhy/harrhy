---
name: harrhy-vision
description: Canonical product vision, target topology, pruning rules, and anti-slop standards for the Harrhy monorepo. Read before adding features, refactoring apps, pruning code or docs, or proposing new workspaces.
---

# Harrhy Vision & Pruning Guide

Harrhy is consolidating into one cohesive personal platform that is **easy to self-host**, **looks good** (`@harrhy/ui`), and **runs good** (Remix 3, `@harrhy/orbit` over Cap’n Web, `workerd`/Celld, Cloudflare DO / D1 / R2).

## Centers of gravity

- **`harrhy.xyz` (Hub + TeaCMS):** The public front door (`jackharrhy.com` and `jackharrhy.dev` converge here). Dogfood TeaCMS to power Jack’s site, `letters-to-steve`, and client sites, with rich embeddable components (like `8mb`).
- **`clank.harrhy.xyz` (Workbench):** Eats the workspace apps from the inside — `atlas`, `marky`, `review`, `dirstat`, and a merged **`ref` + `slides`** canvas (Excalidraw-slides style) become panes with colocated data and `shared-workspace` multiplayer primitives. Kept **Tailnet-only** (resolved to the Tailnet IP) and auth-backed while hardening/pentesting — do not expose publicly until explicitly cleared.
- **`world.harrhy.xyz` (3D Space):** The single multiplayer 3D space on Celld — absorbing `burger` (building ↔ street transitions), `pool` + chess, `radio` (in-world listening), and `gurgur` concepts (doors, Box3D physics, legacy map easter egg). Surfaces external content in-world too: `4orm` pages as posters/places, and `ref` + `slides` on walls/projectors.
- **`worldview` (BSP Editor):** Stripped to bare bones and rebuilt stronger (Hellforge-inspired), absorbing `maps-*` 100% and fed by `artbin`.
- **`ui.harrhy.xyz` (`@harrhy/ui`):** One design system worn across the whole platform.
- **Focused keepers:** `artbin.harrhy.xyz` (single-owner), `lists.harrhy.xyz`, `4orm`, `rotund` (media edge), `harry-sluggers` (separate product), `private-hosting` (VPS supervisor), `img` (native Rust tool), and `auth` (simplifying toward owned identity without ZITADEL over time).

```mermaid
flowchart LR
  Hub["harrhy.xyz (Hub + TeaCMS)"]
  Clank["clank.harrhy.xyz (Workbench)"]
  World["world.harrhy.xyz (3D Space)"]
  WV["worldview (BSP Editor)"]
  UI["ui.harrhy.xyz (@harrhy/ui)"]

  Clank -- "ref + slides on walls/projectors" --> World
  Fourm["4orm"] -- "places / posters" --> World
  Artbin["artbin.harrhy.xyz"] -- "assets" --> WV
  Artbin -- "assets" --> World
  UI -. "shared UI" .-> Hub
  UI -. "shared UI" .-> Clank
  UI -. "shared UI" .-> World
```

Active migration stages and candidate GitHub issues live in [docs/consolidation-roadmap.md](../../docs/consolidation-roadmap.md).

## Hard guardrails

1. **No new standalone apps or domains.** New capabilities belong as a pane in `clank`, a place/feature in `world`, a site/component in TeaCMS, or a feature in an existing keeper unless explicitly approved.
2. **Container count only goes down.** Separate Dockerfiles stay while rollout/consolidation is workshopped, but never add new Dockerfiles for absorbed or experimental apps; delete Dockerfiles and CI publish entries as apps merge or retire.
3. **Standard stack only.** Remix 3, `@harrhy/ui`, `@harrhy/orbit` (Cap’n Web + SQLite Orbs), and `workerd`/Celld or Cloudflare (DO / D1 / R2). No new runtimes or parallel UI kits.
4. **Single-owner by default.** Unless multiplayer or multi-tenant access is an explicit feature, build for one owner (Jack). Delete unused features instead of hiding them behind flags.
5. **No leftover migration scaffolding.** Once a cutover lands, delete one-off migration shims, parity harnesses, dual-origin hacks, and rollout flags.

## Pruning playbook

Follow the `#350` Worldview prune standard:

- **Cut in vertical slices:** Remove routes, UI, bridges, scripts, tests, Dockerfiles, Compose entries, CI references, and docs in the same PR.
- **Protect live state and URLs:** Decide upfront what migrates vs what is one-time/dropped, and plan redirects for retired public URLs.
- **Verify cleanly:** Run `pnpm run ci:preflight` (tooling + `knip`) and affected workspace `check` scripts after every prune.

## Anti-slop documentation rules

- **Short workspace READMEs (target ≤40 lines):** What the app does *today*, main entry points, and how to run/check it.
- **Current-state only:** No rollout diaries, migration chronologies, parity logs, benchmark essays, or AI review dumps. Git history holds what was removed.
- **Single source of truth:** Do not duplicate policies across `README.md` and `docs/`. Preserve `LICENSE`, `LICENSES/`, and `THIRD_PARTY_NOTICES.md`.
