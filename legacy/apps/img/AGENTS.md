# Img workspace

Read Harrhy's root AGENTS.md and this app's README before editing. Img is a
self-contained native Rust/Rune desktop tool with zero server or Docker
footprint, not a Remix web app. Its Cargo manifest, lockfile, toolchain, assets,
operations, and native UI belong here. Keep `package.json` scripts as thin entry
points into Cargo.

Run `pnpm run img:check` from Harrhy's root. Rust integration tests and GPU script
fixtures live in `__tests__/`; explicit Cargo test targets preserve discovery.
Keep existing inline unit tests beside their private implementation. New
separate test modules go under adjacent `__tests__/` directories.

Preserve fonts and sample attribution. Do not check in `target/`, `.tmp/`, or
`artifacts/`. Keep `apps/img` decoupled from web apps unless a real shared
consumer exists.
