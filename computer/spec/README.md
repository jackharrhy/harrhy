# ComputerJack programmer's manual

**Working draft.** Start at [spec.fdoc](spec.fdoc). Write the observable
behavior there before choosing a host implementation. Give each declaration
one named definition. Use `@ref` to link to it or `@transclude` to repeat
it with its provenance. See [resources.fdoc](resources.fdoc).

Use descriptive headings so links survive section reordering. Git records
the revision history. Keep external comparisons in References and explain
each rule in terms a reader can test without opening another document.

## Reading paths

- Follow a [cartridge tick](execution.fdoc) from input through command submission.
- Open a [resource](resources.fdoc), observe changes and handle loss of access.
- Trace a [service](providers.fdoc) or implement the [three-document experiment](stream.fdoc).
- Follow [admission](identity.fdoc), [ordered actions](network.fdoc) and [remote resources](remote.fdoc).
- Choose a [local audio device](devices.fdoc) independently of the project.
- Send [note signals](signals.fdoc) between processors or draw into a [surface](surfaces.fdoc).
- Trace [Stitch routes](stitch.fdoc), [the Workshop](workshop.fdoc) and [Pattern views](pattern.fdoc) back to a shared project.
- Compare the [World simulation clock and picking](games.fdoc) with the [Lua callbacks](callbacks.fdoc) available to a small program.

## Declarations and diagrams

Use `@enum[CJ_Kind u16]` for a single choice and `@bitflags[CJ_Rights u16 CJ_Right]`
for independent rights. Write each flag as a mask, for example `Observe = 1 << 2`.
The compiler emits the C mask and the corresponding Odin bit position. The
page shows the checked Odin declaration. Fields, parameters, return types
and explicit `@ref` links in a call produce links back to the users of a type.
Each `@code[odin]` example is checked at package scope with the generated
bindings on the build host and wasm32. Use distinct names across examples.
Clang checks the syntax of `@code[c]` examples on both targets. List source
paths relative to `computer/` in `@code[files]` so the build catches missing
files. The Lua SDK test executes the indicator example from the manual.

Use `@pic` for connections and `@sequence` for exchanges in time order. A
repeated name denotes one participant. Put one message on each line and
use a dashed arrow for a reply.

```text
@sequence[An editor opens a document for reading.]{
Editor -> Host : Open for reading
Host --> Editor : Handle A
}
```

The compiler emits Mermaid for Markdown and the Hub, and draws the same
messages in the PDF. The Hub renders SVG at build time.

## Conformance

Write a testable rule as `@require[revocation]{...}`. Its name is both an
`@ref` target and the stem of a [cart case file](../tools/verify/spec/carts).
The Hub includes the C source that runs in the guest. Publication rejects
duplicate anchors, missing cases and unlinked cases. Each cart asserts its
own expected results. The runner independently checks command payloads.

For a rule outside the guest, use a scoped name such as
`@require[network/documents]{...}`. Register the command and source in
[checks.ts](../tools/verify/spec/checks.ts). Run it without arguments to
list the names. Publication checks the links. Run the checks separately.
The build writes the rule, section, file, line and associated check to
`target/spec/requirements.json`. A link records what to run. Only a
successful guest run writes `target/conformance/evidence.json`, with
the hosts exercised, step counts, imports and service calls for each cart.
The document cases also run against a separate [test provider](../tools/verify/spec/documents.ts)
that implements grants using object references and never reuses open numbers.
Run `node tools/verify/spec/adoption.ts target/desktop/play` for the
separate inventory of declarations, imports and observed shipping cart calls.

### Try the smallest service

With Node and Clang, run this from `computer/`.

```sh
node tools/verify/spec/checks.ts network/documents
```

The [C service](../tools/verify/spec/stream/service.c) and
[Node client](../tools/verify/spec/stream/client.mjs) share no headers or
runtime. One writer saves notes while another open observes the revision.
Both private pipes and a loopback TCP adapter carry the same bytes.
This experiment does not connect to a World room.

To check your own implementation, copy just `client.mjs` and run
`node client.mjs ./my-service`. The executable reads standard input,
writes replies to standard output and exits successfully on end of
stream or invalid framing. Keep diagnostics on standard error.

### Run the guest carts

Build the desktop first to produce the baker, validator, WasmEdge runtime
and Delay module. Install Clang, Odin, pkg-config and libvpx. Run the
following from `computer/` on macOS.

```sh
node build.ts desktop
COMPUTER_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tools/verify/spec/run.ts
node tools/verify/resources/execution.mjs
```

Run these in order. The desktop build replaces the shared catalog and native
libraries. The standalone runner builds the [C guest](../tools/verify/spec/cart.c)
with the normal baker and links the same source into the trusted native host.
Both linked and WasmEdge AOT guests enter through `wasm.boot` and `wasm.step`.
Node and Chrome instantiate the packaged guest, browser validator and session
in separate memories. Omit `COMPUTER_CHROME` for Node alone on the web side.

