# Stitch projects and views

**Design intent.** One project can have many views. Opening another view of a
running project must never start another performance.

This note records the product decisions behind Stitch. The
[ComputerJack specification](spec/README.md) owns interface definitions and conformance requirements as
they are adopted. Keep the rationale and examples here. The
[desktop guide](programs/stitch/README.md) describes what ships today.

## Start at an empty computer

The Workshop computer starts with an empty workspace, Run, and the jacks
for its connected devices. The wall monitor displays a view of that computer.
Unplugging the monitor removes the picture. It leaves the computer running.

Drop a song onto the desktop. One child project appears with an audio output.
Connect it to the speakers. Drop a second song and wire both through a
crossfader. Neither drop replaces an existing score or adds the song's
internal processors to the parent canvas.

```text
Workshop
├── Song A                     Song A.audio ─┐
│   ├── Pattern                             ├─ Crossfader ─ Speakers
│   ├── Sampler                Song B.audio ─┘
│   └── Effects
├── Song B
├── Crossfader
└── Devices
    └── Speakers
```

The **tree** shows ownership and lifetime. **Cables** show typed signal flow.
Navigate into Song A to see its actual processors and connections. Expose
selected ports and controls at its boundary. Folding a project, changing
layout or closing an inspector leaves the wiring and execution intact.
The same composition rules apply to a material, a video chain or a desktop.

## One instance, several views

Pattern.app is an opinionated arrangement of reusable Stitch components. It
can open to a tracker with native menus and hide every cable. **Reveal in
Stitch** should locate the exact running instance, including a custom effect
someone inserted from another view. A Pattern pane can expose just the grid.
Both use the same editing operations and validation.

| Action                                          | Effect                                                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Open a local file                               | Create a private project using the common runtime.                                             |
| Attach to a project                             | Resolve a specific authorized instance. The same file opened twice gives two distinct targets. |
| Edit a note, change transport or unplug a cable | Submit an operation to the project owner. All attached views observe the accepted change.      |
| Scroll, select, solo a view or follow playback  | Change only that viewer's presentation.                                                        |
| Close a view or lose access                     | Detach the viewer. Never silently substitute a private player.                                 |

## What the platform provides

Borrow the distinction in Plan 9's `rio(4)` between creating a window
context and attaching to an existing one.
Give a cart a scoped namespace for its project, ports, clock and granted
devices. The host resolves those resources locally or remotely. Carts
describe their inputs, outputs and edits. Stitch handles routing, sharing,
permissions, ordered changes, undo and reattachment.

One authority owns each project's identity, membership, topology, content
and transport. A shared room may delegate execution. Native and Wasm hosts
can schedule work differently, flatten a graph or reuse buffers while
preserving the same observable behavior. Keep enough identity to trace a
running processor back to its authored node. Show the difference between
a connected cable and a signal actually flowing through it.

## What the current build does

- [World](../games/world/program/game.kv3) selects Ensemble at boot. The
  [wall](programs/stitch/rack_storage.odin) seeds a board from that template.
  The [compiler](shared/project/project.odin) expands nested definitions into
  a plan. The [authoring checks](tools/verify/stitch) resolve instance paths
  and replay root cable edits against the [project contract](spec/stitch.fdoc).
  The first drop claims the template's empty score. Later drops create a
  nested instance with fresh identities and its own internal cables. A
  simultaneous claim on the same empty score can lose and needs a retry.
  Only the first instance inherits the wall's existing speaker route.
- [Pattern's room participant](server/game/editor.odin) follows one board,
  node and generation. Attached Pattern displays the committed score and
  downstream routes without starting a private player. Opening a local file
  still builds [a local Ensemble](libstitch/bridge/ensemble.odin). Each wall
  renders the shared schedule locally. The server owns the accepted edits.
- [The Workshop test](tools/verify/network/two-songs.ts) exercises two
  identical scores, an attached editor, cable removal, late arrival and
  reconnection. [The DSP test](libstitch/bridge/twins_test.odin) checks B
  against uninterrupted playback sample by sample. Inserting an effect from
  another client and controlling transport from Pattern remain design goals.

## The test that distinguishes the two designs

1. Create two instances of the same song on a fresh wall. Route A to the
   speakers and leave B disconnected. Attach Pattern.app to A by identity.
   Verify that opening the editor leaves playback position and output level
   unchanged relative to an uninterrupted run.
2. Insert an effect inside A from another client. Reveal it from Pattern.app.
   Verify its identity and measure the effect at the output.
3. Pull A's sampler cable while the song is audible. Verify silence after
   buffers drain, an advancing transport, and the disconnected route on a
   late joiner. B's score and wiring stay untouched.
4. Reconnect from an authorized view. Verify one audible performance.
   Revoke that view's grant and reject its next edit. Close Pattern.app and
   verify that the room continues playing.

Use this scenario to check proposed interfaces for identity, lifetime,
authority, routing and observation. Specify each behavior once and test it
across hosts. When a cartridge depends on an obsolete shortcut, rebuild it
against the shared interface and retire the shortcut.
