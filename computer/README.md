# Computer

Build the native player and browser from one project. World lives in
[games/world](../games/world). Its Workshop and Loft are small working examples.
The standalone desktop opens Stitch.

## Build locally

Use Node 24 or later, the repository pnpm version, Odin dev-2026-12a,
Clang and LLVM tools, CMake, Git, SDL3, OpenSSL and pkg-config. Point
`WASI_SDK_PATH` at a WASI SDK (tested with 35). The build prepares Dawn,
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

Use a new output directory per native build. The driver publishes the player
and matching play/ directory together. Both hosts read game.pack. Native
code and the Wasm module are built separately. Cached AOT images are local
build products. For subsequent builds use `target/computer native OUTPUT PROJECT`
after regenerating tools if compiler or firmware inputs changed.

## Trusted desktop cartridges

`node build.ts desktop` produces the portable catalog and host-native builds of
Stitch, Adder, Displays, Finish and the rack instruments. Add reviewed source
directories to the desktop build, never to a saved patch or network message.
The optional starter uses locally generated sources from the supported template.
A trusted native cart can do anything the player process can do.

The installer pairs an exact portable cart SHA-256 with a local library digest.
Top-level programs and standalone Stitch panes use the same loader. A second
instance gets separate library globals. A missing or mismatched library falls
back to WasmEdge AOT. A compiled DSP factory also requires its own exact module
digest and an admitted parent cart. Rebuild the desktop after changing native
code. Keep the installation and receipts writable only by trusted users.

The browser always uses Wasm. To compare the portable desktop on a native
host, put `executor = "wasm"` in the boot KV3. This applies to Stitch and
its children. Use `node tools/verify/rack/trust.ts` to exercise native,
mixed and fully portable startup in an isolated copy of the build.

## Stitch audio racks

The desktop build includes Sweep, Delay, Oscilloscope and Speakers. Each
cartridge supplies its own DSP module. The native and browser hosts both run
the patch on the Odin chip at 48 kHz, independently of redraws.

From `computer/`, open the four-panel rack with a separate local profile.

```sh
env COMPUTER_STITCH_PROFILE="$PWD/target/desktop/sweep.json" target/desktop/player --boot tools/verify/rack/sweep.kv3
```

To test the VCV Rack starter, provide the template at build time. This
requires zstd and tar. The importer handles this starter's modules and wiring
only. It does not load plugins. A regular desktop rebuild drops these extra
apps from the catalog.

```sh
env COMPUTER_VCV="$HOME/repos/contrib/Rack/template.vcv" node build.ts desktop
env COMPUTER_STITCH_PROFILE="$PWD/target/desktop/starter.json" target/desktop/player --boot tools/verify/rack/starter.kv3
```

For a Linux or Windows standalone folder, run the following on the target
machine after building the desktop. Choose a destination that does not exist.

```sh
node hosts/native/computer/package.mjs target/ComputerDesktop
cd target/ComputerDesktop
./player --boot sweep.kv3
```

On Windows run `./player.exe`. The export checks the current catalog against
the portable images, receipts and native libraries. It includes SDL3 and
WasmEdge, plus DXC on Windows. Use the target's GPU drivers and system runtime.
Keep this folder private. The optional VCV starter build includes
`starter.kv3`. To exercise real audio without opening a window, run
`./player --boot starter.kv3 --headless 30 --test-playback 256`. This plays
a quiet chord on the default device and changes a cable 24 times. A normal
headless boot remains silent.

For Chrome, serve the built desktop on loopback with the isolation headers
used by the verification scripts.

```sh
node --input-type=module -e 'import {serve} from "./hosts/web/scripts/serve.ts"; import {createServer} from "node:http"; createServer(serve("target/desktop/play")).listen(8090,"127.0.0.1")'
```

