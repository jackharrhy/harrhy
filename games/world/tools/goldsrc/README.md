# Preview a GoldSrc map in World

Use a standard BSP30 map with at least one player start. Supply any WAD3 files
needed for its visible surfaces. Embedded textures take priority, followed by
the archives in argument order. Paths inside the BSP are diagnostic only.

With Node 24+, pnpm and ffmpeg installed, run from the repository root

```sh
pnpm install --filter harrhy --filter @harrhy/worldview-renderer --frozen-lockfile --ignore-scripts
pnpm --filter @harrhy/worldview-renderer build
node --test games/world/tools/goldsrc/*.test.ts
mkdir -p computer/target
node games/world/tools/goldsrc/import.ts /path/my.bsp computer/target/my-room /path/custom.wad
```

Use a fresh output directory each time. The tool creates a local copy of the
World project with a new map named `goldsrc`. Check `goldsrc.json` for counts,
skipped surfaces, texture sources and parser warnings. With the
[native build prerequisites](../../../../computer/README.md#build-locally) installed, run

```sh
pnpm install --filter @harrhy/computer-host --frozen-lockfile --ignore-scripts
cd computer
COMPUTER_OPT=-o:minimal node build.ts native target/my-preview target/my-room
target/my-preview/native/player play --map goldsrc
```

The converter uses Worldview's BSP and WAD readers. One metre is 32 map units.
It writes static geometry, diffuse textures with mask alpha, player starts and
World lights. Point lights and spotlights become ordinary shadow-casting lamps.
The environment light sets the sun. Brightness conversion is approximate.
Native and browser players both use the World game and its standard effects.
To select the same map in a standalone web bundle, serve `boot.json` with
`"start_map": "goldsrc"` and support byte ranges on `game.pack`.
Solid architecture uses triangle contacts, so invisible clip brushes, ladders
and the original player hulls will behave differently. Light styles, sprite
glare, baked BSP lighting, skyboxes, water, moving brushes, entity rotations,
MDL props and game logic aren't imported.

## Compare original lightmaps

This offline comparison tool draws BSP lightmaps with a Bento mesh shader
through the WebGPU child presenter. It is separate from gameplay and bypasses
World's lighting and post-processing. No map files are included here.

Install the ComputerJack host dependencies, build the Worldview package as above
and have Chrome and the native ComputerJack shader library available. From
`computer/` on macOS, with the library in `target/tools`, run

```sh
viewer=../games/world/tools/goldsrc/viewer
odin run "$viewer" -out:target/gs-shader "-extra-linker-flags:-L$PWD/target/tools -fuse-ld=/usr/bin/ld" > target/gs.wgsl
node "$viewer/capture.mjs" target/gs.wgsl "$viewer/hns_blackmesa.json" \
  target/hns-views /path/hns_blackmesa.bsp /path/to/required/*.wad
```

Use `de_acidtab.json` with its corresponding map and archives for the other
camera set. Each JSON object maps view names to BSP eye positions in map
units, yaw and pitch in radians, and vertical field of view in degrees.
The script captures ComputerJack and neutral diffuse lightmaps at 2560 × 1440
with lightstyles at time zero. Supply local SPR files alongside the WADs.
Acidtab uses `blueflare1.spr`, `flare1.spr` and `glow01.spr`. The capture
manifest lists missing glows, brush draws, triangle counts and BSP leaves.

- The default uses ComputerJack's bright 2× lightmaps. `--xash-lighting`
  approximates Xash3D's default non-VBO OpenGL palette and overbright blend.
- The camera leaf selects the world marksurfaces. Brush boxes are tested
  against the visible leaves. Missing visibility and `--no-pvs` draw everything.
- Mode 3 single-frame view-parallel sprites use distance falloff and static
  world occlusion. Lightmap-only captures omit glows. Animated sprites, sky,
  water, moving entities and game rules are outside this preview.
