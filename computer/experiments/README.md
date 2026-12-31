# Optional ComputerJack experiments

Run these commands from `computer/`. The product build and standard tests
do not build the ports, scan this directory or require a historical checkout.

```sh
node build.ts desktop
node experiments/build.mjs examples
```

The last line is a new local desktop under `target/local-desktop-*/`.
Run its player directly. To test the extra apps, pass that directory to
`node experiments/verify.mjs`. It verifies the unchanged World catalog,
boots each extra app in native Stitch and checks presentation in Chrome.
Screenshots go to `target/experiments/proof/`.

## Historical ports

```sh
export COMPUTER_ARCHIVE="$HOME/repos/personal/footbag/main"
node experiments/build.mjs all
```

Choose `raylib`, `sfml` or `blendo` in place of `all` for a single suite.
The local JJ store must contain commit
`19a3d11343c5d151c21434449185c2951c0bb347`. The build exports inputs
from that revision to a temporary directory and overlays the maintained
sources here. It leaves the archive checkout untouched.

| Suite    | Inputs and coverage                                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Examples | Four small C programs built by the current baker. Pigment stays on the desktop because the Materials project uses it.                                                  |
| Raylib   | Eight Odin examples and the compatibility adapter in `ports/sdk/raylib`.                                                                                               |
| SFML     | Three C++ examples and the compatibility adapter in `ports/sdk/sfml`. Uses `WASI_SDK_PATH` or `target/wasi-sdk`.                                                       |
| Blendo   | Boots the board in `blendo/presets` with the historical firmware and test ROM on ComputerJack's Odin simulator. Checks ROM reads, CRT and DAC commands over 120 ticks. |

Raylib and SFML need the archived compiler at
`$COMPUTER_ARCHIVE/target/release/footbag` or `COMPUTER_ARCHIVE_CC`.
Their original profiles, third-party headers, fonts, example media and
SDK stay outside the current compiler and release. Custom adapter changes
belong in `ports/sdk` and cart changes in `ports/carts`. All resulting
extras are portable Wasm. Never distribute these local bundles as World.

Blendo uses the locally compiled WasmEdge AOT image. The historical
repository contains the chip binary and test ROM. Neither is included here.
The separate [KMQuake2 port](ports/carts/kmquake2/README.md) is preserved
as source for a private build. It requires an owner-supplied game checkout
and data and is excluded even from `all`. Its campaigns are outside the
board test. DOS and other external images remain optional inputs to
[the local library builder](../tools/verify/rack/library.md).
