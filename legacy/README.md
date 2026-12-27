# Legacy Cold Storage

Archived apps, experiments, and Rust crates moved out of the active Harrhy workspace.

Everything under `legacy/` is intentionally excluded from `pnpm-workspace.yaml`, formatting, linting, Knip, Docker contexts, and CI so the active core stays small and fast.

## What lives here

- **Future Hub / TeaCMS folds (`legacy/apps/`):** `rotund`, `harry-sluggers`
- **Future Desktop / Creative apps (`legacy/apps/`):** `img` (Blender-GeoNodes-style ImageMagick node-graph app)
- **Future 3D World & Worldview stack (`legacy/apps/`, `legacy/crates/`, `legacy/Cargo.toml`):** `world`, `world-native`, `world-server`, `maps-collaboration`, `crates/wv-*`
- **Future Workspace / Dev tools (`legacy/apps/`, `legacy/experiments/`):** `atlas`, `review`, `dirstat`, `private-hosting`, `experiments/shared-workspace`
