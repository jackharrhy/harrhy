# ComputerJack specification

**Working draft.** Start at [spec.fdoc](spec.fdoc). Write the observable
behavior there before choosing a host implementation. Give each declaration
one named definition. Use `@ref` to link to it or `@transclude` to repeat
it with its provenance. See [resources.fdoc](resources.fdoc).

Use descriptive headings so links survive section reordering. Git records
the revision history. Keep external comparisons in References and explain
each rule in terms a reader can test without opening another document.

## Declarations and diagrams

Use `@enum[CJ_Kind u16]` for a single choice and `@bitflags[CJ_Rights u16 CJ_Right]`
for independent rights. Write each flag as a mask, for example `Observe = 1 << 2`.
The compiler emits the C mask and the corresponding Odin bit position. The
page shows the checked Odin declaration. Fields, parameters, return types
and explicit `@ref` links in a call produce links back to the users of a type.
Each `@code[odin]` example is checked at package scope with the generated
bindings on the build host and wasm32. Use distinct names across examples.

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

For [Stitch projects](stitch.fdoc), run [the authoring experiments](../tools/verify/stitch)
to compare Lua, KV3 and a canvas edit. The views cart checks scoped route
counts. It does not exercise a room transport or an audio device.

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
