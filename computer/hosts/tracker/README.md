# Pattern

Pattern is an experimental document app for Stitch scores. The Mac window uses AppKit with a Swift grid view and an AVAudioSourceNode. The toolbar, inspector, device and file menus belong to the host. The grid's cell geometry, paint commands, hit testing and edits come from [the Pattern SDK](../../sdk/odin/pattern/surface.odin). The wall uses the same grid for XM and the Tracker tab of chip scores.

Run commands from `computer/`. Use the repository's Odin compiler and Xcode on macOS.

```sh
sh hosts/tracker/mac/build.sh
open target/pattern/Pattern.app
sh hosts/tracker/check.sh
```

Open a FastTracker II XM 1.04 file or the generated `Levels.pat1`. File → New makes a chip score. Use the arrow keys to move and Tab to change fields. The lower two keyboard rows starting on Z enter pitches. Return enters a note off. Delete clears a field. Double-click or press + to advance a value. Space toggles playback. Command-Z undoes and Command-S writes the current document.

In XM mode, enter two hex digits for the instrument, volume byte or effect argument. Effect codes take one digit or letter. Click an order to cue it, click a channel trace to mute and Option-click to solo. The lower panel shows stereo output and spectrum, a sample with its loop and volume envelope, or the active graph. Instrument envelopes are read-only for XM. PAT1 retains its editable volume macros.

## What runs

[libstitch](../../libstitch/graph.odin) compiles the sampled or chip project and resolves typed signal pins into the existing shared chip scheduler. The app links trusted kernels. Documents can supply data only. The [binding table](../../libstitch/bridge/ensemble.odin) selects which kernels are available and the default control values. Changing the cart defaults or the Ensemble wiring warrants rerunning the browser comparison.

The [C interface](../../libstitch/stitch.h) owns a project per document. Publish and edit on one thread. Pull stereo floats at 48 kHz from one consumer. Stop and drain callbacks before rewinding or closing. XM documents retain the original bytes and index physical patterns. Saving a cell repacks only its pattern. All orders using that pattern hear the change. Unknown effects survive the edit. AppKit keeps changed byte ranges for undo. The document thread prepares sparse playback tables. The renderer swaps them on row boundaries without moving the active sample bank. The native sampled graph follows the Samples pin through the actual patch and skips inactive chip branches.

### XM checks

The route check in `check-xm.sh` opens the full Ensemble, pulls audio, removes
the Samples cable and reconnects it. With a test module audible in both outer
windows, the middle window must be silent after the transition fade. Use a
module with sound in the first and sixth seconds for this regression check.

Use your own module and a local libopenmpt shared library. The long regression test expects E1M777's sequence and restart. The small reference fixture runs alongside it.

```sh
sh hosts/tracker/check-xm.sh /path/to/E1M777.xm /path/to/libopenmpt.dylib
odin test shared/composition -vet -strict-style
```

On E1M777 with libopenmpt 0.8.11 at 48 kHz, linear interpolation and ramping disabled, the first pass lasted 11,019,112 frames. All 4,437 row starts agreed to the frame, 8,326 notes started and none dropped. Waveform cosine improved from 0.9153 to 0.9679. The row energy cosine was 0.9991. Overall gain and some sample values still differ. The comparison covers one module and a timing fixture. Panning envelopes, auto-vibrato and some effects are skipped. Amiga periods use an approximation. Stereo and compressed XM samples are unsupported.

### E1M777 graph timings

The [benchmark](../../libstitch/tests/xm.c) alternates which graph renders first, compares all 11,019,136 frames including the restart at order 43, and then measures edits. Full uses the 12-node graph with the reference mixer. Live uses the four active nodes and block mixing, including channel taps. PCM was identical between the two paths per machine. Figures below are medians of three runs, in microseconds per 128 frames, after 512 warmup pulls. Each run timed 85,575 pulls per path.

| Host    | Full p50 | Live p50 | Live p99 | Edit p50 | Live pulls over 2.667 ms across three runs |
| ------- | -------: | -------: | -------: | -------: | -----------------------------------------: |
| Mac     |    30.00 |     8.00 |    22.00 |    91.00 |                                          6 |
| Newport |    97.71 |    27.59 |    49.00 |   279.12 |                                        243 |
| Windows |    72.10 |    24.40 |    34.90 |   409.90 |                                          0 |

These are offline wall-clock measurements. The six Mac outliers and all 243 Newport outliers each fell within a single run per host. A spot check on Newport found two bakes and two compiler processes active. A later run had no late pulls. A Windows pilot had one late pull. The tests do not measure audible glitches or output latency.

### Shared document rerun

A fresh run of the same offline benchmark with the shared XM index timed
85,575 blocks per machine. The final Mac repeat also covers the local
four-field packing regression. Time per 128 frames is in microseconds.

| Host    | Full p50 | Live p50 | Live p99 | Edit p50 | Live blocks over 2.667 ms |
| ------- | -------: | -------: | -------: | -------: | ------------------------: |
| Mac     |    29.00 |     8.00 |    12.00 |    76.00 |                         0 |
| Newport |    90.34 |    26.48 |    49.95 |   270.83 |                         0 |
| Windows |    72.20 |    24.40 |    40.90 |   298.90 |                         0 |

