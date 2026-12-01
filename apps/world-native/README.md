# world-native

Standalone native desktop binary for **World**, built on [Rune](https://github.com/anomalyco/rune) (`GpuBackend::Wgpu`) and the shared engine crates (`wv-core`, `wv-render`).

Bundles `hall.bsp` (Pool Hall), `surf.bsp` (Surf Arena), and `systems-garden.bsp` (Systems Garden) with GoldSrc textured + lightmapped rendering, Hull 1 BSP collision, and `schmovement` (bhop / surf / air-strafe).

## Controls

- **WASD**: Move / air-strafe
- **Space**: Jump (auto-bhop in Surf mode)
- **Mouse drag** (or **Arrow keys**): Look around
- **1 / 2 / 3**: Switch between Pool Hall, Surf Arena, and Systems Garden
- **B**: Toggle Surf (`air_accelerate = 100`, auto-bhop) vs Stock (`air_accelerate = 10`)
- **N**: Toggle Noclip fly
- **R**: Respawn at `info_player_start`
- **Cmd+Q**: Quit

## Run

```sh
cargo run --release -p world-native
cargo run --release -p world-native -- --snap /tmp/world-native-hall.png
```
