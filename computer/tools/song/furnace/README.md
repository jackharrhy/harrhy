# Furnace → Stitch

For drag and drop on the shared Workshop wall, use the [editable Ensemble project](../../../carts/pattern/README.md). The offline workflow below compiles a reference register performance.

Run these commands from the APU checkout's `computer/` directory. Use Node 24+,
the desktop build prerequisites, a local Furnace CLI with text and VGM
export, and an installed Chrome for the UI test. The import runs locally.
It produces a private Stitch browser bundle and a real canvas preset in
`stitch/song.kv3`. Choose a new output directory on each import.

```sh
# First build the desktop dependencies and stock scope, mixer and speakers.
node build.ts desktop
# Use a local .fur instead of pulse.fur to import your own performance.
node tools/song/furnace/fixture.mjs target/pulse.fur
FURNACE=/path/to/furnace node tools/song/furnace/import.mjs target/pulse.fur target/pulse
node tools/song/furnace/preview.mjs target/pulse
```

Open the printed loopback URL in Chrome. Press Play on Transport. The
chevron on Ensemble folds the project while keeping the transport visible.
Hover over a green register wire and click its disconnect badge. Drag from
the matching transport output back to the register input to reconnect.
The receiving chip freezes while unplugged and resumes its latched state.
It misses writes while disconnected. Stop and Play resets the whole score.
The amber cables carry audio. Run can open extra instances of the instruments
included in this import.

## What is imported

Furnace translates a single subsong to a register performance. The importer
retains the order matrix, chip settings, artist and title in `arrangement.json`.
It generates one timed transport, independent receivers, pass-through
oscilloscopes, mixer nodes and a speaker. The original combined player is
used only in the benchmark. All projects share the stock scheduler. Each
receiver owns its oscillator, clock and filter state and accepts register
blocks from any compatible source. A cartridge does not need a .fur parser.

Supported inputs have one SN76489, one AY-3-8910 or YM2149 and/or one Game
Boy APU, at most one of each family. Only the supported VGM wait, write and
end commands are accepted. The importer approximates the stereo mix with
the exported gain and pan plus the stock mixer. Custom patchbays, exact
loop points, editable patterns and instrument macros are outside this
performance import. Loop repeats the full performance. This command-line
import does not change the installed desktop or the shared Workshop.

## Driving chips

Declare `registers_out:name` and `registers:reg` in the cart flags. The
[sample protocol](../../../sdk/odin/signal/registers.odin) carries a full
plane even for a short pull. A block contains a magic value, family,
chip clock in Hz, frame count, stereo gain and an ordered list of writes.
Use `register_push` to append sample offset, register and byte. A 128-frame
plane holds 248 writes including resets. The loader checks rolling windows
across loop boundaries before rendering. Offset order matters even within
one sample. Address 255 resets a receiver. An empty plane is disconnected,
a valid block with zero frames pauses, and an incompatible family is silent.

| Family | Device            | Address                        |
| ------ | ----------------- | ------------------------------ |
| 1      | SN76489           | Serial 0 or stereo 1           |
| 2, 3   | AY-3-8910, YM2149 | 0–15                           |
| 4      | DMG               | 0–22 or 32–47 relative to NR10 |

## Verification

```sh
odin test shared/session -vet -strict-style
odin test shared/tests -vet -strict-style
node tools/song/furnace/browser.mjs target/pulse
node tools/song/furnace/bench.mjs target/pulse target/pulse-bench
node tools/song/furnace/drive.test.mjs target/pulse-bench
node target/pulse-bench/run.mjs
```

The Chrome and direct-drive tests expect the three-chip fixture. Add
`solo` to the fixture command to generate a single Game Boy test instead.
The portable benchmark folder contains the performance, so only transfer
it for material you can share. The runner uses the browser's AudioChip
bridge and Odin scheduler in Node. It compares the stereo mix over the
full performance plus a loop boundary and variable pulls. Then it warms
each path for 2,000 pulls and alternates 500-block batches, 12,000 timed
pulls per path. Worklet scheduling, UI, actual device output latency and
native linked execution are outside this measurement.
