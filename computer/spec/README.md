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
The Hub includes the exact rows compiled into the cart. Publication rejects
duplicate anchors, missing cases and unlinked cases. Keep the expected reply
independent of the runtime. Never generate it from a recorded trace.

Run `node tools/verify/spec/run.ts` from `computer/` with Odin, Clang,
`ar` and `wasm-ld` available. Set `COMPUTER_CHROME` to a Chrome executable
to repeat the Wasm run in a browser. Each build writes a native executable,
a Wasm cart and tab-separated traces to `target/conformance/`. Columns are
desktop index, command, expected reply and observed reply. A mismatch on
either target or between targets fails the run.

The [C cart](../tools/verify/spec/cart.c) uses the SDK command ring and the
same compositor resource event as Stitch. The test host selects each step
and supplies the current routing revision. Native links the cart against
`shared/session`. Wasm uses the browser's session exports with a separate
memory per desktop. The harness bypasses the UI, outer frame validator and
network. The two editors' reads and saves interleave on the parent, which
owns the writable document. The child grants are read-only.

The wider contract has separate implementations and verification surfaces.

| Subject                                 | Code                                                             | Current checks                                      |
| --------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------- |
| Names, bindings and document revisions  | [resource](../shared/resource), [session](../shared/session)     | Two linked carts and unit tests                     |
| Graphics commands and driver validation | [SDK](../sdk/fe_posix.h), [validator](../core/validator)         | Outside these carts                                 |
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
`target/spec/`. Only the verification package imports the draft bindings.

## Adoption

The shipping SDK still defines the runtime calls. Before adopting a draft
operation, specify its error codes, buffer rules and effects on other handles.
Exercise it from an independent cartridge on native and browser hosts.
Include denied access, stale handles, revocation and conflicting writes.
Layout checks alone cannot establish any of these behaviors.
