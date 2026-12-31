# Trusted cartridge execution study

The desktop builds trusted carts for the local architecture. Browser carts
stay portable. The comparison executable uses the desktop's actual processor
loader. It defaults to `linked` for the reviewed starter. The `sandbox`
profile deliberately withholds native admission from those same programs.
The old `production` argument still selects that metered AOT experiment and
prints `sandbox` in the log. Each hold run checks the actual backend against
the requested admission and reports processor counts and packet width.

## DSP boundary and browser editing, 2026-12-30

The old Windows 49.8 ms result came from 14 polyphonic processors × 256
notes plus a mono scope in a forced sandbox. The desktop had already admitted
all 15 natively. On Windows the median across the starter processors was
31.79 µs for a packet with zero samples, 24.96 µs for a cached zero-frame
invocation, 0.526 µs for copies and 0.063 µs to reset metering. Run
`target/rack/compare bridges` to repeat the call-level probe.

Medians of three warmed batch medians in ms, 224 blocks each, 128 stereo
frames at 48 kHz. First three columns use three execution lanes. Automatic
used 15, 12 and 8 respectively. Each row used matching local DSP sources
and compared audio against Chrome across attack, hold, cable change,
release and tail. Maximum absolute difference was below 0.000001.

| Host           | Sandbox scalar | Sandbox batched | Linked | Linked automatic |
| -------------- | -------------: | --------------: | -----: | ---------------: |
| M5 Pro         |          4.674 |           3.283 |  0.491 |            0.248 |
| Newport W-2133 |          8.772 |           7.896 |  1.411 |            0.573 |
| Windows i7     |         50.111 |           9.644 |  0.989 |            0.591 |

All fixed-width sandbox blocks exceeded 2.667 ms. The automatic native
runs met the offline deadline. A separate paced virtual sink at 256 voices
retained every voice through 25 edits on each host. Newport had one short
read in 750 requests on the stock scheduler and zero with the process hints
below. Mac and Windows had zero. These tests do not cover physical output.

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

Run the isolated browser probe with the commands below. Use
`COMPUTER_BROWSER_CHANNEL=msedge` for Edge. Add `--held-256` to
`--vcv --edit` for a separate overload test. The default plays 40
isolated attacks, another 40 during patch and layout changes, then a
continuous 64-note chord across 40 edits. Onsets are measured at a muted
worklet on the AudioContext frame clock. They include the synth attack.
They describe waking an idle instrument. A fresh note played over a held
chord still waits for the live queue. Check `lead`, `pressureCuts`,
`missing`, `device` and retained voices before interpreting any timing.

### Live browser results

Two matched runs per host, four DSP lanes at 48 kHz. Each run measured 40
isolated attacks while dragging, resizing and rewiring, then made 40 more
edits during a held chord. The last two columns show voices left at the
end and total missing stereo frames. Timing is in ms from injected Web
MIDI to the first audible sample at a muted worklet, excluding speakers.

| Browser        | Edit p95 |    Max | Over 10 ms | 64 held |  256 held |
| -------------- | -------: | -----: | ---------: | ------: | --------: |
| Mac Chrome     |    6.167 |  9.313 |       0/80 |   64, 0 |  256, 128 |
| Newport Chrome |    6.375 |  6.646 |       0/80 | 64, 640 |  81, 3968 |
| Windows Edge   |    3.979 | 14.063 |       4/80 |   64, 0 | 108, 6528 |

The respective browser periods were 140, 128 and 480 mix frames.
On Windows exactly four of 80 edits crossed 10 ms. The nearest-rank p95
excludes those four. The preceding build saw five of 80 and an 11.104 ms
p95. Treat the Windows tail as unresolved. All three final isolated attack
tests had zero missing audio frames. Sustained chords are a separate test.
Newport Chrome reported no GPU adapter. It missed 672 of 672 block
deadlines in the separate 256-note, three-lane offline test. Its median
render took 3.70–4.50 ms per 2.67 ms block across three batches. Buffering
can absorb a short stall. Sustained throughput still needs work.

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

