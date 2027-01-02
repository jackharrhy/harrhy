# Stitch verification

### Reproducible DSP kernels

Use the same Odin revision, LF checkout and WASI SDK 35.0 on each host.
Run `node build.ts desktop` locally, then compare the **catalog** digest
printed by the first command on one machine with the other builds.

```sh
node tools/verify/rack/dsp-build.ts
node tools/verify/rack/dsp-build.ts target/desktop/play <catalog-sha256>
```

The check rebuilds the registry from source, verifies each portable sibling
byte for byte and looks for it in the shipped cart. The digest covers the
ordered cart IDs and kernel hashes. Host libraries and the enclosing cart
images can differ. Never reuse a registry from another build.

Odin packages for the same revision can bundle different LLVM releases.
The build sends unoptimized IR through the SDK's Clang and wasm-ld, keeps
filenames in source locations and strips local symbols. It stages LF copies
of CRLF Odin libraries under `target` because byte offsets affect function
order. It leaves the installed compiler and libraries untouched.

### System resource checks

After `node build.ts desktop`, run the following from `computer/`.

```sh
pnpm --dir hosts/web test
node tools/verify/rack/desktop.mjs target/desktop/play target/rack/desktop
node tools/verify/rack/browser.mjs target/desktop/play --editor
node tools/verify/rack/delegation.ts
node tools/verify/rack/delegation-web.ts
```

The desktop check binds Italic and Bond before launching a nested desktop.
The editor check exercises the separate Unicode pack. The Ensemble check in
`pattern.mjs` counts requests for the library and compares published immutable
geometry with actual buffer writes. For a native comparison, run
`target/desktop/player --headless 90 --boot` with a boot file selecting
the same Ensemble graph. Compare the fixed geometry counters for one device,
excluding per-frame instances, private storage and render targets.

The desktop builds trusted carts for the local architecture. Browser carts
stay portable. The comparison executable uses the desktop's actual processor
loader. It defaults to `linked` for the reviewed starter. The `sandbox`
profile deliberately withholds native admission from those same programs.
The old `production` argument still selects that metered Wasmtime backend and
prints `sandbox` in the log. Each hold run checks the actual backend against
the requested admission and reports processor counts and packet width.

## Reproduce

