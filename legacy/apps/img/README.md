# img

Self-contained native desktop image and GIF editor for macOS, Linux, and Windows, built in Rust with [Rune](https://github.com/anomalyco/rune). All 66 operations run locally with no external processing tools and zero server, Docker, or Node runtime footprint.

## Boundaries & entry points

- **Native only:** Cargo manifest, lockfile, pinned Rust toolchain, bundled fonts, and Rune UI live in `apps/img`; `package.json` is a thin wrapper for Harrhy workspace scripts.
- **Core & UI:** `src/lib.rs` (decode, pipeline, render cache), `src/ops/` (operations), `src/ui.rs` (Rune app), `src/main.rs` (CLI & headless smoke entry points).
- **Reference & assets:** [Operation reference](../../docs/img/operations.md) · [Font licenses](assets/fonts/README.md) · [Sample attribution](samples/README.md)

## Run & check

Requires [rustup](https://rustup.rs) (toolchain pinned in `rust-toolchain.toml`) plus platform build tools: Xcode CLI tools on macOS, Visual Studio C++ Build Tools on Windows, or X11/Wayland/Vulkan dev packages on Linux (`build-essential pkg-config libx11-dev libxkbcommon-dev libwayland-dev libegl1-mesa-dev libvulkan1 mesa-vulkan-drivers`).

From the Harrhy root (paths passed to the app are relative to `apps/img`; omit the path to start empty):

```sh
pnpm run img:dev -- samples/hummingbird.gif
pnpm run img:check
```

Or directly inside `apps/img`:

```sh
cargo run --locked --release -- samples/hummingbird.gif
cargo fmt --check
cargo test --locked --release
cargo clippy --locked --release --all-targets -- -D warnings
```

## Packaging, smoke scripts & limits

- **macOS bundle:** `scripts/build-macos-app.sh` writes an unsigned `artifacts/img.app`.
- **Smoke captures:** `scripts/render-smoke.sh` (GPU screenshots after a release build) and `scripts/native-smoke.py` (Linux/Xvfb window smoke test).
- **Limits:** Up to 64 operations, 1,000 frames, 4,096 px per side, 64 MiB input files, 256 MiB per decoded animation, and a 1 GiB tracked stack budget. GIF export uses up to 256 colors/frame and binary transparency (use **Matte background** to blend partial alpha).