Both render paths matched on each host. This single repeat does not rule
out the intermittent outliers seen earlier or measure network latency.

## Workshop attachment

Build a matching release and keep the game pin. The default offline app omits
the room participant. The connected build also checks the Ensemble pin schemas
against the published catalog. After intentional graph changes, regenerate with
`node libstitch/catalog.mjs target/tracker-room/native/play/boot.json --write`
and review the trusted kernel list separately.

```sh
COMPUTER_KEEP_STAGE=1 node build.ts native target/tracker-room ../games/world
PATTERN_ROOM=target/tracker-room sh hosts/tracker/mac/build.sh
player=target/tracker-room/native/player
node tools/verify/network/workstation.mjs "$player" --interactive --ensemble /path/to/score.xm
```

This starts a temporary private Workshop with two participants at the desk,
opens Chrome and drops a copy of the XM on the wall. **Pattern** in the
toolbar toggles the enlarged grid. The other participant is Pattern.app. Save
a copy from Pattern before quitting. Closing the browser or quitting Pattern
ends this temporary room. For an existing compatible private room use **File →
Join Workshop…** with a fresh editable invitation next to its room certificate.
The participant must be in reach of the connected desk. The participant waits
for a score and declines ambiguous projects with multiple compositions.
Use `--attach INVITATION --instance BOARD:NODE:GENERATION` to choose a
specific occurrence. Dropping the same score again creates a separate
project with its speaker output disconnected. An existing view stays
with the original occurrence.

The bundled Odin participant joins over QUIC and subscribes to accepted
document changes. Swift sends field changes over a private pipe. There is no
shared directory, game window or GPU requirement for this participant.
An attached grid reads the room's downstream wiring without starting
a second audio graph. The displayed tick is the room journal position.
Selection stays local. XM edits identify a physical
pattern, row, channel and field and carry the expected value and asset
generation. Undo touches only still-matching fields. Conflicts on the same
field or a replaced score can detach the app. Save your local copy before
rejoining. The attachment currently limits each pipe message to 16 MiB.

### Collaboration checks

```sh
sh hosts/tracker/check.sh "$player"
PATTERN_TEST_AUDIO=1 sh hosts/tracker/check-xm.sh /path/to/E1M777.xm /path/to/libopenmpt.dylib "$player"
node tools/verify/network/workstation.mjs "$player" --browser --ensemble /path/to/E1M777.xm --edit-cells
```

The browser comparison replays the 12-node, 14-link Workshop patch at a common
clock origin before listener attenuation. The XM run agreed for all 131,072
stereo frames. The mixed test checks AppKit and Chrome edits, undo and redo
during muted playback. A native late joiner checks for movement in both the
XM counter and grid before any edit. The two-browser check disconnects and
reconnects Samples through the canvas, measures both clients' outputs, then
deliberately overlaps two edits.

In one private three-machine run, Mac Pattern changed the first channel,
Newport Chrome changed the second and Windows Chrome changed the third.
Windows saw the Mac edit on entry. Undo on Windows removed only its change,
then redo restored it. All three copies of the 497,397-byte XM had SHA-256
`49b4e7d9b01a7b40a72bb871d16aa008718cf0fee1afa8f6a146cf6423c12f0d`.
The original file stays local until explicitly dropped. The entire module,
including samples, is then shared with the room.

## Other hosts

Linux needs GTK 4, PyGObject with Cairo and libasound. Build with `sh hosts/tracker/build-lib.sh`, run `sh hosts/tracker/check.sh`, then `python3 hosts/tracker/linux/pattern.py path/to/Levels.pat1`. The optional `--proof` uses ALSA null and writes a sibling edit copy.

On Windows use an x64 Visual Studio developer prompt with Odin, clang and lld. Run `hosts\tracker\windows\build.cmd`. The output directory is `target\pattern`. The test program takes a raw Levels fixture and the destination PAT1 path. Run `measure.exe` on that document. The Win32 window accepts a PAT1 or XM path. Space toggles playback, click advances a value and S writes a sibling edit copy. Use `--proof-xm` with E1M777.xm in the working directory. With `--proof` it uses target/pattern/Levels.pat1, renders offline and writes windows.bmp in the working directory. Run proofs in a disposable checkout. The GTK and Win32 programs exercise embedding and have fewer controls than the Mac app.

### Measured on the Levels diagnostic

| Host    | DSP p50 / p99 | Publish p50 / p99 | Over 2.667 ms |
| ------- | ------------: | ----------------: | ------------: |
| Mac     |    27 / 41 µs |         7 / 20 µs |             0 |
| Newport |   72 / 156 µs |        16 / 30 µs |             0 |
| Windows |    60 / 99 µs |       85 / 121 µs |             0 |

Each run warmed up with 512 pulls, then timed 8,192 pulls of 128 frames and 128 cell edits. The test measures publishing separately from rendering the following block. These are single-run CPU timings. The Mac used muted Core Audio, Linux used a virtual display and ALSA null, and Windows used a memory-backed Win32 client area and offline rendering. Physical key-to-speaker latency remains unmeasured.
