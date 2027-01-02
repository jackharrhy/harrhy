# World rendering fixtures

Stock World boots an empty Workshop. Run the Workshop checks against that build to exercise the shipping map.

## Disposable Pit Lane

From `computer/`, choose a fresh destination for the copy. The generator adds the table, Pit Lane project and local controllers to that copy only. The controllers have no multiplayer authority. On macOS, run

```sh
node tools/verify/race/fixture.ts target/pit-world
COMPUTER_KEEP_STAGE=1 node build.ts native target/track "$PWD/target/pit-world"
sh tools/verify/race/check.sh target/track/analysis
python3 tools/verify/race/play.py target/track/native/player
```

## External scenes

These two scenes are pinned inputs for a local benchmark. Do not publish them with the game.

- Sponza comes from Marko Dabrovic, with UV and crack fixes by Kenzie Lamar. The [McGuire archive](https://casual-effects.com/data/) includes Morgan McGuire’s bump maps. The archive listing identifies the model as CC BY-NC. Keep its notice. Use the older OBJ, not the Crytek revision.
- [A Beautiful Game](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/ABeautifulGame) is by ASWF / MaterialX Project and Ed Mackey under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Use the GLB. The fixture converts UVs, scales geometry, imports normals and the metallic/roughness and base colour maps, and adds lights and a floor. Volume, transmission and the separate AO channel are omitted. The Sponza fixture imports diffuse maps and generates missing normals. Both rooms have inspection cameras and a simple ground plane.

From computer/ with the dependencies in requirements.txt installed, choose a new destination for each bake. The importer checks the input hashes before writing.

```sh
python3 tools/verify/scenes/prepare.py ../games/world /path/sponza.zip /path/chess.glb target/fixtures
node build.ts native target/fixture-release "$PWD/target/fixtures/scene"
export WORLD_RELEASE="$PWD/target/fixture-release/native"
tool="$PWD/tools/verify/scenes"
mkdir target/results && cd target/results
python3 "$tool/bench.py" matrix probe hi control >matrix.jsonl
```

WORLD_RELEASE names the directory holding player and play/game.pack. Use a fresh output directory. The matrix rotates scene order across three repetitions with 40 warmup and 100 measured frames each. Profiles and captures run separately. Control disables visibility tests, so every prop is submitted. Compare it at the same pose. It does not reproduce the old CPU culler. Probe isolates shadowing, post, sample count, viewport size and two fragment paths. Flat surfaces still pay for derivatives and coverage. Selection uses a diagnostic scene uniform and defaults off.

For a separate WebGPU check install workspace dependencies including those in hosts/web, set CHROME to a suitable Chromium executable and run `node "$tool/browser.mjs" "$WORLD_RELEASE/play" chess`. Repeat with atrium and workshop. HEADED=1 runs under a display server. The verifier selects High through the quality menu, checks the HDR render target, observes indexed indirect calls and captures the viewer. Browser canvas acquisition intervals include presentation pacing.

For a separate validation pass run `node "$tool/browser.mjs" "$WORLD_RELEASE/play" chess --verify-cull`. The script temporarily requests COPY_SRC on indirect buffers in the test browser. It checks the full board, an empty camera direction and the return to the board. The 12 ground triangles are outside the imported draw list. Never use this diagnostic for throughput.

## Receiver and indirect validation experiments

Run the lighting sweep from a clean output directory with the same WORLD_RELEASE
as the matrix. Use `python3 "$tool/lighting.py"`. It records one forward and
one reverse set of GPU timestamps and a separate unprofiled combination run.
Compare `gpu_pass scene_4x` with other GPU samples and unprofiled intervals with
other unprofiled intervals. Each invocation starts a new player. All probes use
the same Workshop view.

- `r_grain_table` accepts 0 for live noise, 1 for the standard two-page cache,
  or 2 for an additional bounded lattice table. Edges and paint remain live.
- `r_shadow_filter` accepts 0 to bypass the local comparison, 1 for the centre,
  2 for a pair, 3 for adaptive refinement or 4 for the normal four samples.
  Bypassing comparison retains shadow map production.
- `r_depth_receiver 1` draws eligible opaque room receivers into depth first.
  The prepass excludes the display, optical replay and shadow draws.
- `r_probe_flat` values 4, 5 and 6 bypass the stock finish for all receivers,
  the wall recipe and the floor recipe respectively. This changes shading.
  Treat the difference as a bound on a replacement, not an additive timing.

The browser culling check also inspects shared indirect buffers. Run
`node "$tool/counts.mjs"` to verify the generated WGSL against out-of-order
offsets, oversized counts and untouched trailing slots. The validator C check
can be run from computer/ on macOS with

```sh
clang -std=c11 -Wl,-dead_strip -Isdk tools/verify/scenes/validator.c \
  sdk/fe_posix.c sdk/fe_marshal.c sdk/fb_bom.c sdk/fb_vec.c sdk/fb_color.c \
  sdk/fb_theme.c -lm -o target/verify-depth && target/verify-depth
```

Rebuild the validator firmware from the changed SDK before rebuilding the
player or browser bundle. A stale validator rejects the mixed depth pass.

### Automatic material pages and moving receivers

The stock graph is authored in core/shaders/finish.kv3. From computer/ run
`odin run tools/field_rows` when those defaults change, then rebuild the release.
The fields build checks for stale rows. The compiler walks only reachable
nodes. It packs eligible UV noise into two RGBA pages and can substitute an
affine combination when a channel is free. An applied custom frequency may
reuse a rescaled periodic channel. Preview wires, variable coordinates,
footprint, wear and paint stay live. To compare the analytic shader on a
moving camera use `r_grain_table 0`.

With the same release and supporting libraries used for the player, run
these from computer/. Add the platform linker flags for the Bento library
when required. The three checks share temporary files in target/graph-tests.

```sh
node tools/verify/scenes/graphs.mjs "$WORLD_RELEASE/play/fields.wasm"
odin run tools/verify/scenes/fields -vet -strict-style -out:target/check-graphs "-extra-linker-flags:-L$PWD/target/tools"
node tools/verify/scenes/wgsl.mjs
```

In a fresh results directory use the variables from the fixture instructions.

```sh
python3 "$tool/motion.py" timing shots >benchmark.log
for scene in workshop atrium chess; do
  node "$tool/browser.mjs" "$WORLD_RELEASE/play" "$scene" --sweep >"web-$scene-full.log" 2>&1
done
node "$tool/browser.mjs" "$WORLD_RELEASE/play" workshop --sweep --both >web-workshop-both.log 2>&1
python3 "$tool/analyze.py"
```

The native player injects 100 look deltas at fixed ticks. The browser issues
100 pointer moves at presentation time. Its interval includes browser pacing.
The Workshop variants isolate analytic grain, automatic baking, adaptive
shadow filtering, opaque depth prepass and both optional passes. Each native
capture is separate from timing and GPU timestamp runs. errors.csv reports
absolute 8-bit RGB differences against full, percentages of pixels with any
channel over the threshold, and changes in that error on adjacent frames
67–82. The latter includes ordinary movement of the difference across the
image. Inspect the captures before attributing it to flicker.
