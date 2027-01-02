# Native player

Run commands from `computer/` after [building World and Stitch](../../README.md#build-locally).

## ComputerJack on macOS

Build both targets above from the same sources. From `computer/`, package
the local World build and the receipt-checked Stitch programs together.
For a first install, build directly into Applications. For test bundles
use a fresh directory ending in `.noindex` to keep duplicates out of Spotlight.

```sh
node hosts/native/computer/macos.mjs /Applications/ComputerJack.app target/world/native
```

Before publishing the signed bundle, the packager starts every stock program
on the standalone Stitch desktop, runs the Song Deck graph and walks from
Workshop to Loft and back in one process. These headless checks use Metal
and a temporary project copy. Repeat them with
`node tools/verify/packaged.ts /Applications/ComputerJack.app`.

Open **ComputerJack.app** for Stitch. Link its executable to a directory on your PATH.

```sh
ln -s /Applications/ComputerJack.app/Contents/MacOS/ComputerJack ~/.local/bin/computerjack
computerjack --help
computerjack desktop --headless 16
computerjack play --map workshop
```

The app and command use the same executable. This local development bundle
uses ad hoc signing and points the World editor at the checkout's
`games/world` project. Set `COMPUTER_PROJECT_DIR` for a scratch copy.
Stitch starts with a fresh desktop unless you opt into a private profile
with `COMPUTER_STITCH_PROFILE`. Audio preferences are independent of the patch.

## World graphics quality

Press **Esc** to leave Stitch, then **Esc** in World to open **Quality**. Each viewer picks independently.
At 1080p, Low renders at 720p, Medium at 900p and High at 1080p. Auto adjusts the scene between Low and High using GPU timing.
HUD, input and focused desktop resolution follow the window. Use `computerjack play --map workshop --quality medium` to pin a preset.
Use `--headless --profile` to see the last scale in twelfths. `--gpu-profile` freezes the scale after warmup.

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

## External game builds

Create a ComputerJack source archive from the Harrhy root with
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
browsers and checks live revocation. See [World room access](../../../games/world/README.md#room-access)
for the local configuration.
Never expose the authority service secret to a page or put it in a URL.
