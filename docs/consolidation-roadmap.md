# Consolidation Roadmap (Draft TODOs → GitHub Issues)

Working tracker for staged pruning, consolidation, and data migrations. Promote items into GitHub issues once scope and data paths are settled. See [.agents/skills/harrhy-vision/SKILL.md](../.agents/skills/harrhy-vision/SKILL.md) for the target architecture and guardrails.

## Stage 1 — Deslop & simplify keepers

- [x] Author `harrhy-vision` skill and prune historical markdown slop (#352)
- [ ] **Simplify `artbin` (`artbin.harrhy.xyz`)**: Strip unused multi-user upload flows and support-login scaffolding; keep single-owner upload, CLI, and previews. _(Data: preserve live SQLite + uploads)_
- [ ] **Clean up `img` boundaries**: Make native Rust tool boundaries obvious; defer any `img` ↔ `ref` integration until `ref` lands in Clank.

## Stage 2 — Worldview & World

- [ ] **Collapse `maps-*` into `worldview`**: Merge `maps-service`, `maps-collaboration`, and `maps-compiler` 100% into `worldview`; strip to bare bones and rebuild stronger (Hellforge-inspired). _(Data: migrate hosted projects)_
- [x] **Carry `gurgur` into `world`, then retire `gurgur`**: Bring over doors, richer Box3D physics, and map the old Gurgur map into `world` (even as an easter egg), then remove standalone `gurgur` + dead packages/Dockerfile. _(Data: map asset preserved; live world state one-time/drop)_
- [ ] **Land `burger` in `world`, then retire `burger`**: Support walking out a building door into the street (burger view) and into another building, then remove standalone `burger`.
- [ ] **Upgrade `pool` and chess in `world`, then retire `pool`**: Bring in-world pool and chess up to par, then remove standalone `pool`.
- [ ] **Move `radio` into `world`**: In-world listening without a separate web UI. _(Data: migrate or rebind `TRACKS` R2 bucket)_
- [ ] **Connect `4orm` and `ref`/`slides` into `world`**: Keep `4orm` as its own app, referenced in `world` as places/posters; project `ref`/`slides` onto walls/projectors in `world`.

## Stage 3 — Clank eats the workbench

- [ ] **Stand up `clank.harrhy.xyz` Tailnet-only + auth-backed**: Point `clank.harrhy.xyz` at the Tailnet IP with full auth enabled (not public internet) so we can safely use and pentest it before any public exposure.
- [ ] **Merge `ref` + `slides` as a Clank pane**: Excalidraw-slides style board/canvas where frames are slides. _(Data: migrate Ref boards + R2 media; Slides fresh)_
- [ ] **Absorb `atlas`, `marky`, `review`, and `dirstat` into Clank panes**: Colocated data; `dirstat` helps inspect/clean the running host. _(Data: migrate Atlas content/comments and Marky files; Review fresh)_
- [ ] **Fold `experiments/shared-workspace` into Clank**: Bring rooms, citations, and live ACLs over Cap’n Web into Clank, then delete the experiment.
- [ ] **Retire `pi`**: Drop upstream `apps/pi` once Clank owns sessions natively.

## Stage 4 — `harrhy.xyz` Hub, TeaCMS, Auth & Infra

- [ ] **Unify TeaCMS and move `jackharrhy.com` / `jackharrhy.dev` → `harrhy.xyz`**: Dogfood TeaCMS for Jack’s site (retiring standalone `garden`), move `letters-to-steve` onto TeaCMS, and expose `8mb` as an embeddable TeaCMS component. _(Data: one-time Garden import + URL redirects; migrate Letters SQLite/attachments)_
- [ ] **Keep `lists.harrhy.xyz` lean**: Trim unused bloat while keeping mailing-list delivery intact.
- [ ] **Own `auth` (retire ZITADEL)**: Simplify identity once the app/client sprawl shrinks. _(Data: careful identity/grant migration)_
- [ ] **Infra & StackCoin exploration**: Evaluate pulling clean `newport`/`mug` infra definitions from `~/infra` into `harrhy` (respecting external projects like `stickertrade`, `siliconharbour`), and consider bringing `stackcoin` in as a token system for `world`.
