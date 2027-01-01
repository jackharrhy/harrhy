# Pattern

Pattern is an experimental document app for Stitch's Ensemble project. The Mac window uses AppKit with a Swift grid view and an AVAudioSourceNode. The toolbar, inspector, device and file menus belong to the host. The grid's cell geometry, paint commands, hit testing and edits come from [the Pattern SDK](../../sdk/odin/pattern/surface.odin). Select the Tracker tab in the wall's Pattern cart to use the same grid there.

Run commands from `computer/`. Use the repository's Odin compiler and Xcode on macOS.

```sh
sh hosts/tracker/mac/build.sh
open target/pattern/Pattern.app
sh hosts/tracker/check.sh
```

Open a FastTracker II XM 1.04 file or the generated `Levels.pat1`. File → New makes a chip score. Use the arrow keys to move and Tab to change fields. The lower two keyboard rows starting on Z enter pitches. Return enters a note off. Delete clears a field. Double-click or press + to advance a value. Space toggles playback. Command-Z undoes and Command-S writes the current document.

In XM mode, enter two hex digits for the instrument, volume byte or effect argument. Effect codes take one digit or letter. Click an order to cue it, click a channel trace to mute and Option-click to solo. The lower panel shows stereo output and spectrum, a sample with its loop and volume envelope, or the active graph. Instrument envelopes are read-only for XM. PAT1 retains its editable volume macros.

## What runs

[libstitch](../../libstitch/graph.odin) compiles the nested Ensemble KV3 and resolves typed signal pins into the existing shared chip scheduler. The app links trusted kernels. Documents can supply data only. The [binding table](../../libstitch/bridge/ensemble.odin) selects which kernels are available and the default control values. Changing the cart defaults or the Ensemble wiring warrants rerunning the browser comparison.

The [C interface](../../libstitch/stitch.h) owns a project per document. Publish and edit on one thread. Pull stereo floats at 48 kHz from one consumer. Stop and drain callbacks before rewinding or closing. XM documents retain the original bytes and index physical patterns. Saving a cell repacks only its pattern. All orders using that pattern hear the change. Unknown effects survive the edit. AppKit keeps changed byte ranges for undo. The document thread prepares sparse playback tables. The renderer swaps them on row boundaries without moving the active sample bank. The native sampled graph follows the Samples pin through the actual patch and skips inactive chip branches.

### XM checks

Use your own module and a local libopenmpt shared library. The long regression test expects E1M777's sequence and restart. The small reference fixture runs alongside it.

```sh
sh hosts/tracker/check-xm.sh /path/to/E1M777.xm /path/to/libopenmpt.dylib
odin test core/media/song -vet -strict-style
```

On E1M777 with libopenmpt 0.8.11 at 48 kHz, linear interpolation and ramping disabled, the first pass lasted 11,019,112 frames. All 4,437 row starts agreed to the frame, 8,326 notes started and none dropped. Waveform cosine improved from 0.9153 to 0.9679. The row energy cosine was 0.9991. Overall gain and some sample values still differ. The comparison covers one module and a timing fixture. Panning envelopes, auto-vibrato and some effects are skipped. Amiga periods use an approximation. Stereo and compressed XM samples are unsupported.

### E1M777 graph timings

The [benchmark](../../libstitch/tests/xm.c) alternates which graph renders first, compares all 11,019,136 frames including the restart at order 43, and then measures edits. Full uses the 12-node graph with the reference mixer. Live uses the four active nodes and block mixing, including channel taps. PCM was identical between the two paths per machine. Figures below are medians of three runs, in microseconds per 128 frames, after 512 warmup pulls. Each run timed 85,575 pulls per path.

| Host | Full p50 | Live p50 | Live p99 | Edit p50 | Live pulls over 2.667 ms across three runs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mac | 30.00 | 8.00 | 22.00 | 91.00 | 6 |
| Newport | 97.71 | 27.59 | 49.00 | 279.12 | 243 |
| Windows | 72.10 | 24.40 | 34.90 | 409.90 | 0 |

