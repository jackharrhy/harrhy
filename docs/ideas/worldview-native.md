# Worldview Native & Shared 3D Engine

Roadmap for the root Rust + `wgpu` crates (`wv-core`, `wv-render`, `wv-wasm`) and the native desktop editor (`apps/worldview-native`).

## Core Thesis

Build **one** Rust + `wgpu` 3D engine in the Harrhy monorepo that serves three hosts:

1. **Native Worldview (`apps/worldview-native`)** — a TrenchBroom-inspired desktop brush/BSP editor built on [Anomaly Rune](https://github.com/anomalyco/rune) (`GpuBackend::Wgpu`), with [Fogbrush](fogbrush.md) as a GIS/archival import mode.
2. **Standalone games** — native desktop and browser builds using the exact same `wv-core` + `wv-render` world pass without editor chrome.
3. **Web `worldview` and `world.harrhy.xyz`** — consuming `wv-wasm` over WebGPU so these crates eventually replace `packages/maps-renderer` (TypeGPU), `packages/maps-editor/src/core`, and `apps/world`’s Three.js + BSP split.

Building the TrenchBroom-style editor and shared renderer **before** full GIS reconstruction pays off immediately across `world`, web `worldview`, and future games, and gives Fogbrush a real editor to drop generated `shell.map` geometry into later.

## Crate Boundaries

```mermaid
flowchart LR
  Core["crates/wv-core\n(Pure Rust: native + wasm32)\nValve 220, brushes, BSP, raycast, collision"]
  Render["crates/wv-render\n(wgpu 30: native + wasm32)\nWorld pass + editor overlay pass"]
  Wasm["crates/wv-wasm\n(wasm-bindgen)\nWebGPU canvas host"]
  Native["apps/worldview-native\n(Rune + GpuBackend::Wgpu)\nDesktop editor + Fogbrush mode"]
  Game["Future Game Host\n(Native or WASM)\nWorld pass only"]

  Core --> Render
  Render --> Native
  Render --> Wasm
  Render --> Game
  Core --> Wasm
```

<!-- prettier-ignore -->
| Crate | Targets | Owns |
| --- | --- | --- |
| `crates/wv-core` | Native, `wasm32` | Math, half-space convex brushes, Valve 220 `.map` parser/writer, BSP parsing, hull traces, CPU ray picking, terrain prisms |
| `crates/wv-render` | Native, `wasm32` | Host-agnostic `wgpu` renderer: world pass (BSP, lightmaps, textures, skybox, dynamic meshes/sprites) + optional editor overlay pass + Rune `ViewportBlit` |
| `crates/wv-wasm` | `wasm32` | Thin `wasm-bindgen` wrapper mounting `wv-core` + `wv-render` onto an HTML `<canvas>` |
| `apps/worldview-native` | Native desktop | Rune UI shell, multi-pane viewports, tools, local `qbsp`/`vis`/`light` runner, and Fogbrush mode |

## Proven in the Initial POC

- **No SDL3 GPU needed:** Rune’s `Compositor<S>` hands out `&wgpu::Device`, `&wgpu::Queue`, `&mut wgpu::CommandEncoder`, and `El::effect` slots directly.
- **Depth buffer note:** Rune’s custom macOS `metal-backend` does not support `depth_stencil`; opting into `App::gpu_backend(GpuBackend::Wgpu)` gives full Metal 3D depth/stencil with zero CPU readback.
- **WASM parity:** `wv-core`, `wv-render`, and `wv-wasm` compile cleanly to `wasm32-unknown-unknown` (~1.5 MB uncompressed release `.wasm`).

## Roadmap (Adding the Sauce)

### 1. Multi-Pane Viewport (4-Pane View)

- Split the viewport area into **1x 3D perspective + 3x 2D orthographic (XY top, XZ front, YZ side)** panes, each rendered via its own `El::effect` slot using the same `wv-render` scene buffers.
- Shared selection highlight, grid snap (`1..256` Quake units), synchronized camera focus, and single-pane maximize toggle.

### 2. TrenchBroom-Style Brush Editing

- Replace box-only solids in `wv-core` with true **half-space plane brushes** (plane-intersection polygon winding, watertightness validation, non-zero volume checks).
- Full Valve 220 `.map` **parser** alongside the writer (round-trip existing maps and TrenchBroom files).
- Core editing tools:
  - Brush creation & box-drag extrusion
  - Face select, move, and clip plane tool
  - Vertex manipulation & edge dragging with snap-to-grid
  - Entity inspector (`classname`, key/value properties, point vs brush entities)
  - Undo/redo command stack
- WAD2/WAD3 + loose texture loading, planar Valve 220 UV projection (`[ux uy uz offset]`, scale, rotation), and texture browser panel.

### 3. BSP Rendering, Compile Loop & Play-in-Editor

- Port BSP29 / BSP2 / BSP30 / BSP38 parsing and hull traces into `wv-core`.
- Add lightmapped BSP surfaces, skyboxes, and dynamic meshes/sprites/props to `wv-render`’s world pass.
- Local compile pane driving `ericw-tools` (`qbsp`, `vis`, `light`) or `q2tool`: stream logs, parse `.pts` leak paths and render them in 3D, preserve last good build on failure.
- Instant play-in-editor mode using GoldSrc-style movement over `wv-core` hull traces (parity with `@harrhy/schmovement`).

### 4. Web & `world` Convergence

- Build a standalone browser WebGPU demo for `wv-wasm` (`wasm-bindgen` + minimal HTML canvas host) to verify interactive parity with native.
- Once `wv-render` matches `@harrhy/worldview-renderer` + dynamic entities, let web `worldview` and `apps/world` pull in `wv-wasm` and retire the parallel TypeGPU and Three.js renderers.

### 5. Fogbrush Mode

- Mount [Fogbrush](fogbrush.md) as a dedicated mode/panel inside `apps/worldview-native` for GIS terrain/footprint ingest, DAI archival floorplan anchoring, and non-destructive `shell.map` generation.
