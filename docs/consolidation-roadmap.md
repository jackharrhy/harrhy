# Consolidation Roadmap

Working tracker for staged pruning, consolidation, and Hub convergence. See [.agents/skills/harrhy-vision/SKILL.md](../.agents/skills/harrhy-vision/SKILL.md) for the target architecture and guardrails.

## Completed

- [x] Author `harrhy-vision` skill and prune historical markdown slop (#352)
- [x] Retire `clank`, `pi`, and `experiments/clank-lab` (#387)
- [x] Ship Telemetry Studio (`apps/telemetry`) with `@harrhy/board` topology, OTLP traces, analytics, and TeaCMS plugin (#383, #385)
- [x] Move all non-core apps, packages, experiments, and Rust crates into cold storage under `legacy/` (excluded from pnpm/CI)

## Active Focus — Hub, Identity, Lists & Silicon Harbour

- [ ] **Import `board` HUD into `apps/board`:** Bring the local Rust CLI + SwiftUI status board into the monorepo with OS-gated checks.
- [ ] **Decompose and absorb `siliconharbour.dev` × TechNL into Hub:** Separate reusable scrapers and `@harrhy/ui` theme tokens, trim operations while keeping MCP parity, ship TechNL member-filtered JSON API + `partner:technl` scoped moderation, and wire scraper/view telemetry to `telemetry.harrhy.xyz`.
- [ ] **Fold `apps/lists` into Hub and retire `apps/auth`:** Move SES campaigns & subscribers into Hub, introduce invisible Hub-owned PDS accounts (`<user>.harrhy.xyz`) with optional BYO ATProto handles, and move `apps/auth` to `legacy/`.
- [ ] **Audit `apps/ui` and TeaCMS `@harrhy/ui` adoption:** Ensure TeaCMS is 100% `@harrhy/ui`, prune stale showcase fixtures, and evaluate hosting the UI workbench under Hub.
- [ ] **Absorb queued Hub apps from `legacy/`:** Fold `letters-to-steve` (TeaCMS plugin), `artbin`, `rotund`, and `harry-sluggers` into Hub when prioritized.
- [ ] **Revive `world` / `worldview` and workspace tools from `legacy/`:** Revisit 3D space, `worldview`, `ref`, `review`, `dirstat`, and `private-hosting` once the core web platform is shipping cleanly.