The stock wall should report `stitch linked true native_validator true
native_children 12 native_dsp 5`, zero faults and ten links. The profile
counts validated local command bytes including headers and alignment. Divide
each source's total by measured frames to get bytes per frame. Child calls
include each active pane. The per-opcode rows partition each total.
Omit warmup to see initial mesh and texture transfers. Run `--gpu-profile`
separately because query collection changes timing.

The 1080p Moon walk study used a separate camera driver, three launches per
build, three laps of 320 poses per launch, 4× MSAA, shadows and AO. Stock
play uses the player camera. These are warm submit intervals in milliseconds
with the wall active. They exclude startup and presentation pacing.

| Device              | Original median | Updated median | Updated p95 |
| ------------------- | --------------: | -------------: | ----------: |
| M5 Pro Metal        |           5.508 |          3.933 |       5.952 |
| Quadro P2000 Vulkan |          25.983 |         21.544 |      23.639 |
| GTX 1070 DX12       |          26.466 |         11.100 |      11.851 |

The walk averaged 72,483 bytes for World, 185,056 for Stitch and 47,280
across the child carts per frame. The idle shell repeated 184,096 bytes of
vector data per frame. Measure again during edits before introducing retained
layers. Live child surfaces, resize, reconnect and device reset need separate
invalidation tests.

## Whole performances

With the generated starter cartridges and `target/rack/matched/graph.json`
from the matched browser run below, use your own local fixtures from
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

## Adaptive buffer recovery, 2026-12-30

The first nine live passes below established achievable latency. Subsequent
Newport runs found intermittent failures even with scheduling hints. Keep
the current preemptive policy while investigating producer stalls. Waiting
for loss saves latency after an isolated near miss but risks the next block.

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

### Replaying a real failure

The Mac replay checked 82,053 producer observations against the recorded
policy, then recomputed the queue using callback timing, wake delays, render
costs, dispatch gaps, MIDI and edits. It uses the midpoint of the callback
read to estimate the atomic queue sample. All 21 baseline short-read counts
matched, with 13 queue or target differences across 42,678 callbacks and at
most 70 µs difference in p95. Each alternative consumes the same sequence of
costs, reusing the synthetic default if exhausted. It cannot predict changes
in OS scheduling, audio driver recovery or DSP cost caused by a policy change.

| Policy on identical Newport traces | Short reads | Missing frames |
| ---------------------------------- | ----------: | -------------: |
| Floor                              |          28 |           3584 |
| Current                            |          16 |           2048 |
| Loss                               |          17 |           2176 |

The 21 live captures include 12-lane default runs, both controller settings,
and a process-local scheduling sweep at 6, 8, 10 and 12 lanes using
`COMPUTER_AUDIO_LANES`. Ten runs passed both p95 below 10 ms and zero short
reads. Ten had short reads. One had clean audio at 11.162 ms p95. Its replay
lost a block under both alternatives. Five ALSA underruns were logged
separately. A 6.22 ms render spent about 1 µs joining workers, while a
6.76 ms render spent 4.49 ms there. Neither worker count nor late block
count alone explains the misses. The sample mixes test conditions and
does not estimate the failure rate of normal playback.

All 4,200 retriggers reached the output with 256 active voices, zero steals
and zero event queue overflows. Three runs counted 259–263 late events
including the initial 256 simultaneous note-ons. The aggregate cannot
attribute lateness to individual notes. Timing excludes hardware output.

### Controlled faults

