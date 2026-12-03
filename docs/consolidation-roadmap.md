# Consolidation Roadmap

Working tracker for staged pruning, consolidation, and Hub convergence. See [.agents/skills/harrhy-vision/SKILL.md](../.agents/skills/harrhy-vision/SKILL.md) for the target architecture and guardrails.

## Completed

- [x] Author `harrhy-vision` skill and prune historical markdown slop (#352)
- [x] Retire `clank`, `pi`, and `experiments/clank-lab` (#387)
- [x] Ship Telemetry Studio (`apps/telemetry`) with `@harrhy/board` topology, OTLP traces, analytics, and TeaCMS plugin (#383, #385)
- [x] Move non-core apps, packages, experiments, and Rust crates into cold storage under `legacy/` (#389)
- [x] Import `board` CLI + SwiftUI HUD into `apps/board` (`@harrhy/board-app`) (#390)
- [x] Retire `apps/lists`, `apps/auth`, and `packages/identity` to `legacy/` (moving email/newsletters to `nightmail.dev` and identity to Hub-owned invisible `*.harrhy.xyz` PDS accounts)

## Active Focus — `workerd`, Hub & Silicon Harbour × TechNL

- [ ] **Upgrade to `workerd@1.20261202.1` + qualify standalone `workerd serve wrangler.jsonc`:** Enable self-hosted `workerd` (including bucket-backed DO clustering) alongside Cloudflare Workers.
- [ ] **Decompose and absorb `siliconharbour.dev` × TechNL into Hub:** Extract reusable `@harrhy/harbour-importers` and `harbourTheme` in `@harrhy/ui`, trim operations while keeping MCP parity, ship TechNL `?technl=true` JSON API + `partner:technl` moderation + manual PDF intake + flood lever, connect `nightmail.dev` for newsletters, and wire scraper/view telemetry to `telemetry.harrhy.xyz`.
- [ ] **Audit `apps/ui` and TeaCMS `@harrhy/ui` adoption:** Ensure TeaCMS is 100% `@harrhy/ui`, prune dead `radio` scene, and evaluate hosting the UI workbench under Hub.
- [ ] **Absorb queued Hub apps from `legacy/`:** Fold `letters-to-steve` (TeaCMS plugin), `artbin`, `rotund`, and `harry-sluggers` into Hub when prioritized.
- [ ] **Revive `world` / `worldview` and workspace tools from `legacy/`:** Revisit 3D space, `worldview`, `ref`, `review`, `dirstat`, and `private-hosting` once the core web platform is shipping cleanly.
