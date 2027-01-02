# ComputerJack programmer's manual

Start at [spec.fdoc](spec.fdoc) or read `/spec` in the Hub. Run all commands
from `computer/` after installing the [build dependencies](../README.md).

## Reading paths

- Follow a [cartridge tick](execution.fdoc) from input through command submission.
- Open a [resource](resources.fdoc), observe changes and handle loss of access.
- Trace a [service](providers.fdoc) or implement the [three-document experiment](stream.fdoc).
- Follow [admission](identity.fdoc), [ordered actions](network.fdoc) and [remote resources](remote.fdoc).
- Choose a [local audio device](devices.fdoc) independently of the project.
- Send [note signals](signals.fdoc) between processors or draw into a [surface](surfaces.fdoc).
- Trace [Stitch routes](stitch.fdoc), [the Workshop](workshop.fdoc) and [Pattern views](pattern.fdoc) back to a shared project.
- Compare the [World simulation clock and picking](games.fdoc) with the [Lua callbacks](callbacks.fdoc) available to a small program.

## Change a contract

- Define each term once with `@def[id]{...}`. Link with `@ref[id]{label}` or quote the original with `@transclude[id]`. Use descriptive names. Git records revisions.
- State observable behavior in `@require[id]{...}`. Add a [guest case](../tools/verify/spec/carts) named `id.h` or register a scoped ID and command in [checks.ts](../tools/verify/spec/checks.ts). Test the failure before changing the runtime.
- Explain a choice in [decisions.fdoc](decisions.fdoc) with `@decision[why/name]{...}` and link to its rule with `@ref`. Keep comparisons in References.
- `@enum` selects a value. `@bitflags` declares masks and generates Odin bit positions. Use `@code[c]` or `@code[odin]` for checked examples, `@code[files]` for checked paths, `@pic` for connections and `@sequence` for exchanges.

Run `node tools/spec.ts` to regenerate the Hub, palette and [C declarations](../sdk/cj.gen.h).
Run `node tools/spec.ts --check` to verify generated files, links, cases,
examples and native/wasm32 layouts. Find the PDF, Markdown, Typst, bindings
and requirement-to-check index in `target/spec/`. The index records coverage
intent. Guest runs write actual results to `target/conformance/evidence.json`.

## Compare implementations

```sh
node tools/verify/spec/checks.ts network/documents
node tools/verify/spec/checks.ts comparison/profiles
node tools/verify/spec/compare.ts --bench
```

The [C service](../tools/verify/spec/stream) needs Node and Clang. The comparison
also needs Go 1.25+ and Odin. It runs [independent cases](../tools/verify/spec/blackbox.mjs)
against a [Go implementation](../tools/verify/spec/reference) and an
[Odin adapter](../tools/verify/spec/probe) using production packages.
The [fixture protocol](../tools/verify/spec/probe/protocol.txt) defines private
operations. Only the shorter [document protocol](stream.fdoc) runs over TCP.
The timing report in `target/probe/timing.json` measures in-process request
batches. It excludes transport, rendering and guest execution.

## Measure a profile

Assign each requirement to one [profile](profiles.fdoc) with an @ref.
The generator rejects duplicate and missing assignments. The Hub and
`target/spec/profiles.json` identify the manual by source digest.
Build the desktop first as described below. From `computer/` run

```sh
node tools/verify/spec/profiles.mjs
sh tools/verify/spec/stitch/mac.sh bench
target/probe/host --cart target/desktop/play --window target/probe/display
```