The virtual sink follows the separation of render time and wake jitter in
[Google SynthMark](https://github.com/google/synthmark/blob/master/docs/Introduction.md).
It runs the actual linked graph, sample timeline and ring, with a virtual
publication clock. Offline voice admission avoids dependence on replay CPU
speed. Each 12-second case has 200 retriggers, periodic cable edits and a
cumulative frame clock. The 140 case alternates 139/140 requests, 160 uses
80-frame spans and 480 models shared output. The changing request case
switches 128 to 129 and back within a stream. It does not reopen a device.

| Synthetic case                                       | Floor | Current |  Loss |
| ---------------------------------------------------- | ----: | ------: | ----: |
| One skipped wake every 1.2 s, p95 ms                 | 8.757 |  11.340 | 8.757 |
| Same with held-out seed, p95 ms                      | 8.844 |  11.511 | 8.844 |
| Two skipped wakes every 350 calls, short reads       |    13 |       1 |     1 |
| Isolated skip then two nearby skips, short reads     |     6 |       0 |     6 |
| One second at 3.1 ms per 2.667 ms block, short reads |    52 |      52 |    52 |

On isolated skips Current spent 76% of frames above the minimum without
losing samples. In the clustered case its extra lead cost 13.912 ms p95
but prevented losses. Sustained overload exceeded throughput for all three.
The CSV reports elapsed time above the floor for the longest excursion
in `recovery_ms`, or -1 if still elevated at the end. It measures target
recovery, separate from audible latency. `over10ms` counts attacks at or
above 10 ms. `changes` counts target transitions over the case.

The separate Mac paced run used a real producer and worker pool, skipped
two wakes and delayed a DSP job by 7 ms while the simulated device kept
draining. Each policy missed one of 3,000 requests, kept 256 voices through
100 rewires and returned to 256 frames. Current spent 1,125 requests above
the floor and Loss spent 375. Fault timing depends on worker scheduling.

## Live MIDI and window edits, 2026-12-30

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

The player moves and resizes the SDL window programmatically while switching
a live oscillator cable through the normal patch publisher. Each run recorded
108–131 moves, 51–53 resizes and 64–66 rewires. These exercise the rendering
and audio paths. They do not exercise an OS title-bar drag loop or mouse hit
testing. Newport used a virtual X display and the real Vulkan device.

Each row shows three consecutive runs. The last two columns give the worst
per-run p99 and maximum, in ms. All nine runs held 256 voices with zero
steals, zero MIDI queue overflows and zero mixer short reads.

| Host and output                                  | Lanes | p95 by run (ms)       | Worst p99 |   Max |
| ------------------------------------------------ | ----: | --------------------- | --------: | ----: |
| M5 Pro, Metal, Core Audio 64 at 44.1 kHz         |    15 | 7.799 / 7.810 / 7.894 |     8.052 | 8.069 |
| Newport, Vulkan, ALSA 128 at 48 kHz              |    12 | 8.848 / 8.886 / 8.876 |     9.154 | 9.318 |
| i7, DX12, Realtek WASAPI exclusive 160 at 48 kHz |     8 | 9.137 / 9.132 / 9.095 |     9.353 | 9.490 |

The Mac requested `COMPUTER_AUDIO_FRAMES=64` and restored 512 each time.
Windows used `COMPUTER_WASAPI_EXCLUSIVE=1` with the Realtek digital output
temporarily enabled. The driver required aligning 144 frames to 160.
Shared mode offered a minimum of 480, already 10 ms. Exclusive mode is
opt-in and falls back to shared playback if acquisition fails. Check the
reported driver. The endpoint was disabled again after each test.

Newport's initial three passing runs used a shorter normal scheduling slice and
a CPU utilization floor for the test process only. This can increase power
use. The command below reproduces this specific host configuration.

```sh
SDL_AUDIO_DEVICE_SAMPLE_FRAMES=128 SDL_AUDIO_ALSA_DEFAULT_PLAYBACK_DEVICE=plughw:0,0 \
  xvfb-run -a -s '-screen 0 1600x1000x24' \
  chrt -o -T 200000 0 uclampset -m 1024 ./player --boot starter.kv3 --bench-midi 256
```

Two additional runs without the scheduling hints retained all 256 voices.
One passed at 8.865 ms p95. The other reached 19.346 ms p95 with five
mixer short reads (640 frames) and an ALSA driver underrun. The player
leaves scheduling policy to the host. Check ALSA stderr as well as ring
counters. A timed DSP span can exceed its duration while buffered output
still meets the deadline. Late MIDI events clamp to the next unrendered
sample. The nine passing runs saw 1–4 late events each.

The renderer drains timestamped events in timestamp and input order and
splits a vector at each event. A test checks the exact PCM of a 48-frame
gate inside a 128-frame pull. The mixer keeps queue capacity separate from
lead, grows on depletion and lets excess samples drain after clean playback.
The 160-frame exclusive stream uses two 80-frame jobs. A 128-frame ALSA
stream starts with two periods queued. The callback does no synthesis.

## Three-machine comparison, 2026-12-30

All three hosts used the same portable DSP bytes, controls, cables and Chrome
reference samples. For the remote run the Mac staged the verified manifest and
portable inputs. Each machine compiled its own executable with Odin at
`-o:speed`. Values are p50 / p99 in µs, medians of three 224-block batch
statistics following 256 warmup blocks. Each 128-frame stereo block at 48 kHz
has 2,667 µs. Offline timings keep all voices, including on overload. The last
column counts individual late blocks across all batches. Batch medians can
hide a slow batch. Host background loads were uncontrolled.

| Host                | Path        |       15 × 64 |      15 × 256 |       60 × 64 | Late / 672 per workload |
| ------------------- | ----------- | ------------: | ------------: | ------------: | ----------------------- |
| M5 Pro              | AOT auto    |     417 / 597 |   1369 / 2018 |   1587 / 2196 | 0, 0, 0                 |
| M5 Pro              | Native auto |     173 / 214 |     306 / 405 |     357 / 559 | 0, 0, 0                 |
| Newport Xeon W-2133 | AOT auto    |    929 / 1713 |   3470 / 6960 |   6623 / 8321 | 0, 672, 672             |
| Newport Xeon W-2133 | Native auto |     481 / 671 |   1493 / 2105 |   1128 / 1776 | 0, 30, 0                |
| Windows i7          | AOT auto    |   5307 / 8419 | 21465 / 34372 | 22303 / 33481 | 672, 672, 672           |
| Windows i7          | Native auto |     304 / 517 |   1128 / 1771 |   1169 / 2182 | 0, 0, 0                 |
| M5 Pro              | AOT 3       |   1148 / 1223 |   4429 / 4678 |   4546 / 4764 | 0, 672, 672             |
| M5 Pro              | Native 3    |     162 / 289 |     631 / 835 |    685 / 1208 | 0, 0, 0                 |
| Newport             | AOT 3       |   2254 / 8591 |  8635 / 26654 |  9285 / 27066 | 129, 672, 672           |
| Newport             | Native 3    |    678 / 1915 |   2565 / 6662 |   2615 / 7010 | 0, 158, 256             |
| Windows             | AOT 3       | 12853 / 14955 | 50193 / 57668 | 51612 / 59012 | 672, 672, 672           |
| Windows             | Native 3    |     493 / 737 |   1912 / 2842 |   2008 / 2947 | 0, 13, 18               |

Automatic dispatch selected 12 lanes on Newport and 8 on Windows. On the Mac
it selected 15 except for the light native run (3). The largest absolute native
PCM difference from Chrome across attack, sustained sound, rewire, release and
tail was 1.02e-6 or less. The timings exclude rendering, compilation and UI.
AOT measurements preceded the native copy removal. The Windows AOT disparity
still needs separate investigation.

### Earlier paced edits and device reserve

The producer fills two device periods (at least two vectors) plus a scheduling
vector. As the queue drains it can add one more vector, or two if emptied.
At 128 frames this is 384–640 frames of lead (8–13.33 ms). This can increase
input latency. The callback only reads ready samples. The mixer keeps held
notes and timing history across a rewire of unchanged processors and defers
cost-based parallel voice stealing while a full extra request is ready.

A separate high-priority timed consumer drained the production ring while
the control thread changed a cable 25 times over 750 requests. On Windows
this test clock spins to avoid coarse sleep rounding. Production callbacks
never spin. Three native trials per workload, one portable trial. These are
simulated device requests, separate from physical speaker or MIDI tests.

| Host    | Native short reads, 64 + 256 | Native voices left from 256 | AOT voices left from 64 / 256 |
| ------- | ---------------------------: | --------------------------- | ----------------------------- |
| M5 Pro  |                     0 / 4500 | 256, 256, 256               | 64 / 256                      |
| Newport |                     0 / 4500 | 256, 211, 256               | 64 / 46                       |
| Windows |                     0 / 4500 | 256, 256, 256               | 21 / 21                       |

Every native run retained all 64 voices at the lighter load. AOT also had
zero short reads in this probe, with substantial overload shedding. An
earlier two-period native trial had 5 short reads in 750 on Newport at 256
voices. The Windows sleep-based clock woke over a full period late hundreds
of times, so exclude that earlier run.

The Mac Chrome test captured 452,864 idle frames, 742,400 during cable
changes and viewport resizes, and 518,656 with 64 held voices. The muted
AudioWorklet reported zero missing frames and one slow held-note block.
The rewired profile reloaded in Chrome and round-tripped through all 15
native panes with its 22 cables intact. The four-pane Metal frame hash
matched across fully native, mixed and forced Wasm runs, including a
deliberately changed library in a disposable copy.

## Reproduce

From computer/ with the [starter desktop built](../../../README.md#stitch-audio-racks),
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

The o1, o2, o3 and host profiles compile generic O1/2/3 and host O3 respectively.
Every variant uses fresh process-local images, with no shared cache entry.
The control profile is restricted to the exact local benchmark modules in
the generated manifest. It leaves interruption enabled and removes compiler
cost instrumentation at generic O3 to measure its contribution. Never use
this control to run a downloaded module.

## Earlier matched-copy experiment on Apple M5 Pro

Each cell gives p50 / p99 in microseconds, median of three batch statistics.
Each batch has 224 stereo blocks of 128 frames at 48 kHz after 256 warmup
blocks. The deadline is 2,667 µs. Offline renders keep all voices. The first
two columns use the 15-processor starter. The last has four independent copies
with 60 processors total. Compilation, UI and output device time are excluded.

| Runtime and lanes            |    64 notes |     256 notes |  64 notes × 4 | Late blocks per 672, in order |
| ---------------------------- | ----------: | ------------: | ------------: | ----------------------------- |
| Chrome 3                     |   265 / 310 |   1015 / 1110 |   1050 / 1185 | 0, 0, 0                       |
| WasmEdge 1                   | 3101 / 3259 | 12305 / 12754 | 12449 / 13254 | 672, 672, 672                 |
| Linked Odin 1                |   517 / 542 |   2056 / 2098 |   2101 / 2151 | 0, 0, 0                       |
| WasmEdge 3                   | 1168 / 1216 |   4493 / 4647 |   4596 / 4744 | 0, 672, 672                   |
| Linked Odin 3                |   184 / 199 |     723 / 740 |     746 / 779 | 0, 0, 0                       |
| WasmEdge auto (15, 15, 15)   |   383 / 560 |   1299 / 1943 |   1600 / 2215 | 0, 0, 0                       |
| Linked Odin auto (5, 15, 15) |   130 / 137 |     333 / 409 |     329 / 423 | 0, 0, 0                       |

The comparison checks 64 attack blocks, then 16 blocks each after the measured
batches, after moving oscillator B from pulse to sine, on note-off and after
32 more release blocks. Largest absolute delta against Chrome was 2.39e-7 for
linked three-lane execution and below 3e-6 across the lane sweep. The tolerance
is 1e-5. The output reaches the clamp. This test does not prove headroom or
compare every intermediate signal.

The extra windows caught a 0.016892 peak difference immediately after rewiring.
The browser prepares a mailbox with a zero-frame render. The shared chip now
retains its pending transition until a sample is actually written.

## Where time goes

- Before extracting the shared packet code, generic O1/O2/O3 took 4625,
  4733 and 4566 µs at 256 voices on three lanes. Host O3 took 3994 µs.
  Another build ran during part of that sweep. Treat the host difference as
  directional. Changing the runtime optimization flag alone leaves cached
  compiled code unchanged.
- On the shared packet build the generic O3 pair took 4961 µs with metering
  and 3134 µs without it. Both missed all 672 heavy deadlines. The same
  comparison for 64 notes was 1226 versus 811 µs. Neither result identifies
  NaN canonicalization as the cause. ARM64 disassembly of the earlier
  rack_6 module showed scalar FP multiplies and adds interleaved with loads
  and integer adds. With and without gas instrumentation the optimized IR
  contained the same 229 lines matching constrained FP operations. Disassembly
  grew from roughly 11,700 to 32,000 lines with metering. Static sizes alone
  cannot establish time spent executing that code.
- The bridges probe runs one isolated processor at a time with fixed controls,
  silent inputs and the real packet sizes. It reports medians of five batches
  of 512 calls. On oscillator 6, copies took 74 ns, budget reset 10 ns and
  function lookup 15 ns. A zero-frame named call took 1185 ns versus 1154 ns
  with a cached function. The whole zero-frame bridge took 1292 ns versus
  4264 ns for 128 frames. Zero frames still runs configuration. These timings
  overlap and must not be added. The two oscillators, wave, mixer and envelopes
  each took about 4 µs per full call. Scope took 10.9 µs once per block.
  A 256-note rack makes 14 × 256 polyphonic calls plus the mono scope.
  Batching voices per processor is a better experiment than caching names.
- In a separate 128-block automatic dispatch probe at 256 notes, p99 time
  from the submitter finishing its last local job until dispatch returned was
  113 µs for WasmEdge and 198 µs for linked Odin. This includes
  uneven job completion and scheduler delays.

### Earlier output under edits

The paced probe uses the real mixer, workers and render ring. A timed consumer
substitutes for hardware. It toggles an oscillator wire 25 times across 750
requests. Live overload handling stays enabled. One run at automatic width
gave the following short reads. All requested voices survived.

| Policy                     | WasmEdge 64 / 256 | Linked 64 / 256 |
| -------------------------- | ----------------: | --------------: |
| Periodic one-block reserve |            6 / 13 |           0 / 6 |
| Eager two-block reserve    |             0 / 0 |           0 / 0 |

The policies vary both wake timing and queue depth. Another block can add
2.67 ms of input latency. Counts varied across runs. With three lanes,
WasmEdge retained only 102 of 256 notes in the periodic run and 105 in the
buffered run. Linked retained all 256. A low short-read count alone can hide
dropped notes. No physical output or other OS was measured in this study.

The rebuilt Chrome AudioWorklet also ran the idle, edit and held-note tests
with zero missing frames across 453,632, 741,760 and 532,992 frames
respectively. One slow vector occurred with 64 notes held. Its 384-frame
lead covered that delay. This uses a muted output and a separate browser
policy.

## Historical context

Recovered from the Stitch-42 handoff, in the same column order. These are old
medians in µs and were not rerun. The earlier bridge attributed about 96.6%
to execution, 2.9% to copies and 0.6% to budget reset. Those numbers belong
to that implementation.

| Earlier implementation                    |   64 |  256 | 64 × 4 |
| ----------------------------------------- | ---: | ---: | -----: |
| Wasmtime default, three lanes             | 1147 | 4652 |   4631 |
| Wasmtime optimized, three lanes           |  213 |  817 |    877 |
| Chrome, three lanes                       |  270 | 1040 |   1080 |
| Wasmtime optimized, automatic (5, 15, 15) |  152 |  413 |    465 |
| Harrhy 61c322f3, WasmEdge three lanes     | 1132 | 4431 |   4482 |

The historical Wasmtime audio configuration disabled forced NaN
canonicalization for import-free local DSP only. The relevant source was
machine.rs at recovery/stitch-42-handoff, commit 8b109386. WasmEdge uses a
different compiler and the historical result does not justify a global FP change.

## Trust boundary

The [desktop build](../../../README.md#trusted-desktop-cartridges) supplies
the local cart directories. It checks portable siblings against fresh builds
before generating the DSP factory table. The desktop authorizes installed
library bytes before loading them. No boot file, saved patch, remote client
or browser can register a native factory. Treat the installation directory
as trusted. Native crashes or infinite loops can affect the entire player.

## Desktop playback and held voices, 2026-12-30

The earlier 211/256 run had no decision trace. Repeating under load on Newport
showed the same failure. At an estimated 2642 µs per block the mixer cut 50
notes, with zero attack skips. The old policy started cutting at 94% of
2667 µs and resized toward 80%. A short scheduling stall could move the
40 ms average across that threshold permanently ending notes.

The native mixer now integrates time lost against the full deadline while
the queue is low. Each stall contributes at most half a block. Catch-up
pays that time back, and restoring the reserve clears it. A held chord must
owe a quantum and still exceed the deadline after a 20 ms recovery window.
A graph estimated at twice the deadline can shed sooner. The recovery target
still leaves 20% headroom. New-note admission, legacy DSP channel count and
browser pressure remain separate. A low ring can grow by one vector, two when
empty. For a 128-frame period the target starts at 384 frames and can grow
to 960 (20 ms) for the lifetime of that stream.

Six runs of `target/rack/compare linked paced` per host, each with 64 then
256 notes, 25 edits and 750 requests per chord, retained every voice. There
were zero short reads in 9000 requests per host. The synthetic consumer
woke a period late once on Mac and once on Linux.

For the device runs the Mac prepared the portable catalog and verified
registry, then each host compiled its player, native libraries and DSP code.
Linux and Windows used a standalone export. Default, Sweep and starter boots
were also checked outside the build on those hosts. The starter reported
15 native panes, 15 native processors, 22 cables and zero pane faults.

Run the following with the VCV starter installed, substituting player.exe
on Windows and the path to starter.kv3 inside a standalone package.

```sh
target/desktop/player --boot tools/verify/rack/starter.kv3 --headless 30 --test-playback 64
target/desktop/player --boot tools/verify/rack/starter.kv3 --headless 30 --test-playback 256
```

After rendering 30 frames the test runs audio alone and alternates a waveform
cable 24 times over 96,000 consumed frames. The probe attenuates output to
0.005 peak without changing system volume. Each host played 64, 256 and 256
notes. All nine runs reported nonzero PCM, no stolen voices, no late callbacks
and no missing frames after startup.

| Host           | Audio path                   | Period in 48 kHz frames | MIDI to callback, ms | Startup silence, frames per run |
| -------------- | ---------------------------- | ----------------------: | -------------------: | ------------------------------: |
| Mac Metal      | Core Audio built-in speakers |                     558 |            39.4–39.8 |                               0 |
| Newport Vulkan | ALSA PCH analog              |                    1024 |            67.0–67.4 |                               0 |
| Windows DX12   | WASAPI Realtek digital       |                     480 |            34.3–35.0 |                             960 |

Newport still exceeded the DSP quantum 110 and 128 times in the heavy runs.
The ring absorbed those spikes. The driver negotiated a longer period there.
Windows started with all playback outputs disabled. The Realtek endpoint was
temporarily enabled and returned to disabled afterward. Callback timings
exclude hardware buffering. These tests do not measure sound in air or
exercise simultaneous interactive GPU rendering.
