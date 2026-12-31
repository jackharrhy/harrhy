# Pocket duet

The Stitch preset `/canvas/pocket` has two independent four-channel sound chips.
One clock feeds both grids. Click a cell to cycle between rest, low, middle
and high. Each cell is its own named shared control. The rows feed pulse 1,
pulse 2, wave and noise in order. The two duty controls take effect on the
next attack. Use the mixer to balance the chips or mute one chip on its panel.
The scope is inline between the mixer and the physical monitor.

## Playing the arrangement

Each grid has four 16-step patterns. A starts with the sound check. B, C and D
start empty. The highlighted tab is local to your editor. Green marks the
pattern everyone hears. Edit another tab while the current pattern plays,
then click **Queue**. Amber marks the pattern due on the next bar. Choose a
different tab and queue it to replace the pending launch, or click **Cancel**
on the queued tab to keep the current pattern. When stopped, Queue selects
the pattern to use on the next start.

The room commits launches independently for each grid against its connected
clock. Both players can edit at once. Each listener gets the outgoing bank,
the destination and the bar in which the room accepted the request. The grid
switches on the first sample of the next bar even within an audio block.
Once the bar changes the room retires that cue. A listener joining later
receives the settled bank. This is live pattern launching, with one pending
choice per grid. It does not record a linear timeline.

The clock runs at four steps per beat. Stop resets it to step one and clears
the gates. Each listener renders the graph locally. Both grids in that graph
receive the same sample on the same frame. In World, clients estimate room
time from authenticated journal round trips, subtracting time spent waiting
for a simulation tick. The clock cart reads the estimated presentation frame
of each block. Tempo edits preserve the fractional step at the journal tick.
A late listener enters the current 16-step loop. Solo desktops use their own
sample clocks. Local APU oscillators and envelopes start on that device, so
phase sync of the sequencer does not promise identical waveforms or matching
hardware output delay. This uses the room transport, independent of Ableton Link.

## Timed pins

A processor declares its input names with `clock:sync` and `notes:p1` and its
output names with `clock_out:tick` and `notes_out:p1`. Use the signal SDK's
`clock`, `step`, `note` and `read_note` helpers. Each port occupies one existing
two-float plane. The numbers describe step and fractional phase, or key and
velocity with a one-sample attack marker. All zeroes mean stop or gate off.
One Notes cable carries a single voice, including repeated attacks at the same
pitch. The type check applies before DSP scheduling. Each grid publishes its
256 cells as a checkpoint asset when the data changes. The processor packs
each row into a 32-bit word once at load. A launch changes a control word
without replacing the asset. The cursor reports the playing bank in its
upper 16 bits and the one-based step within the 256-bar cycle below.

## Source and checks

The files in [dsp/gb](dsp/gb) are the MIT-licensed SameBoy-derived APU
from [Furnace at 44cae228](https://github.com/tildearrow/furnace/tree/44cae228d125bca29bb57b4ae937e73571dfe0e4/src/engine/platform/sound/gb).
See the included [license](dsp/gb/LICENSE). No ROM or console CPU is needed.
The chip runs in DMG mode. Each DSP instance integrates its own 262144 Hz
output onto the 48 kHz graph. No audio callback or timer runs in the UI.

From the computer directory, with the normal tools and WASI SDK installed, run

```sh
node tools/build/dsp.mjs carts/tempo carts/steps carts/pocket carts/sum
node tools/verify/rack/pocket.mjs
odin test shared/session -vet -strict-style
```

## Try the shared Workshop

From `computer/`, build once and run the mixed-client check with Chrome installed.

```sh
node build.ts native target/pair ../games/world
node tools/verify/network/workstation.mjs target/pair/native/player --browser --pocket
```

For an interactive room, start an authority from that same directory.

```sh
export COMPUTER_PROJECT_DIR="$(cd ../games/world && pwd)"
export COMPUTER_ENGINE_DIR="$PWD/engine"
export COMPUTER_DATA_DIR="$(mktemp -d)"
target/pair/native/player serve --map workshop --players 2
```

Use a printed join file with `target/pair/native/player play --join "PATH"`
in a second terminal, or open the corresponding browser invitation.
Walk down the passage and press E near the screen. Both grids open with the
same short sound check. Click the lower grid to change its part independently.
