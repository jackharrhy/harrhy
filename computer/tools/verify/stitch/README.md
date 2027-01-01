# Stitch project experiments

From `computer/` on macOS with Odin, Clang and Node installed, run

```sh
node tools/verify/stitch/run.ts
node tools/verify/spec/run.ts
```

The first command uses the same pinned Lua sources as World generators.
It runs [projection.lua](projection.lua) once during authoring. A saved
graph reopens without evaluating any script. A Lua game cartridge can
separately opt in to the [runtime library](../../../sdk/lua/README.md).

- The Lua fixture and [Workshop KV3](../../../carts/stitch/projection.kv3)
  construct the same [document](../../../shared/project/document.odin).
  The test compares the whole saved result in `projection.kv3`.
- The tests reorder a nested graph, check multiple named outputs and reopen
  ten project files. The Workshop example sends a canvas cable assignment
  to the document and writes `edited.kv3`. Both files use local node IDs.
  Two independent builds consume the same binary change. The room assignment
  register must match the recompiled graph. A scoped single-input fixture
  checks conflicting edits, a late reader, revocation and isolation.
- Inspection resolves each route against the source cart manifests. It
  prints scoped nodes, terminals and port types without loading a player.
- The second command runs the [views cart](../spec/carts/project-views.h)
  against native and Wasm sessions. Set `COMPUTER_CHROME` to repeat in Chrome.
  Inspect the traces in `target/conformance/`.

The document adapter edits a root cable, including exposed child ports. A
private child must be edited in its own scope. The live wall still uses its
authority and journal. This harness checks compositor grants and in-process
delivery. It doesn't start a network room, render sound or launch Pattern.
See the [draft contract](../../../spec/stitch.fdoc) for the broader requirements.
