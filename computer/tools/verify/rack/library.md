# Stitch application compatibility

For named connections, nested grants and live executor recovery, see
[Stitch resources](../resources/README.md).

The desktop publisher uses the ordered [stock list](../../../carts/catalog.txt)
plus World and Stitch. Its indices are local to a running compositor. A World pane
receives the same smaller catalog as a direct Workshop session.
The player resolves each entry against the verified image in the outer
catalog. A pane's existing inputs keep their indices. The next input
samples the inner desktop, followed by its projector outputs.
Native desktops load separate instances through the same local receipt
checks as the outer panes. Browser desktops run the portable programs.
Run opens the same verified compositor image at each level. Its catalog
is reused by reference so the manifest stays finite. A child has fresh
pane leases and local state. The outer host owns the device, preferences
and one-use room invitation. Shared Workshop walls keep the authority's
project catalog. They never receive private apps or the invitation.

The prebuild reads the game's `stitch_project`, follows reachable nested
groups, adds `stitch_available` and selects apps in stock order. Optional
nodes need another required use or an explicit availability entry.
Unreachable groups contribute nothing. The baker validates the resulting
graph against actual cart schemas and emits `workspace.txt`. The native
player embeds the published images verified against the browser manifest.
Run `target/computer catalog ../games/world` to inspect the selection.

The mixer translates each desktop's ports to device-wide leases and routes
monitor data back to the originating pane. Closing or pausing a parent
removes that subtree from the mix. Wall distance affects its own sinks.
An invited World uses the normal room client, ordered edits and acknowledgements.
An uninvited World is a local preview.

## Local library

From `computer/`, build the desktop and pass explicit portable cartridges
whose filenames match their application IDs.

```sh
node build.ts desktop
node tools/build/library.mjs /path/to/msdos.wasm
```

Use the final output directory printed by the command as `$DIR`.
The command creates a separate installation under `target/`. Extra
cartridges run in Wasm. The regular publisher never scans that directory.
Keep the generated directory local, including its browser files.

```sh
printf '%s\n' '{ program = "stitch" route = "/tiles/msdos,world" }' > "$DIR/pair.kv3"
"$DIR/player" --boot "$DIR/pair.kv3"
```

## Historical coverage

The 32 application IDs in the archived browser catalog at JJ revision
`19a3d1134` break down as follows. A launch check covers boot and presentation.
Assets, services, input and game completion need separate checks.

| Count | Coverage                                                                          | Application IDs                                                                                      |
| ----- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 3     | Present in the current stock library                                              | `adder`, `displays`, `finish`                                                                        |
| 1     | Input to the desktop material project                                             | `pigment`                                                                                            |
| 4     | [Optional examples](../../../experiments/README.md)                               | `calm_field`, `sunset_dusk`, `orbit_lab`, `disc_lab`                                                 |
| 10    | Optional local launch checks                                                      | `bench`, `coating`, `docs`, `globe`, `harbour`, `one_million`, `probe`, `radio`, `slab`, `unplugged` |
| 8     | Optional raylib launch checks                                                     | `rl_ball`, `rl_bezier`, `rl_cube`, `rl_eyes`, `rl_keys`, `rl_palette`, `rl_pendulum`, `rl_starfield` |
| 3     | Optional SFML launch checks                                                       | `sf_island`, `sf_sound`, `sf_tennis`                                                                 |
| 1     | Initialization failed without external game data                                  | `puredoom`                                                                                           |
| 1     | Run now launches applications. The old Files browser and registry remain separate | `run`                                                                                                |
| 1     | Internal remote display receiver                                                  | `scanout`                                                                                            |

The private MS-DOS 4.00 cartridge booted alongside World and accepted
`dir` and `ver`. It was outside the archived browser catalog.
9front and Ladybird used external producers. TempleOS used a separate
runtime. None of those environments ship with the desktop.

## Reproduce

```sh
node tools/verify/rack/desktop.mjs target/desktop/play
node tools/verify/rack/desktop.mjs "$DIR/play" target/rack/local
COMPUTER_CAPTURE_BGRA="$DIR/pair.bgra" "$DIR/player" --headless 85 --boot "$DIR/pair.kv3"
node tools/verify/rack/trust.ts
node tools/verify/rack/browser.mjs target/desktop/play --projection
```

The browser check uses a fresh profile per layout, connects Prism to CRT,
checks leases and wires across layout changes, and opens the last catalog
entry through Run. It walks into the room, focuses the inner wall and
closes World while checking that the other pane survives. With DOS present
it also routes DOS into CRT and opens World beside them.
The desktop test also opens Stitch from Run inside Stitch, checks nested
audio at the browser output and verifies teardown. For native PCM and
two-way edits, build the following probe after the stock desktop and a
matching World server build. Substitute your World player path as needed.

```sh
node hosts/native/computer/build.mjs --verify-compositor $(sed 's,^,carts/,' carts/catalog.txt)
target/desktop/verify-compositor tools/verify/rack/recursive.kv3 target/nested.bgra
node tools/verify/network/workstation.mjs target/workshop/native/player --browser --recursive
```

Both peers open World in an inner desktop and focus the Workshop wall.
The native peer changes Composite and waits for an acknowledgement.
Chrome observes that edit and reverses it. The native probe must see
the reversal before exiting. Set `COMPUTER_WORKSTATION_CAPTURE` to an
existing absolute directory to retain the frames. The test uses separate
clients on one machine and does not measure speaker playback.
