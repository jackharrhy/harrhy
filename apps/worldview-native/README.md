# @harrhy/worldview-native

Native Rust desktop viewport and Valve 220 / Fogbrush workbench built on [Rune](https://github.com/anomalyco/rune) (`GpuBackend::Wgpu`) and the shared root engine crates (`wv-core`, `wv-render`).

## Entry points

- `src/main.rs` — Rune UI shell, `WorldCompositor` (`wgpu` offscreen 3D pass + `El::effect` blit), orbit/pan/zoom/pick controls, and `--emit-smoke` CLI check.
- `../../crates/wv-core` — Pure Rust geometry, Valve 220 `.map` emission, and ray picking (native + `wasm32`).
- `../../crates/wv-render` — Shared host-agnostic `wgpu` 3D renderer (native + `wasm32`).
- `../../crates/wv-wasm` — Browser WebGPU bindings for `wv-core` + `wv-render`.

## Run & check

From the repo root:

```sh
cargo run --release -p worldview-native
cargo test -p wv-core -p wv-render -p worldview-native
cargo run --release -p worldview-native -- --snap /tmp/worldview-native.png
```
