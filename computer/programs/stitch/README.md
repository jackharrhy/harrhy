# Stitch windows and routing

This guide covers current controls. See [Stitch projects](../../spec/stitch.fdoc) for ownership, instance identity and sharing.

Run commands from `computer/`. See [Build locally](../../README.md#build-locally) for prerequisites.

Open **Run**, type a title, ID or type, then press Return. Use **Wires**
in Tiles or Desk to show the same typed connections you see in Canvas.
Drag between matching pins to connect. Click a cable to disconnect.
Changing the layout keeps running instances and their cables.

In Canvas, scroll over the background to pan. Hold **Command** or **Ctrl**
and scroll to zoom around the pointer. **−** and **+** zoom around the
workspace centre. **0** fits the graph. The toolbar and room sockets stay put.

To open a pair on a fresh desktop, use a boot file with
`{ program = "stitch" route = "/tiles/adder,world" }` or visit
`#tiles=adder,world` in the desktop web build. Replace `tiles` with
`desk` or `canvas` for another layout. A saved profile takes precedence.

Choose **Run → Stitch** to open another desktop. Each desktop has its
own layout, focus and wires. The child sees the same personal app list,
including Stitch itself. All levels mix through the outer audio device.

To edit a shared wall from a nested World, launch the desktop with
`target/desktop/player --join /path/to/invitation`. In a loopback browser
invitation, insert `?desktop=1` immediately before `#join=`. Use **Run → World**
at any depth. The first World launch consumes the invitation. Without one,
World runs locally. Use a fresh invitation to join again.

In World, walk up to the Workshop wall and press **E**. **Escape** returns
to World. The wall uses a separate instance of Stitch on the same GPU.
The room receives its own catalog and input focus. Personal cartridges,
device permissions and profiles stay on the outer desktop.

World ships the reachable apps in its Stitch project plus the explicit
`stitch_available` entries in [game.kv3](../../../games/world/program/game.kv3).
The desktop offers the full [application list](../../carts/catalog.txt). Adding
a local application never makes it available on a shared wall.
See [optional experiments](../../experiments/README.md) and the
[desktop compatibility inventory](../../tools/verify/rack/library.md)
for optional local applications, including DOS, and verification commands.

## System resources

ComputerJack publishes read-only files under `/lib`. A cart with file
access reads them through the same VFS on a standalone host, on a Stitch
desktop or on a remote executor. Use `/mnt/font/ui.fvec`, `bold.fvec`,
`mono.fvec` and `mono-bold.fvec` for the current roles. The SDK's
`vector.load_face` and `vector.load_fonts` take caller-owned storage.
The renderer shares identical immutable Slug geometry on each device.
Instances, clipping and mutable geometry remain private.

Try these commands in the Stitch terminal, then launch a child Stitch.

```text
bind /lib/font/italic.fvec /mnt/font/ui.fvec
bind /lib/theme/bond.fgs1 /mnt/theme/active.fgs1
```

The child inherits the parent's bindings at launch. Use
`unbind /mnt/font/ui.fvec` to restore the default for subsequent launches.
The theme button selects the theme binding. Already running children keep
their own choices. The executor checks the library digest and receives the
binding names. Private files and host paths never travel with these bindings.

The build uses Node, Odin and `uv` to instantiate variable faces and bake
the outlines once into `play/system.fgs1`. To include additional weights,
set `COMPUTER_FONT_INSTANCES=inter-575,italic-675-20,mono-500` for the build.
Inter supports weights 100–900 and optical sizes 14–32. Plex Mono supports
weights 100–700. Bind a generated file such as `/lib/font/inter-575.fvec`
to a role to give new carts a specific face.

Open **Type** on the desktop or Workshop bar to adjust Inter weight, optical
size, italic and Plex Mono weight while Stitch runs. These choices belong to
the local Stitch view for the session. They leave the document, other viewers
and child carts alone. Reset restores the mounted roles.

The build stores matched quadratic masters and the source axis mappings in
`/lib/axis/inter`, `/lib/axis/italic` and `/lib/axis/mono`. A cart can read
one file and pass its bytes to `vector.variable_face`. Keep the output alive
while the face is in use. Stitch batches pointer motion once per frame and
replaces only the affected family in its existing Slug slots.

For other immutable data, set `COMPUTER_LIBRARY_FILES` to a JSON object
such as `{"lib/examples/chart":"data/chart.bin"}` at build time. A cart can
read the published name or use an alias created with
`bind /lib/examples/chart /mnt/lib/chart`. Publish only data intended for
every cart with file access.

The Spleen ROM is available at `/lib/bitmap/spleen`. The editor reads
`/lib/bitmap/unifont` on demand. Serve `play/system.pack` beside the
library with byte ranges enabled. The library pins its verified pages.

## Trusted desktop cartridges

`node build.ts desktop` produces the portable catalog and host-native builds of
Stitch, Adder, Displays, Finish and the rack instruments. Add reviewed source
directories to the desktop build, never to a saved patch or network message.
The optional starter uses locally generated sources from the supported template.
A trusted native cart can do anything the player process can do.

The installer pairs an exact portable cart SHA-256 with a local library digest.
Top-level programs, shared walls and local Stitch panes use the same loader.
A second instance gets separate library globals. Built-in carts require their
matching native receipt and library. Missing or damaged installs fail at
startup. Unrecognized portable images run in Wasmtime. A compiled DSP factory also
requires its own exact module digest and an admitted parent cart. Rebuild the desktop after changing native
code. Keep the installation and receipts writable only by trusted users.

The browser always uses Wasm. To compare the portable desktop on a native
host, put `executor = "wasm"` in the boot KV3. This applies to Stitch and
its children. Use `node tools/verify/rack/trust.ts` to exercise native,
damaged and fully portable startup in an isolated copy of the build.

## Stitch audio racks

The desktop build includes Sweep, Delay, Oscilloscope, Prism and Speakers. Each
cartridge supplies its own DSP module. The native and browser hosts both run
the patch on the Odin chip at 48 kHz, independently of redraws.

From `computer/`, open the four-panel rack with a separate local profile.

```sh
env COMPUTER_STITCH_PROFILE="$PWD/target/desktop/sweep.json" target/desktop/player --boot tools/verify/rack/sweep.kv3
```

Press **Play** in Sweep. Click anywhere in the circle to add a note, drag
a dot to move it or click one to erase it. Angle sets time and distance from
the centre sets pitch. The rings are guides. Rate and Tail control
speed and decay. Scatter preserves the note count. Clear changes to Undo.
Click the Oscilloscope plot to switch between stereo traces and the spectrum.

For a shader instead of the scope, open the Prism preset with its own profile.
Click Prism to switch between Orbit and Ridge. Drag across the picture to
change the shader controls. Both monitors pass the original audio downstream.

```sh
env COMPUTER_STITCH_PROFILE="$PWD/target/desktop/prism.json" target/desktop/player --boot tools/verify/rack/prism.kv3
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
Wasmtime, plus DXC on Windows. Use the target's GPU drivers and system runtime.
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

Open [Playground](http://127.0.0.1:8090/?profile=playground#canvas=playground),
[Sweep](http://127.0.0.1:8090/?profile=sweep#canvas=rack),
[Prism](http://127.0.0.1:8090/?profile=prism#canvas=prism) or
[the starter](http://127.0.0.1:8090/?profile=starter#canvas=vcv).
Use a new profile name for a fresh patch. Local rack profiles save wiring,
layout, Sweep points and panel controls. Device preferences stay on the host.
The browser keeps named profiles in local storage for that origin.

## Editor and live shaders

Build with `node build.ts desktop` from `computer/` and open the live canvas.

```sh
env COMPUTER_STITCH_PROFILE="$PWD/target/desktop/live.json" target/desktop/player --boot tools/verify/rack/live.kv3
```

In the browser open [Live Bento](http://127.0.0.1:8090/?profile=live#canvas=live).
The starter patch connects Sweep → Delay → Prism → Speakers. Click **Play**
on Sweep to start it. Prism also sends its image to DataMosh → CRT. The
video stays on the GPU. The violet cable connects **Editor** to one target.
Click Prism to switch between Orbit and Ridge. Drag the violet output
from Editor onto the violet input on DataMosh or CRT to edit that effect.
Each connection opens the selected program's original source on first use.
Click a cable label to unplug. Moving or unplugging restores the previous
target's stock shader and keeps your draft in Editor.

- Try changing `r-0.54` to `r-0.32` in Orbit or `y*17.0` to `y*7.0` in
  Ridge. After a short pause the new shader appears downstream. **Run**
  or Cmd/Ctrl+Enter retries immediately. A syntax error leaves the last
  working program visible. **Reset** reads the original from the cart.
- Click the filename to cycle through open documents, including a plain
  scratch buffer. Click **Text** or **Bento** to change highlighting.
  Only the linked document can update the receiver. The Stitch profile
  stores buffers, highlighting, Vim preference and cables. Edits never
  overwrite the receiver's packaged files.
- Drag or Shift+arrow to select. Cmd/Ctrl+A selects all. Use Cmd/Ctrl+C,
  X and V for the clipboard. Copy and cut require a local keyboard gesture.
  Browser permissions apply. The existing host clipboard command accepts
  up to 256 KiB. Larger selections stay available in the Vim register.
- Cmd/Ctrl+Z undoes a group of edits, Cmd/Ctrl+Shift+Z redoes it. Each
  open document owns a growing session history of changed spans. New edits
  after undo discard that document's redo branch. Reopening a saved profile
  restores text and preferences, leaving session history behind.
- Find with Cmd/Ctrl+F and use up/down to move between matches. Navigation
  uses UTF-8 grapheme boundaries. Non-ASCII glyphs use the bitmap data
  [packaged from GNU Unifont](../../sdk/odin/vector/unicode/OFL.txt). This is a
  fixed-cell renderer without bidirectional layout or contextual shaping.
- Click **Vim** for modal keys. Move with `hjkl`, `w`, `W`, `e`, `b`, `B`,
  `0`, `^`, `$`, `gg` or `G`. Search with `/bend`, Enter and `n` or `N`.
  Use `i`, `a`, `o` and Escape to edit. Try `v` or `V` to select, `2dd`,
  `3w`, `dw`, `cw`, `yy`, `p`, `x`, `J`, `D`, `C`, `u` or Ctrl+R. Use
  `:w` to retry compilation. Vim mode implements a subset of Vim.

A local cart opts in with a `bento:shader` input and packaged
`src/*.mesh.bento` files. BNT1 parameter 1 selects the one-based program
slot and defaults to the first. The host mounts just its qualified name
and source at `/mnt/pin/name` and `/mnt/pin/source` in the `bento_out` cart.
BNT1 parameter 0 publishes a ready shader revision and parameter 2 signals
a document checkpoint, including scratch edits. The FGS1 byte array stores
the active buffer first. Each record has length-prefixed text, a
length-prefixed qualified name and flags, using little-endian u32 words for
lengths and flags. Both hosts check the name before replacing the selected
program and return diagnostics at `/mnt/pin/bento`.

For the separate camera preset use `tools/verify/rack/playground.kv3` or
`#canvas=playground` with a different profile. File watching remains an
optional developer tool for unpatched programs.

The lower row contains three separate video carts. **Camera** starts on a
moving test pattern. Click its picture to request the default webcam, then
click again to release it. Amber means waiting or unavailable and red means
live. Opening a saved layout never restores a camera request. On the web
use HTTPS or localhost. Camera input targets 320 × 180 at 30 fps. The carts
exchange GPU images. Only the camera source stages pixels through the guest.

**DataMosh** uses motion from a block comparison with the previous output
to displace and blend history. Drag horizontally for feedback and vertically
for block density. **CRT** maps the same gesture to RGB spread and curvature.
Click either effect to bypass it. Drag image cables to change the order.

The player supplies elapsed seconds, aspect ratio and normalized drag X/Y
in `io.root.args`. Sample `io.albedo` at y = 0.5. Red carries the spectrum
(low to high, −80 to 0 dB), green and blue the latest stereo waveform
centered at 0.5, and alpha the peak envelope. The monitor captures 2048
stereo samples at 48 kHz. The visual cart computes the FFT at display rate
and uploads one 64-pixel row per frame. Other carts can reuse
`monitor.kernel` and `visualizer.upload` without changing Stitch.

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

See the [native execution study](../../tools/verify/rack/README.md) for timing,
live edits, voice retention and the trust boundary.

## Workshop projection

Face the Workshop display and press **E**. The [projection project](../../carts/stitch/projection.kv3)
routes the room camera through DataMosh into **Composite**. Sweep feeds
Delay, Prism, Oscilloscope and Speakers. Prism also feeds CRT. Composite
blends CRT over the camera at full size and sends one image to East throw.
Drag horizontally in Composite to set the shared layer opacity.
Click to bypass the layer. Press **Play** on Sweep and step back with
**Escape**. Look above the cabinets on the curved wall to the right.
Repatch the cyan image leads to change what the projector shows.
Click inside Sweep to add or remove points, or drag to move them.
Releasing a point sends the whole pattern to the room as one edit.
The last accepted pattern wins when two people change points together.
Playback phase stays local to each viewer.

The [cabinet to the right](../../../games/world/README.md#workshop) is the computer.
Press **E** on its jacks to change the physical camera feeds or disconnect
the projector or monitor. The white cable carries the desktop image. Removing
it ends display focus and blocks edits while the projector keeps playing.
Room actions resolve the acting player's reach and line of sight on replay.
Run `node tools/verify/network/workstation.mjs target/workshop/native/player --hardware`
with a World player build to check two visitors, the camera feed, display
focus loss and independent projector output using rendered frames.

The game declares its lenses, throw and monitor speaker in
[the World program](../../../games/world/program/entry.odin). Their positions
on the rim come from the monitor plane, lens position, throw direction and
speaker location. Set `terminal` on the project node to the room socket
name. For instance, `app = "room_camera" terminal = "West lens"` connects
one instance of the camera cart. Further room sockets of that type use
the first bound node as a template. Desk lens appears this way and
starts unplugged. Its cables follow the socket name even if the room
reorders its cameras. Opening a cart from Run leaves it unbound.
Stitch resolves this binding when the pane goes live and renews it after
a restart. Both hosts check the pane lease and pin type before routing.
The orange Monitor connection sends the mix to the speaker below the
screen. Each listener hears the pan and attenuation for their position.
Connect any cyan output directly to East throw to project just that image.
The projector has one input. For another blend, launch Composite from Run
and wire its output to an effect or another compositor. Panning leaves the
physical sockets in place. Fit, Tracker and Finish leave room for the
devices on each occupied edge.

Open **Tracker** and put a note in the pattern. Drag the cyan **Stereo out**
jack to an audio input on the canvas, including the orange **Monitor**
input on the bottom edge. Stitch creates **Tracker out** to play the score
on the audio clock. You can also use **Patch audio** on Stereo out and
patch the new pane's output through other effects. Press **Play** in the
pattern grid. The audio processor sends playhead and meter readings
back to the canvas. Everyone joining the running room sees its current notes,
controls and wiring. Stopping the room discards those edits. A new room
starts from the authored template with transport stopped.

The room camera samples the last completed color pass on this GPU. The
pass excludes the desktop and projection to avoid feeding the projector
back into itself. It has no access to a hardware camera. Both clients
receive the same room edits and run the graph on their own clocks.

To edit the patch privately, use [Run → Room projection](http://127.0.0.1:8090/?profile=projection#canvas=projection)
or the native desktop. With no room attached the camera input is dark.
Connect another image output to the main input to preview it.

```fish
env COMPUTER_STITCH_PROFILE="$PWD/target/desktop/projection.json" target/desktop/player --boot tools/verify/rack/projection.kv3
```

### Edit a shared graph

Right-click empty canvas space to choose **Wires / Subway**, **Curved**,
**Manhattan** or **Direct**. The choice only affects this view. Drag from
either end. A ring marks the compatible socket that will receive the cable
if you release now. Escape cancels the drag. To reroute an occupied input,
drop another output on it. The room validates the final connections before
publishing the edit. A late disconnect for the previous source leaves the
new source connected.

Each node declares a numeric `id` local to its project. Links use list
positions and named sockets. The [Workshop template](../../carts/stitch/projection.kv3)
routes Instrument through Prism. Picture takes an `overlay` from CRT and
combines it with the nested LensFX camera chain. Both the room and the
desktop use [one compiler](../../shared/project) to resolve these boundaries to
leaf sockets. Room terminals remain visible when folding a group.
Bake the desktop catalog before baking a game that sets `stitch_project`.
The baker reads app pin layouts from the catalog and includes the template
assignments in the room's validation data.

For new carts, declare `controls` in the flags and use
[computer:controls](../../sdk/odin/controls) to expose stable named toggles,
unit values or integers through `fe_cart_parameter`. Give all changes from
one gesture the same gesture number. Use `edit` for local changes and
`apply` for incoming intents. Applying a remote value leaves the local
edit serial alone. [Composite](../../carts/composite/main.odin) uses the video
helper and [Sweep](../../carts/sweep/main.odin) uses the panel helper. Neither
cart opens a network connection.

A control panel with a separate DSP processor can also declare
`parkable` if its checkpoint restores all editable controls. On a shared
wall the browser can stop that panel's UI worker between ticks and resume
it on demand. The port, last surface and DSP state stay live. Keep time
and audio processing in the processor. The checkpoint stays in memory.

The local desktop retains checkpoints. On the wall, Stitch predicts edits,
publishes changed fields and reconciles the room's response. Undo follows
your gestures and skips fields since changed by another author. The room
stores values and cables. Animation clocks, rendered pixels and device
permissions stay local. Opaque content such as the Sweep pattern still
uses an authored asset checkpoint.

## Hand a display pane to another executor

A personal desktop or a focused Workshop monitor can lend an Adder or
Display bench pane to another player process. Keep the
pane open. To offer a Display bench for a browser desktop served at `http://127.0.0.1:8090`, run

```fish
target/desktop/player --offer displays 4477 http://127.0.0.1:8090
```

Drag **grant.json** from the printed directory onto Stitch within a minute.
Open exactly one Display bench so the drop is unambiguous. Only share that
file with your desktop. The grant authorizes a single connection for this
origin and cartridge digest. For native, omit the origin. Drop the file
on the focused Workshop monitor or launch the personal desktop with
`--delegate PANE=GRANT_DIRECTORY`. PANE is the saved panel's zero-based
port. Use a separate offer for each connection.

Offers listen on loopback by default. To delegate over a private network,
append `--bind 192.168.2.38` with the executor's own LAN or tailnet IPv4
address. The optional browser origin still names the viewer's local site.
Both machines need the same cart build and the new protocol. Transfer
**grant.json** privately to the intended viewer. For native viewers put the
public **host.crt** alongside it. Never copy **host.key** or the entire
directory. Accept grants only from trusted peers. The executor receives
the pane's saved state and subsequent input.

Try **Run → Display bench** on the wall, then **Fit**. Wire the cyan
output to **East throw**. All viewers see the same connection. The drop
only moves the local viewer's execution. It never grants another player
access to the executor or transfers a camera, audio device or room state.

The executor uses its own approved native build or sandboxed Wasm.
The first exchange verifies an exact portable checkpoint. Each subsequent
tick returns drawing commands and the changed middle of that checkpoint
over one ordered QUIC stream. The viewer validates the reconstructed state
and commands, renders locally and retains the last committed checkpoint for
recovery. Grants stay out of saved layouts.
Only self-contained movable display carts qualify. The Workshop, devices,
file mounts and DSP graph stay with their existing owners.
