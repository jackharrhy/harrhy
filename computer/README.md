# ComputerJack

[World](../games/world) runs on the native player and in a browser. The standalone desktop opens [Stitch](programs/stitch/README.md).
See [routing and permissions](tools/verify/resources/README.md), [audio checks](tools/verify/rack/README.md) and [tracker conversion](shared/song/README.md#compile-a-tracker-song).

## Build locally

Use Node 24 or later, the repository pnpm version, Odin dev-2026-12a,
Clang and LLVM tools, CMake, Git, SDL3, OpenSSL and pkg-config. Point
`WASI_SDK_PATH` at WASI SDK 35.0 (LLVM 23.1.6), or install it under
`target/wasi-sdk`. The build prepares Dawn,
WasmEdge, picoquic, picotls, Manifold and Clipper2. Use an x64 Visual Studio
developer shell on Windows and set `OPENSSL_ROOT` and `PKG_CONFIG` if needed.
Games with recorded sounds also require ffmpeg.

From the repository root run

```sh
pnpm install --filter @harrhy/computer-host --frozen-lockfile --ignore-scripts
cd computer
COMPUTER_OPT=-o:minimal node build.ts native target/world ../games/world
target/world/native/player play --map workshop --headless --quit-after 24
node build.ts desktop
target/desktop/player --headless 16
```

Use a fresh native output directory. Each build pairs the player with its own `play/` bundle.
See [packaging and external games](hosts/native/README.md) for macOS installation, project layout and graphics settings.

## Reproduce a World release

From `computer/` in a clean Git checkout on x86-64 Linux, enable Nix flakes
and set `sandbox = true` and `sandbox-fallback = false` in nix.conf.

```sh
nix build .#world                       # result/ is the complete play directory
bash tools/verify/reproduce.sh target/verified/play
```

The [flake](flake.nix) fetches pinned tools, the frozen pnpm store, Python
wheels and [geometry sources](tools/build/geometry/sources.json) separately.
The World derivation runs the ordinary web build offline, including the SDK,
fonts, DSP, carts, room bake, shaders and TypeScript host. It checks Wasm,
cartridge hashes and every pack page before publishing. The development
shell is optional and has normal network access.

The [reproduction check](tools/verify/reproduce.sh) builds two clean clones
of HEAD. A cached result forces a rebuild. The second run requires all inputs
offline and Nix compares the complete output against the previous store
object. The script exports only after both runs succeed. Record the commit,
the Nix archive hash and the separate SHA-256 from `node tools/verify/release.ts
target/verified/play`. The latter covers sorted relative paths and bytes,
independent of file permissions, timestamps and packaging.

`nix build` without a selector still builds the standalone baker.
`nix flake check` builds both packages and runs the solid geometry tests.

On each target, run `node tools/verify/release.ts target/verified/play SHA256`
with the digest from the trusted builder. This checks delivery. It does not
authorize native code. Compile the player, AOT images, native carts and DSP
registry for that platform from the same source revision. Keep receipt checks
enabled. The normal `build.ts native` command also rebakes its own portable
files using local tools, so its release identity can differ.

After staging a cart with the native baker, run
`node tools/verify/release.ts target/verified/play SHA256 --check-stage target/stage/cart`
before linking. This checks the generated profile and every room archive
against the verified pack. A mismatch fails the check and leaves both
inputs intact. Use the same verified `play/` for AOT compilation, native
receipts and runtime.

## World map data

Edit [fmap.fschema](schemas/fmap.fschema) for light and patch cable fields.
Run `odin run tools/mapgen` from `computer/` to regenerate the Odin records and
two-way field bindings in [mapdata](engine/mapdata). Builds check for drift.
The host importer and live editor use the same decoders. The editor borrows
its index from the map arena until remount. A scalar edit can update one
fixture and its source spans. Structural edits rebuild the index.

The player reads the existing FBRA room sections, including FBL1 lights and
44-byte wires. Editable cuts can also carry source text. The CLI reads
`--options` as KV3. Native and browser sessions pass the same 56-byte CJL1
launch record to the game. Keep text parsing at the import and editing boundaries.

After building the SDK, run `node tools/verify/maps/bench.mjs` to compare
Workshop, Loft and a synthetic patch fan-out in native Odin and Wasm. Pass
the path to a staged `analysis/cart/assets/workshop.fbr` as an argument to
also time decoding and validating the baked lighting section. Rendering,
compilation and network time are excluded.

## Odin packages

Run `node build.ts docs` from `computer/` with Git 2.49+ and the tools above.
Serve with `python3 -m http.server 8764 --bind 127.0.0.1 --directory target/docs/site`.
The [local reference](http://127.0.0.1:8764/) uses [Odin’s generator](https://github.com/odin-lang/pkg.odin-lang.org)
and follows [public SDK imports](sdk/odin/exports.tsv) into their dependencies. Only public entries are supported SDK paths.
Keep [Odin comments](https://odin-lang.org/news/new-package-documentation/) next to the declaration. Describe ownership, units, errors or the original source where relevant.

### Architecture map

For a full semantic scan, run `COMPUTER_KEEP_STAGE=1 node build.ts native target/groma-build ../games/world` from `computer/` with a fresh output directory.
This keeps generated imports and Wasm inputs in `target/groma-build/analysis` outside the player. For another build, set `COMPUTER_GROMA_STAGE` to its absolute `analysis` path.
Run `COMPUTER_KEEP_STAGE=1 node tools/verify/csg/replay.ts` to retain the separate CSG test configuration.
Without these inputs Groma inventories the sources and reports which packages lack complete compiler evidence.

From the repository root run `node --test scripts/tooling/groma-odin/index.test.ts`, then `groma scan`.
Try `groma view computer/core/network/session.odin --plain` to see how the room supplies handlers and the protocol calls them.
The [scanner](../scripts/tooling/groma-odin) joins Odin syntax with compiler declarations. Groma [derives named callback links](https://github.com/MrLesk/groma.md/blob/main/docs/relationship-inference.md) on the architecture map and reports the direct package graph separately.

Run `pnpm deps:odin` from the repository root for the dependency ranking. Use `--json` for individual call sites or `--map computer/target/package-map` to export an interactive Groma map.
Each arrow summarizes one ordered pair of packages. Counts measure source locations, not runtime frequency. The ranking excludes test and verification paths, tools and the build-selected DSP provider. Add `--code` to apply that filter to the exported edges too.
Add `--focus computer/hosts/native/odin/player` to see a package alongside its callers and dependencies. If Groma cannot route the full map, the exporter retries without isolated packages and reports how many it left out.
Use `--project <new-directory>` to keep the complete generated Groma project for CLI inspection. Rebuild from source after edits. This disposable view keeps machine-generated rows out of the curated Harrhy pages.

## Verify multiplayer locally

Run `pnpm --dir hosts/web test` and `node tools/verify/network/room.mjs target/world/native/player`.
See [room checks](hosts/native/README.md#verify-multiplayer-locally) for hosted edits, invitations and revocation.
