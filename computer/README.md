# ComputerJack

[World](../games/world) runs on the native player and in a browser. The standalone desktop opens [Stitch](programs/stitch/README.md).
See [routing and permissions](tools/verify/resources/README.md), [audio checks](tools/verify/rack/README.md) and [tracker conversion](shared/song/README.md#compile-a-tracker-song).

See the [ComputerJack programmer's manual](spec/README.md) for cartridge interfaces, examples and conformance tests.
For design intent and known gaps, read [Stitch projects and views](STITCH.md).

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

## Native World players

The Linux builder also produces the portable inputs for all three native
targets. The `stage` output of `world` keeps the matching generated sources,
trusted cart images and DSP kernels out of the browser download. Each player
checks the room archives, compiles its own generic-CPU WasmEdge images and
rebuilds the projected DSP kernels before linking. The Nix packages use the
lossless media path with optional VPX and Opus disabled. These are World
players. The standalone desktop and signed installers have separate packaging.

```sh
nix build .#native                       # Linux x86-64
nix build .#windows                      # Windows x64 from Linux
nix build .#mac                          # requires an aarch64-darwin builder
bash tools/verify/reproduce.sh target/verified/linux native
```

The native check rebuilds the libraries, AOT cache and final player in both
clones. Linux needs its runtime closure, so the verified path is a Nix GC root.
Use `nix copy` for another Nix machine. The closure includes the Vulkan loader.
The host provides the Vulkan driver for its GPU. On non-NixOS Linux, expose
the matching vendor ICD and its dependencies to the player through a driver
wrapper or a dedicated `LD_LIBRARY_PATH`. Avoid adding the entire system
library directory, which can override the pinned runtime.
For Windows, copy the whole output
including the DLLs. The player reads the sibling `play/` directory.
Use `node tools/verify/release.ts result/play SHA256` to check delivery.
The ordinary `node build.ts native` development command rebakes locally.

Run `node tools/verify/dawn/world.ts PLAYER_DIR PLAY_SHA256 [FRAME.bgra]`
on each target using the digest from the portable build. This runs the
delivered player from an empty working directory. It checks the hardware
backend, linked Stitch carts and processors, wall faults and readback of a
960×540 Workshop frame. Pass a new file path to retain the capture. The
digest identifies the portable files only. Verify the native package through
your trusted build or distribution channel before running the player.

Windows requires a private `win-dev.tgz` from the x64 Visual Studio developer
shell with `OPENSSL_ROOT` pointing to the x64 Windows vcpkg prefix. The
current input uses MSVC 14.51.36231, SDK 10.0.26100.0, OpenSSL 3.6.3 and
Odin dev-2026-12a. Keep the archive private. Register it on the builder with
`nix-store --add-fixed sha256 win-dev.tgz`. Review and update the pin in
[the native derivation](tools/build/native.nix) when repacking.

```bat
tar.exe -czf win-dev.tgz ^
  -C "%VCToolsInstallDir%." include lib/x64 ^
  -C "%WindowsSdkDir%Include\%WindowsSDKVersion%." ucrt um shared ^
  -C "%WindowsSdkDir%Lib\%WindowsSDKVersion%." ucrt/x64 um/x64 ^
  -C "%WindowsSdkVerBinPath%x64" dxcompiler.dll dxil.dll ^
  -C "%OPENSSL_ROOT%\.." x64-windows ^
  -C "%LOCALAPPDATA%\mise\installs\odin\dev-2026-12a\vendor\sdl3" SDL3.dll SDL3.lib ^
  -C "%VCToolsRedistDir%x64\Microsoft.VC145.CRT" msvcp140.dll vcruntime140.dll vcruntime140_1.dll
```

The cross build uses Clang and LLD with that SDK. Wine runs the pinned Windows
WasmEdge compiler because it emits code for the platform it runs on.
For a [remote Mac builder](https://nix.dev/manual/nix/stable/advanced-topics/distributed-builds.html),
enable sandboxing and disable fallback on the Mac too. Verify the SSH host key
and restrict builder access to a trusted account. Check with `nix store info
--store ssh://USER@MAC`. With limited Linux disk space, send the two verified
World outputs to the Mac store first so Darwin tool dependencies stay there.

```sh
store='ssh-ng://USER@MAC?remote-program=/nix/var/nix/profiles/default/bin/nix-daemon'
nix build '.#world^out,stage' -o portable
nix copy --to "$store" portable portable-stage
nix build --store "$store" .#mac --no-link --print-out-paths
```

Use a trusted cache signature for distribution. For unsigned outputs built
locally on the trusted coordinator, `--no-check-sigs` can be scoped to that
one copy over authenticated SSH. Keep signature checking enabled globally.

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
