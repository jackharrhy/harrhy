# Legacy Cold Storage

Archived apps, packages, experiments, and Rust crates moved out of the active Harrhy workspace.

Everything under `legacy/` is intentionally excluded from `pnpm-workspace.yaml`, formatting, linting, Knip, Docker contexts, and CI so the active core stays small and fast.

## What lives here

- **Retired Auth & Mail stacks (`legacy/apps/`, `legacy/packages/`):** `auth`, `lists`, `identity` (superseded by Hub-owned invisible `*.harrhy.xyz` PDS identity and Nightmail API)
- **Future Hub / TeaCMS folds (`legacy/apps/`):** `artbin` (+ `artbin-cli`), `letters-to-steve` (TeaCMS plugin candidate), `rotund`, `harry-sluggers`
- **Future 3D World & Worldview stack (`legacy/apps/`, `legacy/crates/`, `legacy/packages/`, `legacy/Cargo.toml`):** `world`, `world-native`, `world-server`, `maps-collaboration`, `4orm`, `crates/wv-*`, `maps-renderer`, `schmovement`
- **Future Workspace / Dev tools (`legacy/apps/`, `legacy/experiments/`):** `ref`, `atlas`, `marky`, `review`, `dirstat`, `private-hosting`, `experiments/shared-workspace`
- **Archived standalone & support packages (`legacy/apps/`, `legacy/packages/`):** `img`, `slides`, `artbin-core`, `artbin-ui`, `dev-auth`, `diagrams`, `webmcp`