From computer/ with the [starter desktop built](../../../programs/stitch/README.md#stitch-audio-racks),
run these commands separately on an idle machine. Keep the browser capture and
the native run on the same build. These commands use Chrome and a local player.

```sh
node tools/verify/rack/roundtrip.mjs
node tools/verify/rack/browser.mjs target/desktop/play --vcv --matched
node tools/verify/rack/build-native.ts
env COMPUTER_AUDIO_LANES=3 target/rack/compare sandbox
env COMPUTER_AUDIO_LANES=3 target/rack/compare linked
target/rack/compare bridges
target/rack/compare sandbox paced
target/rack/compare linked paced
node tools/verify/rack/browser.mjs target/desktop/play --vcv --edit
```

Use 1, 3 or unset COMPUTER_AUDIO_LANES for serial, fixed three or automatic
dispatch respectively. Zero also selects automatic. The lanes field in each
measurement is the selected dispatch width. A submitter can reclaim a job
before a helper wakes. Width does not measure simultaneous core utilization.

## Wasmtime qualification

The host build downloads the pinned Wasmtime C API and verifies its digest.
The sandbox uses per-instance stores, fuel and epochs. Trusted DSP factories
must open successfully when selected.

After generating the matched starter above, run from computer/ with fresh
output directories and a local two-channel test XM.

```sh
export COMPUTER_AUDIO_LANES=3
node tools/verify/spec/run.ts
node tools/verify/rack/build-native.ts
target/rack/compare linked repeat
target/rack/compare sandbox repeat
node build.ts native target/wt-room ../games/world
export COMPUTER_EXECUTOR=wasmtime
node tools/verify/rack/workshop.mjs target/wt-room/native/player target/wt-proof
COMPUTER_WORKSTATION_CAPTURE="$PWD/target/wt-proof/live.png" node tools/verify/network/workstation.mjs target/wt-room/native/player --browser --ensemble "$XM" --native-peer
```

The Workshop driver times three stationary runs and three sets of 24
standalone Pattern edits. It checks each edited cell in the final image.
The separate browser run compares an edited Workshop score with the late
native participant's checkpoint. Tick time excludes presentation latency.

Each Wasmtime pool compiles portable bytes once per digest. A repeated
patch creates fresh stores in the same process. Check that instance counts
rise and cumulative compile time stays flat. The three fixed lanes process
128 stereo frames at 48 kHz per call. Late counts measure render deadlines
offline. Compare linked code as a trusted reference. The sandbox meters guest execution.

## Trust boundary

The [desktop build](../../../programs/stitch/README.md#trusted-desktop-cartridges) supplies
the local cart directories. It checks portable siblings against fresh builds
before generating the DSP factory table. The desktop authorizes installed
library bytes before loading them. No boot file, saved patch, remote client
or browser can register a native factory. Treat the installation directory
as trusted. Native crashes or infinite loops can affect the entire player.

## DSP and browser editing

Use `sandbox-scalar` to disable batching with identical Wasm. DSP4
kernels can set `batchable` if their independent packets fit in a single
metered invocation. The loader negotiates tile storage once. The shortest
tile in the independent polyphonic prefix determines group width. Remaining
notes continue in order. A trace, mono barrier, multiple poly sinks,
missing capability or per-note admission deadline retains scalar processing.
Tile size bounds scratch space and leaves the note namespace unchanged.
Every guest call keeps its ordinary fuel allowance. The web coordinator
and helpers run the same packet planner in Wasm. The 256-note starter
used a width of 15, reducing about 3,585 host calls per block to 253
with three evenly loaded lanes. This changes the number of crossings.
Each voice still runs its complete DSP graph.

Browser standby is a separate opt-in. Every kernel has to set `standby`
and tolerate a stopped clock at silence. The worker checks pending MIDI,
voices, output and fades, drains queued silence and waits for input or a
new patch. Keep this disabled for free-running transports, delay tails and
sequencers. The worklet counts short reads while active. The browser's own
device underrun counter is separate. Host selection stays independent of
both capabilities.

The parallel mixer sizes its cold-start reserve using measured render time
and expands it on worker stalls. During a live cable swap it reads the
consumer cursor again after each old-graph block. This accounts for samples
that played while refilling. Prefill is bounded even on an overloaded DSP.
The extra lead drains on the new graph.

Run the isolated browser probe with the [reproduction commands](#reproduce). Use
`COMPUTER_BROWSER_CHANNEL=msedge` for Edge. Add `--held-256` to
`--vcv --edit` for a separate overload test. The default plays 40
isolated attacks, another 40 during patch and layout changes, then a
continuous 64-note chord across 40 edits. Onsets are measured at a muted
worklet on the AudioContext frame clock. They include the synth attack.
They describe waking an idle instrument. A fresh note played over a held
chord still waits for the live queue. Check `lead`, `pressureCuts`,
`missing`, `device` and retained voices before interpreting any timing.

## Editing and projection

Run `node tools/verify/rack/browser.mjs target/desktop/play --editor` for
Unicode, clipboard and history checks. The test observes the browser's
clipboard write request without touching the system clipboard. Use
`--live` for source switching and `--projection` for the eleven-pane render,
audio output and Solo view. After leaving Solo,
the test opens Music and fits the whole canvas. It checks that the tracker
is in the saved layout, all eleven carts and ten connections survive and the
AudioWorklet still receives signal. Inspect `target/rack/projection-tracker.png`.
The test adds a material preview, the adder and the display bench, then
reloads all fourteen carts. To check the same profile on native, run
`node tools/verify/rack/trust.ts target/desktop target/rack/projection-profile.json`.
It restores the browser profile in a disposable desktop and checks the
switches, sequencer pads and frozen clock on linked and sandboxed builds.
Run `node tools/verify/rack/browser.mjs target/desktop/play --tracker`
to enter a note, patch Tracker out into Delay in place of Sweep, check the
scope and muted AudioWorklet signal and reload the cables. Pass the resulting
`target/rack/tracker-profile.json` as the argument after the projection
profile to `trust.ts` for native and Wasm restore checks. The shared Odin
test compares the cartridge with direct studio playback across variable
block sizes, pause, resume and stop.

Use the same fourteen-pane fixture to exercise local WebTransport handoff.

```sh
node tools/verify/rack/delegation.ts
node tools/verify/rack/delegation-web.ts
```

The native check refuses a mismatched grant and round-trips a held display,
then kills a second executor after its first frame and checks the resumed
tick. The browser check drops an origin-bound grant in Chrome and observes
the display clock during execution and after a forced disconnect. It checks
all ten cable endpoints and the saved controls. Both tests use disposable
profiles. See `target/rack/delegated.png` for the running browser desktop.

Set `LINK_HOST` to this host's private IPv4 address to exercise explicit
binding in either check. Run `odin test core/network/stitch` for wire
validation and codec tests. Use the system linker on macOS.

### Measure a delegated display

Build the current desktop and browser bundle first. From `computer/` run

```sh
node tools/verify/rack/link-bench.mjs target/desktop
```

The default workload is the installed Display bench. To replay the original
cube and ball as well, set `LINK_CARTS=rl_cube,rl_ball,displays` and set
`LINK_FIXTURES` to the archive's `web/host/apps` directory containing both
Wasm files. The harness adds them to a disposable copy of the catalog.
Use the ball build with the viewport in its checkpoint.

For two machines, run the following commands on the executor and viewer
respectively. Substitute the executor's private interface address. Transfer
only the temporary JSON over a private channel and remove the viewer's copy
afterwards. Start the viewer within 60 seconds.

```sh
node tools/verify/rack/link-bench.mjs target/desktop --offer target/offers.json 192.168.2.38
node tools/verify/rack/link-bench.mjs target/desktop --grants target/offers.json
```

The viewer needs matching play assets, the built `hosts/web/dist/headless.js`
and hardware WebGPU. Use Xvfb for Linux without a desktop. The benchmark uses
loopback HTTP port 18352 and UDP ports starting at `LINK_PORT` (28650 by
default). Each case runs 120 ticks locally, 120 delegated and 120 back on
the viewer at 960×640. Each leg's final checkpoint and RGBA frame must
match uninterrupted local execution exactly. The reported p50/p95 cover
input through GPU completion on delegated ticks after five warmup frames.
They exclude readback, handoff and screen presentation. Byte counts are
mean payload sizes excluding the 24-byte reply header and transport.
Set `LINK_RESULTS` to an existing directory for per-frame traces,
`LINK_FRAMES` for ticks per leg and `LINK_REVERSE=1` on the executor to
reverse the order.

The harness sets `COMPUTER_STITCH_WIRE` per executor. `raw` sends the full
state and raw commands, `delta` sends changed state and raw commands, and
`auto` also tries level-one zlib on commands of at least 256 bytes. If
compression saves less than one eighth, the next seven eligible ticks
skip compression. All three use the same `/stitch/3` protocol. With no
override the player selects `delta` on loopback and `auto` on a private
interface.

The Workshop projection has its own
shared document test. Run it against a native World bundle containing
the matching browser build. It checks the physical input, projector and
monitor speaker against the project’s named connections. A disconnected
or stale pane must never inherit the previous pane’s room device.

```sh
node tools/verify/network/workstation.mjs target/world/native/player
COMPUTER_NATIVE_CAPTURE="$PWD/target/peer.bgra" COMPUTER_WORKSTATION_CAPTURE="$PWD/target/desk.png" node tools/verify/network/workstation.mjs target/world/native/player --browser
```

With a matching desktop and World build, add `--execution` to the browser
command for a separate handoff test. Chrome launches Display bench and
patches it to the projector. Each viewer grants a different local executor
and loses it mid-session. The test checks that the projector still shows
the signal on the native peer and the graph stays connected.

The first run joins two native clients. The second drags the CRT cable
onto the projector socket in Chrome and checks for the trace in
the native peer’s picture. It then routes the
second camera directly and restores the wide feed. It checks each against
the original camera crop, then reconnects Composite before saving the desk feed. It also checks the
shared note, the native audio peak and the browser worklet with playback
muted. Chrome adds a seventh point to Sweep. The test compares the
cartridge checkpoint with the native peer, leaves Desk lens wired into
East throw, restarts the authority with the same data and joins with
fresh profiles. It checks the saved cable in Chrome and compares the
edited checkpoint on both clients. Chrome then drags Stereo out to the
Monitor socket, waits for silence, and starts the tracker. The test compares
the performance checkpoint and checks native playback state and browser
worklet output. The room must never request a hardware camera. The PNG captures
include the initial patch, the rewired desk, the wall and the projected
image after turning right. The peer file is 1600 × 900 BGRA8. The two
viewers render independently, so their animations can be out of phase.

Run `node tools/verify/rack/trust.ts target/desktop` in a temporary copy to
check the installed native catalog, rejection of broken installations and
explicit portable mode.

## Shared Workshop execution

Run this from `computer/` with a freshly packaged native World build.

```sh
target/workshop/native/player play --map workshop --headless --resolution 1920x1080 --warmup 403 --quit-after 960 --profile
node tools/verify/network/workstation.mjs target/workshop/native/player
node tools/verify/network/workstation.mjs target/workshop/native/player --hardware
node tools/verify/network/workstation.mjs target/workshop/native/player --browser
```

Check for linked Stitch, the native validator and zero faults. Child, DSP and link
counts depend on the project. The profile counts validated local command bytes
including headers and alignment. Divide each total by measured frames to get bytes
per frame. Omit warmup to include initial transfers. Collect `--gpu-profile`
separately because queries affect timing.

## Whole performances

With the generated starter cartridges and `target/rack/matched/graph.json`
from the [matched browser run](#reproduce), use your own local fixtures from
`computer/`. The benchmark accepts multiple files and discards the audio.

```sh
node tools/verify/rack/build-native.ts
target/rack/compare linked performance /path/to/song.mid /path/to/set.als
target/rack/compare sandbox performance /path/to/song.mid /path/to/set.als
```

The tracker decoder merges PPQ format 0 and 1 tracks, tempo changes and
channel messages in event order. `card` reports whether the existing
sixteenth-note card importer also accepts the file. The rack receives
the timestamped messages regardless of that result. Message counts include
controls even if the patch ignores them.

The benchmark-only Live reader expects trusted gzip/XML sets with a fixed
tempo and unlooped arrangement MIDI. It assigns one MIDI channel per track
(up to 16) on the same starter patch and clips releases to clip boundaries.
It skips disabled notes, Session slots, expression, audio, device chains and
effects. Use this to time the arrangement on our synth. It cannot reproduce
the original mix.

Timing includes queueing and rendering each 128-frame stereo block at 48 kHz
with offline voice admission and two seconds of release. `over` counts blocks
taking longer than 2.67 ms. `full_scale_samples` counts individual output
samples at either rail, including peaks under gain control. Neither measures
audible glitches. Test live scheduling separately with the device probes below.
Compare `total_us` and the `pcm` fingerprint (FNV-1a over every output
block, outside timing) across builds with the same loader, host and width.
For a different reduction order or runtime, use the matched PCM tolerance.

Use `target/rack/compare linked hold` or `sandbox hold` for the 256-voice
case alone. Run with `COMPUTER_AUDIO_LANES=1`, `3`, and `0` for serial,
three lanes and automatic dispatch. Each batch measures 224 warmed blocks.
`part50_us` and `part99_us` describe the slowest occupied DSP store per
block, excluding worker wake and join. An unpartitioned graph reports zero for these two counters. `paced-stress` reports pre-read queue
depth, elapsed time from the latest consumed callback entry to the first
refill poll after sleep, and time actually waiting for running workers.
The virtual device has no driver xrun counter.

## Adaptive buffer recovery

Compare the same trace under each policy. Waiting for loss saves latency
after an isolated near miss but risks the next block.

With the matched Rack graph and generated cartridges in place, run from
`computer/`. The first two comparisons need no audio device. The capture
command opens the starter and plays quiet audio through the selected output.
Use the 128-frame ALSA setup in the next section for trace replay.

```sh
node tools/verify/rack/build-native.ts
target/rack/compare linked recovery > scenarios.csv
target/rack/compare linked paced-stress
COMPUTER_MIDI_TRACE=1 ./player --boot starter.kv3 --bench-midi 256 > run.trace 2>&1
target/rack/compare linked recovery run.trace > replay.csv 2> audit.log
```

A failed latency gate can still produce a complete trace. The benchmark
preallocates separate producer and consumer logs and prints them after stop.
Only the benchmark reads `COMPUTER_MIDI_TRACE`. Set it to `loss` to grow
only on a short read. Current grows on low remaining PCM or loss. Both drain
one quantum after a clean second. Floor holds the negotiated minimum.
The controller consumes each device request once.

### Controlled faults

The virtual sink follows the separation of render time and wake jitter in
[Google SynthMark](https://github.com/google/synthmark/blob/master/docs/Introduction.md).
It runs the actual linked graph, sample timeline and ring, with a virtual
publication clock. Offline voice admission avoids dependence on replay CPU
speed. Each 12-second case has 200 retriggers, periodic cable edits and a
cumulative frame clock. The 140 case alternates 139/140 requests, 160 uses
80-frame spans and 480 models shared output. The changing request case
switches 128 to 129 and back within a stream. It does not reopen a device.

The CSV reports elapsed time above the floor for the longest excursion
in `recovery_ms`, or -1 if still elevated at the end. It measures target
recovery, separate from audible latency. `over10ms` counts attacks at or
above 10 ms. `changes` counts target transitions over the case.

## Live MIDI and window edits

Run the desktop player with `--boot starter.kv3 --bench-midi 256` from a
package containing the Rack starter. This opens a temporary window, bypasses
saved desktop settings, and plays the real output at 0.005 gain. The test
holds 256 notes across four MIDI channels and retriggers one existing note
at a time, 200 times per run at seeded intervals of 17–33 ms. It timestamps
each event at the serialized instrument input, watches for that voice's
first nonzero sink sample above 1e-6, then adds its frame offset to the
receiving callback's entry time. The measurement excludes physical keys,
driver output buffering, DAC and speaker latency. An electrical loopback
is required to measure end-to-end latency.

On macOS, `COMPUTER_AUDIO_FRAMES` can affect other apps. Record and restore the device period.
On Windows, `COMPUTER_WASAPI_EXCLUSIVE=1` requests exclusive playback. Verify the negotiated driver and period because acquisition can fall back to shared mode.
Check driver underruns separately from ring short reads. A slow DSP block can still meet the device deadline.

For an ALSA test with scheduling hints, adjust the device name for the host.
The hints apply to this process and may increase power use.

```sh
SDL_AUDIO_DEVICE_SAMPLE_FRAMES=128 SDL_AUDIO_ALSA_DEFAULT_PLAYBACK_DEVICE=plughw:0,0 \
  xvfb-run -a -s '-screen 0 1600x1000x24' \
  chrt -o -T 200000 0 uclampset -m 1024 ./player --boot starter.kv3 --bench-midi 256
```

## Desktop playback and held voices

Run the following with the VCV starter installed, substituting player.exe
on Windows and the path to starter.kv3 inside a standalone package.

```sh
target/desktop/player --boot tools/verify/rack/starter.kv3 --headless 30 --test-playback 64
target/desktop/player --boot tools/verify/rack/starter.kv3 --headless 30 --test-playback 256
```

After 30 frames the probe runs audio alone and changes a waveform cable 24 times
over 96,000 frames. Output peaks at 0.005. Verify PCM, retained voices, short
reads and late callbacks. Report startup silence separately.