The TSV files in `target/conformance/` record tick, actor, charged service
calls and command bytes in hexadecimal. The fixtures bind a document to
independent scopes. They never grant compositor access. The test for
executor replacement interleaves two writers locally. The last command
above runs a separate mixed native and browser Workshop with real QUIC
grants, executor loss and local resumption.

### Two performances in the Workshop

On macOS, build the wall and its matching Pattern participant together.
The test uses Python to generate a non-musical XM fixture. Chrome runs
the actual mixer into a silent sink. Set `COMPUTER_WORKSTATION_CAPTURE`
to a file prefix to keep screenshots and the participant's topology log.

```sh
COMPUTER_KEEP_STAGE=1 node build.ts native target/twins ../games/world
PATTERN_ROOM=target/twins PATTERN_OUT=target/twins sh hosts/tracker/mac/build.sh
node tools/verify/spec/checks.ts room/performances target/twins/native/player
```

Run these checks after building the participant. The bridge tests cover
`pattern/view`, `pattern/tracks` and `pattern/performance` in a single run.

```sh
for check in stitch/boundary stitch/replacement pattern/identity pattern/tracks pattern/pcm; do
  node tools/verify/spec/checks.ts "$check" || exit 1
done
node tools/verify/spec/checks.ts workshop/device target/twins/native/player
```

Both room checks use the stock Workshop with temporary player starts near
the equipment. The device check moves a camera card and watches the feed
as a native player pulls and reconnects the physical cord.

The two-song check starts empty, places Monitor from Run and connects
only the first project. It pulls the Samples cable, pans inside that
project and checks the late viewer's playback cursors. The other viewer
moves Monitor, opens the same song by number and inserts a Delay. The
test compares Pattern's committed route and control values, tries a stale
replacement, revokes the editor and attaches a fresh one. After clearing
the board it verifies an empty late join, an AY-only import and rejection
of an unsupported chip assignment. The count-only inspection case runs
separately in the `project-views` guest.

The separate
[offline test](../libstitch/bridge/twins_test.odin) compares each
processor's samples with a continuously running reference.

### Check services and devices

Use a fresh output directory for the native build. Run the hardware
probe on a Mac with a working output and no `COMPUTER_AUDIO_FRAMES`
override. It checks a muted impulse at the callback. The browser device
suite simulates hot-plug and MIDI events. The separate browser probe
compares the reported sample rate with a live, silent AudioContext.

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

For [Stitch projects](stitch.fdoc), run [the authoring experiments](../tools/verify/stitch)
to compare Lua, KV3 and a canvas edit. The views cart checks scoped route
counts and verifies that a stale edit leaves the accepted route intact.
It does not exercise a room transport or an audio device.

Run the chapter checks after building the desktop and the World catalog.
The replay uses the Workshop bake and checks picking without a renderer.
The signal tests process samples in memory. Each linked cart covers only
its named requirement.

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

| Subject                                 | Code                                                             | Current checks                                      |
| --------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------- |
| Names, bindings and document revisions  | [resource](../shared/resource), [session](../shared/session)     | Guest files, revocation and concurrent edits        |
| Graphics commands and driver validation | [SDK](../sdk/fe_posix.h), [validator](../core/validator)         | Native Dawn and Chrome WebGPU readback              |
| Audio timing and processor state        | [signal](../sdk/odin/signal/kernel.odin), [chip](../shared/chip) | [Rack tests](../tools/verify/rack)                  |
| Media profiles and delivery             | [relay](../shared/relay), [web media](../hosts/web/src/media.ts) | [Media checks](../tools/verify/resources/README.md) |
| Delegation and room authority           | [network](../core/network), [server](../server/game)             | [Network checks](../tools/verify/network)           |

The core owns names, rights, lifetime and negotiation. Libraries own conveniences
such as widgets. [Stitch](../STITCH.md) owns project identity and views. World
connects those projects to people and physical devices. A useful test of this
boundary is opening Pattern on a running Workshop composition. A second view
must leave the audio stream and transport uninterrupted.

## Build and review

After installing the repository dependencies and [ComputerJack tools](../README.md),
run these commands from `computer/`.

```sh
node tools/spec.ts
node tools/spec.ts --check
```

The first command updates the Hub's generated document and FBT1 palette.
The second regenerates in `target/spec/` and fails if the checked-in copies
have drifted. Both compile the theme exporter from the SDK sources, check
the generated C11 and Odin layouts for the host and wasm32, and compare
the handle layout and rights bits with [the live namespace](../shared/resource/namespace.odin).

Read the result at `/spec` on the local Computer host. The same build writes
`spec.pdf`, `spec.typ`, `spec.md`, `computer.h` and `control.odin` under
`target/spec/`. The generator also checks in
[`sdk/cj.gen.h`](../sdk/cj.gen.h). Never edit that header by hand.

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