Open [Sweep](http://127.0.0.1:8090/?profile=sweep#canvas=rack) or
[the starter](http://127.0.0.1:8090/?profile=starter#canvas=vcv).
Use a new profile name for a fresh patch. Local rack profiles save wiring,
layout and audio panel controls. Device preferences stay on the host.
The browser keeps named profiles in local storage for that origin.

With the starter built and Chrome installed, run the following from
`computer/`. The first test rewires a cable, reloads Chrome and compares the
native player's saved document. The second records inputs and audio for
the native benchmark. The following steps build and compare both loaders.

```sh
node tools/verify/rack/roundtrip.mjs
node tools/verify/rack/browser.mjs target/desktop/play --vcv --matched
node tools/verify/rack/build-native.ts
target/rack/compare linked
target/rack/compare production
```

See the [native execution study](tools/verify/rack/README.md) for timing,
live edits, voice retention and the trust boundary.

## Compile a tracker song

From `computer/`, run the offline converter on a local Renoise or FastTracker
module. Choose a new destination for each run. The tool refuses to overwrite.
These macOS commands select the system linker for newer Xcode SDKs. Omit the
`-extra-linker-flags` argument on Linux and Windows.

```sh
odin run tools/song -extra-linker-flags:-fuse-ld=/usr/bin/ld -- input.xrns target/reference.fsng
odin run tools/song -extra-linker-flags:-fuse-ld=/usr/bin/ld -- input.xm target/compact.fsng --compact
odin test core/media -extra-linker-flags:-fuse-ld=/usr/bin/ld
```

Both readers produce one FBS1 song with sequence data, instruments, supported
effects and a shared sample bank. The default stores decoded samples as PCM16.
Use `--compact` to allow BRR and µ-law compression. The compiler prints bank
sizes and codec counts. Keep the source project for editing. The converter
supports a subset of tracker features and the separate Stitch pattern card
cannot load these song files directly.

## Game contract

Pass a project directory with game.fproj, program/game.kv3, Odin sources
and data/. Maps live in data/maps/NAME/map.fmap. Project board declarations
select files in data/boards. Their firmware comes from COMPUTER_FIRMWARE_DIR.
A project owns all recordings and sound events. A silent project needs no
bank. The runtime provides a mixer and an optional sample callback.

The Odin collections are `computer` for the public SDK, `shared` for reusable
packages and `engine` for the simulation. Run `node build.ts tools` to
generate the SDK archive and baker. The shared libraries in this checkout
are still required for linked native builds.

## Verify multiplayer locally

```sh
pnpm --dir hosts/web test
node tools/verify/network/room.mjs target/world/native/player
node tools/verify/network/hosted.mjs target/world/native/player
node tools/verify/network/document.mjs target/world/native/player
cd ../apps/hub
node --import remix/node-tsx --test __tests__/computer.test.ts
node --import remix/node-tsx __tests__/world-smoke.ts ../../computer/target/world/native/player
```

The last check requires Hub dependencies and Chrome. It starts temporary
loopback authorities, runs the Hub routes over local HTTPS and sends a synthetic
microphone through the browser voice path. The browser uses WebTransport.
Gameplay goes directly to the room authority. Only the local Hub development
hosts are registered. The test signs two local accounts into Harrhy, requests
an invitation, accepts it and saves a brush to a scratch copy of the map.
It verifies a native visitor renders the same revision alongside both
browsers and checks live revocation. See [World room access](../games/world/README.md#room-access)
for the local configuration.
Never expose the authority service secret to a page or put it in a URL.

## External game builds

Create a Computer source archive from the Harrhy root with
`git archive -o computer.tar HEAD computer`. Extract it outside the repository.
It includes the engine and its tools, with no World project or repository
history. Git fills in REVISION. The check compares versions only. Obtain
archives from a trusted build and verify their provenance separately.

Run `node build.ts tools` inside the extracted computer directory for the
baker and SDK. Provide the usual toolchain and WASI SDK. A full native or
browser build also needs the dependencies in hosts/web and the platform
libraries described above. The source archive requires dependency downloads
or a prepared cache. An external project can run the version check from
any directory with `node /path/to/computer/tools/build/verify-sdk.mjs /path/to/computer.rev`.