These are offline wall-clock measurements. The six Mac outliers and all 243 Newport outliers each fell within a single run per host. A spot check on Newport found two bakes and two compiler processes active. A later run had no late pulls. A Windows pilot had one late pull. The tests do not measure audible glitches or output latency.

## Workshop attachment

Build the player and browser once in a new output directory, then run the check with the player argument.

```sh
node build.ts native target/tracker-room ../games/world
sh hosts/tracker/check.sh target/tracker-room/native/player
```

The comparison intercepts a copy of the actual wall patch and replays the browser modules with a common clock origin, before listener attenuation. The second check launches a private two-player room. A browser imports the test fixture. An authorized native player receives the document, the Swift window changes a cell, then the browser changes another. The test compares the entire score at both ends.

For the shared XM test, convert a local file to a PCM bank and give it to the Workshop fixture. The wall edits sparse events and uses the same PCM preview code as AppKit. Its bank omits source-only XM data. Direct attachment between the Mac editor and Workshop currently supports PAT1 only.

```sh
odin run tools/song -out:target/pattern/import -- /path/to/E1M777.xm target/pattern/test.fsng
node tools/verify/network/workstation.mjs target/tracker-room/native/player --browser --ensemble target/pattern/test.fsng --edit-bank
```

For manual use on the Mac, start a player with a fresh private directory in `COMPUTER_PATTERN_LINK`. Join an editable Workshop, focus the wall and import one compatible Pattern. From the same shell once the file `current` appears, run the executable with that directory.

```sh
room=$(mktemp -d)
COMPUTER_PATTERN_LINK="$room" target/tracker-room/native/player play --join "$invite" &
# Once the native player has focused a populated wall
target/pattern/Pattern.app/Contents/MacOS/Pattern --attach "$room"
```

Use a separate directory per player and discard it after closing both processes. The optional local bridge uses atomic files. Only the player holds the room invitation. The editor sends changed bytes against the last confirmed generation. Stitch's normal authority still validates edits. The bridge declines ambiguous scores, conflicting values and stale generations. If the attachment fails, save a local copy. Remote changes invalidate whole-document undo history. Transport and listening position are local. This prototype requires a running native participant for shared editing.

## Other hosts

Linux needs GTK 4, PyGObject with Cairo and libasound. Build with `sh hosts/tracker/build-lib.sh`, run `sh hosts/tracker/check.sh`, then `python3 hosts/tracker/linux/pattern.py path/to/Levels.pat1`. The optional `--proof` uses ALSA null and writes a sibling edit copy.

On Windows use an x64 Visual Studio developer prompt with Odin, clang and lld. Run `hosts\tracker\windows\build.cmd`. The output directory is `target\pattern`. The test program takes a raw Levels fixture and the destination PAT1 path. Run `measure.exe` on that document. The Win32 window accepts a PAT1 or XM path. Space toggles playback, click advances a value and S writes a sibling edit copy. Use `--proof-xm` with E1M777.xm in the working directory. With `--proof` it uses target/pattern/Levels.pat1, renders offline and writes windows.bmp in the working directory. Run proofs in a disposable checkout. The GTK and Win32 programs exercise embedding and have fewer controls than the Mac app.

### Measured on the Levels diagnostic

| Host | DSP p50 / p99 | Publish p50 / p99 | Over 2.667 ms |
| --- | ---: | ---: | ---: |
| Mac | 27 / 41 µs | 7 / 20 µs | 0 |
| Newport | 72 / 156 µs | 16 / 30 µs | 0 |
| Windows | 60 / 99 µs | 85 / 121 µs | 0 |

Each run warmed up with 512 pulls, then timed 8,192 pulls of 128 frames and 128 cell edits. The test measures publishing separately from rendering the following block. These are single-run CPU timings. The Mac used muted Core Audio, Linux used a virtual display and ALSA null, and Windows used a memory-backed Win32 client area and offline rendering. Physical key-to-speaker latency remains unmeasured.
