# Tracker replay conformance

Run from `computer/` with the local engineering fixtures listed in [probe-sources.tsv](probe-sources.tsv). The runner verifies each input digest. It never downloads projects or writes audio.

```sh
odin build core/media/probe -o:speed -out:target/replay-probe
python3 tools/verify/replay/conformance.py target/replay-probe "$INPUTS" "$LIBOPENMPT"
```

The XM gate compares row starts and duration with libopenmpt at 48 kHz. It also checks the E90 and pattern-delay retrigger waveforms and requires silence for the out-of-range note delay. The XRNS gate checks that both sample banks open, produce signal, agree on transport events and finish without voice drops. Use the probe with a matching Renoise WAV for an independent XRNS mix comparison. Use [the device and execution checks](../song/README.md) for Pattern.

## Historical offline measurements

Start with the [Apple Silicon profile and 40-file study](CORPUS.md). The earlier [SIMD and fixed-point tests](PHASE.md) explain the baseline.

See the [follow-up import, mixer and scope measurements](IMPORT.md) for the optimized builds.

Worktree computer-replay, based on 7201599a. The [45 playback runs](results.csv) cover one private XM (E1M777) and one private XRNS. All inputs stay outside the source tree. This directory is an isolated experiment. No library is linked into the shipped desktop.

## Playback

Each cell shows the median block mean and median p99 in microseconds across three independent runs. A 128-frame stereo block at 48 kHz lasts 2,667 µs. Each process plays 180 seconds from the beginning. The first two seconds warm up the renderer, leaving 66,750 measured blocks per run. The driver changes engine order between laps, loads the input into memory before timing open, and measures each render call on a monotonic clock. Signal analysis runs outside the timer. All timings include any output format conversion. The Odin render includes a C boundary and context setup. Its open includes import, packing to PCM16, inspection and graph preparation.

| Input and implementation |            M5 Pro |       Xeon W-2133 |          i7-6700K |
| ------------------------ | ----------------: | ----------------: | ----------------: |
| XM · Odin                |       4.88 / 6.63 |     16.82 / 32.55 |     13.64 / 33.70 |
| XM · libopenmpt          |       1.40 / 3.17 |      4.61 / 11.03 |       3.72 / 8.60 |
| XM · libxmp              |   **0.98** / 6.46 |  **2.58** / 18.16 |  **2.30** / 16.60 |
| XRNS · Odin              | **13.67** / 19.88 | **41.42** / 81.17 | **37.36** / 83.20 |
| XRNS · xrns-player       |     72.39 / 89.29 |   193.14 / 333.97 |   170.48 / 303.20 |

Each target completed 1,001,250 timed calls. Windows recorded six calls longer than the block period. Three were Odin XM (24.50 ms maximum), one was Odin XRNS (8.81 ms) and two were xrns-player (32.76 ms). The final Mac and Newport passes had zero. An earlier Mac build recorded one 2.93 ms Odin XRNS call. These are offline wall times, including descheduling. No audio device or real-time deadline was involved.

libxmp has the lowest average XM cost. Its buffered player hands out parts of an internally mixed frame, and its p99 exceeds libopenmpt on every host. libxmp returns signed 16-bit stereo and the driver converts to float. libopenmpt uses float, linear interpolation and disabled ramping. The other two players retain their own mixing policies.

## Accuracy and replacement decisions

- The existing full-song Odin probe checked E1M777 against a separate local libopenmpt 0.8.11 build. All 4,437 rows matched at the same frame, total 11,019,112 frames. Waveform cosine was 0.967905 and row energy-root cosine was 0.999126. Timing agrees better than the mix. libxmp also produced different levels and active-block counts. Keep libopenmpt as an XM reference. No editor round trip or migration was tested.
- The Odin XRNS probe played 10,686,000 frames with 8,859 notes started and zero dropped voices. It warned about cubic interpolation, modulation and effect approximations. Across the timed portion, Odin peaked at 1.0 and xrns-player at 2.400628, with RMS 0.367386 and 0.413747 respectively. The same-engine peak, RMS and active-block counts agreed across hosts to printed precision. A Renoise export is still needed to score fidelity. Speed alone does not establish correctness.
- Keep one editable graph. There is little performance incentive here to add another runtime. The strongest candidate for reuse is an offline import adapter for additional formats, with separate coverage for pattern identity, instruments, effects, automation and round trips.

## Swift converter

Median end-to-end CLI milliseconds over three processes per step, including file I/O. This separate SwiftPM release build is outside the playback derivation. Windows used Ubuntu under WSL2 for this converter alone. All Windows playback timings came from a native executable.

| Operation               |    Mac | Newport | Windows under WSL2 |
| ----------------------- | -----: | ------: | -----------------: |
| XM to XRNS              | 105.20 |  393.49 |             326.74 |
| XRNS to DAWproject      |  68.07 |  265.66 |             200.91 |
| DAWproject back to XRNS |  42.18 |  192.66 |             150.51 |

All three conversions of E1M777 produced 41 physical patterns, 44 orders and 43 embedded samples. The converter rejects direct XRNS to XRNS. The intermediate DAWproject round trip changed the private XRNS from 9 patterns to 28 for the same 28 orders. The returned XRNS had none of the original 11 embedded sample files, 649 effect-column elements, 13 track mute entries or 3 audio plugin devices. These are structural counts. Some effects may have been translated to other constructs. The round trip cannot preserve this project for editing.

## Reproduction

Use an Apple Silicon Mac with sandboxed Nix, flakes and the computer flake lock. The probe uses the committed flake's Darwin Odin, pinned nixpkgs and Clang. Linux and Windows use pinned Zig as the C/C++ cross toolchain with the same Odin compiler. This avoids a private SDK dependency for this probe. The official World packages have their own target toolchains. The benchmark does not build World.

1. Use clean, source-only checkouts of [OpenMPT](https://github.com/OpenMPT/openmpt), [libxmp](https://github.com/libxmp/libxmp), [xrns-player](https://github.com/brucelevis/xrns-player) and [xrns-dawproject](https://github.com/douglas-carmichael/xrns-dawproject) under ~/repos/contrib with the directory names and pins in stage.py. The sparse checkout patterns used for each are in sparse.txt. The staging script fixes two C prototypes and removes the two x86-only denormal settings on every platform. The build checks the staged source hash.
2. From computer/ run the commands below. The build needs the flake dependencies available. Once cached the playback derivations run offline. Only the small source set goes into the builds. Supply songs at execution time. Copy each target directory to the corresponding machine and run from there.

```sh
bash tools/verify/replay/build.sh mac linux windows
cd target/replay/mac
python3 run.py --xm /absolute/input.xm --xrns /absolute/input.xrns
```

3. For optional conversion tests, from computer/ run the following with a local Swift toolchain.

```sh
swift build -c release --package-path target/replay/converter
python3 tools/verify/replay/run.py --swift target/replay/converter/.build/release/xrnsdaw --xm /absolute/input.xm --xrns /absolute/input.xrns
```

Use only trusted local inputs. The benchmark loads the libraries in process and offers no isolation for arbitrary downloaded modules.