The [profile runner](../tools/verify/spec/profiles.mjs) rebuilds both
hosts and the guest cases. On macOS add `--pane` to test the same
`stitch.wasm` and `orbit.wasm` on both hosts. See [Stitch composition](#stitch-composition).
The optional `--limbo` flag runs the experimental document service after
[building Infernode](../tools/verify/spec/limbo/README.md) and exporting `INFERNODE_ROOT`.
The report separates the standalone Dis service
from the combination of its resource provider and the Go Wasm host.
`target/probe/portable.json` records the same compiled Limbo editor
exercising each service. `target/probe/profiles.json` records executable
and input hashes, per-requirement outcomes and complete profiles. A
combined run compares a limited set of requirements. Other Odin or World
test runs do not contribute to that score. A missing or null report means
the run did not finish.

The Go host uses wazero with cgo disabled. The desktop experiment admits
local test fixtures only. It supplies the system library and a file grant
to stock Stitch, so its built-in panes run without the desktop catalog.
The guest uses the same validation firmware as Odin. For a window the
Go host sends committed commands to the separate SDL/Dawn display process,
which validates them again and returns input events. Closing the window
ends the session. The host has a time limit, and lacks instruction metering
for untrusted code.

[bench.mjs](../tools/verify/spec/stitch/bench.mjs) takes the play directory,
[walk](../tools/verify/spec/stitch/walk.mjs) binary, Go host, Odin harness,
display executable and output directory. The Mac script builds the latter
two. For four alternating rounds it compares all 192 RX/TX hashes, including
pointer, keyboard and viewport changes, then compares 960×600 GPU readbacks
after replaying the first 16 frames. The remaining 176 timings per round
include input encoding, guest execution and validation. They exclude
startup, hashing, file IO, presentation and readback. Wasmtime uses metered
compiled code and wazero uses its compiler. The results measure these host
configurations together. They cannot isolate language overhead.

## Run checks on macOS

Use `node tools/verify/spec/checks.ts` to list named checks. Build the desktop
before running guests. The World build replaces the catalog, so run these
groups in order. Omit `COMPUTER_CHROME` to skip Chrome.

```sh
node build.ts desktop
COMPUTER_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tools/verify/spec/run.ts
node tools/verify/resources/execution.mjs
```

For the shared wall use a fresh build, Chrome and Python. These checks use
temporary player starts and software audio. Keep the Pattern participant
and player on the same build.

```sh
COMPUTER_KEEP_STAGE=1 node build.ts native target/twins ../games/world
PATTERN_ROOM=target/twins PATTERN_OUT=target/twins sh hosts/tracker/mac/build.sh
node tools/verify/spec/checks.ts room/performances target/twins/native/player
```

```sh
for check in stitch/boundary stitch/replacement pattern/identity pattern/tracks pattern/pcm; do
  node tools/verify/spec/checks.ts "$check" || exit 1
done
node tools/verify/spec/checks.ts workshop/device target/twins/native/player
```

For physical output use a working device with `COMPUTER_AUDIO_FRAMES` unset.
The muted callback check and [private room check](../tools/verify/resources/README.md#three-machine-check)
cannot measure speaker latency.

```sh
node build.ts native target/manual-room ../games/world
for check in host/resources host/routes network/journal network/formats \
  network/documents network/admission browser/devices device/output replay/workshop
do
  node tools/verify/spec/checks.ts "$check" target/manual-room/native/player || exit 1
done
node tools/verify/spec/device/browser.mjs target/manual-room/native/play
```

The full web unit suite also uses Adder. If you built only World,
run `target/computer programs hosts/web adder` before `pnpm --dir hosts/web test`.

See the [private room check](../tools/verify/resources/README.md#three-machine-check)
for both the full wall and a transport-only run. Neither measures
speaker latency or verifies a physical MIDI keyboard.

Additional authoring, replay, signal and SDK checks use the built catalog.

```sh
node tools/verify/stitch/run.ts
node tools/verify/csg/replay.ts >target/csg.csv
node tools/build/dsp.mjs carts/tempo carts/steps carts/pocket carts/sum carts/oscilloscope
node tools/verify/rack/pocket.mjs
node tools/verify/lua/sdk.mjs
for package in sdk/odin/tests shared/composition shared/fdoc; do
  odin test "$package" -collection:computer=sdk/odin -collection:shared=shared \
    -vet -strict-style "-extra-linker-flags:-fuse-ld=/usr/bin/ld -L$PWD/target/tools" || exit 1
done
```

Run `node tools/verify/spec/adoption.ts target/desktop/play` to distinguish
shipping cartridge usage from the conformance fixtures.

## Writing a C guest

Add `guest.cj` and `host.files` to the manifest's `uses` array. Include
[`cj.h`](../sdk/cj.h). A native callback must save the previous context
with `fe_host_h old = cj_enter(host)` and restore it with `cj_enter(old)`
before returning. A Wasm instance already has a private host. Scope and
grant management stay on the host side. The same guest code works in both.

The standalone namespace provides a private `/env/scratch` document.
The host can supply a shared namespace instead. During restore, the
read-only checkpoint at `/mnt/resume/state.fgs1` expires after init.
The cart archive and streamed assets retain their existing positional I/O.
Command rings carry surfaces and PCM. The DSP packet runs independently
of display ticks. Negotiating a profile cannot subscribe to a stream.

## Stitch composition

From `computer/` with the desktop built, run the profile check. The other
commands open interactive windows one at a time. Click a ratio to change the plot.

```sh
node tools/verify/spec/profiles.mjs --pane
node tools/verify/spec/stitch/run-pane.ts target/probe/pane go --window
node tools/verify/spec/stitch/run-pane.ts target/probe/pane odin --window
```

[Orbit](../tools/verify/spec/stitch/orbit/main.c) is an ordinary Wasm child.
Stitch requests the launch and routes local pointer coordinates. The
[check](../tools/verify/spec/stitch/pane.ts) compares command streams and
960 × 600 GPU readbacks before and after a selection, tests an outside
click and rejects truncated or oversized frames. This fixture covers one
child and one shared surface. Each host must use the same modules.

For another prepared machine set `CJ_PANE_ROOT` to the directory holding
the two modules, `system.fgs1`, `host_validator.wasm` and local `go`, `odin`
and `display` executables. Include the DX12 compiler DLLs on Windows.
Run `node tools/verify/spec/checks.ts stitch/composition`.

For three paired rounds, choose a new output directory. Optionally append
a second Wasm build and a baseline Odin executable for a before/after run.

```sh
node tools/verify/spec/stitch/orbit/bench.mjs target/probe/pane target/probe/results target/probe/pane/orbit.wasm
```

`comparison.json` records 240 timed frames after 11 warmups per run.
Child time includes any pipe transfer. Submit ends at the Dawn queue
acknowledgement, before GPU completion. Node V8 and Go validate in Wasm.
The linked Odin validator checks the same commands natively. Each path
also validates at the display. The V8 inline control omits the child pipe. Only the two host runs count for
composition. The [Dis comparison](../tools/verify/spec/limbo/README.md#orbit-in-stitch)
is optional.
