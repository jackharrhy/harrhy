# XM mixer results on E1M777

The fastest sample-exact implementation here uses the existing floating-point phase and mixes four frames at once on arm64 and amd64. The dry mixer beat libxmp on Newport and narrowly on Windows. libxmp kept the lead on Mac. The editor pays an additional cost for track scopes.

## Longer comparison

Each cell reports the median block mean / median block p99 in microseconds over nine shuffled laps. [Individual runs](phase.csv) include whole-loop time per block, including harness overhead, in wall_us. Each lap used a fresh process per case with the same private XM at 48 kHz stereo. We excluded opening, the first 750 pulls and the final partial block. That leaves 85,336 timed pulls of 128 frames per run. We compared output separately through the padded ending.

| Case                |        M5 Pro | Newport Xeon W-2133 | Windows i7-6700K |
| ------------------- | ------------: | ------------------: | ---------------: |
| Previous span mixer | 1.332 / 2.167 |      5.317 / 10.507 |    4.049 / 7.100 |
| Current dry         | 1.060 / 1.542 |       2.649 / 5.003 |    2.180 / 3.500 |
| Current with scopes | 1.132 / 1.709 |       2.813 / 5.177 |    2.333 / 3.700 |
| libxmp 4.7.4        | 1.005 / 6.458 |      2.977 / 20.332 |   2.275 / 14.600 |

The dry mixer won 0/9, 9/9 and 7/9 paired laps respectively. With scopes it won 0/9, 9/9 and 1/9. The scope case publishes per-track pages and acquires them at 30 Hz. It excludes drawing and FFT. libxmp uses buffered playback with linear interpolation followed by PCM16-to-float conversion. Some calls are too short for the timer to resolve. Compare means for throughput and p99 for callback cost. The two engines produce different audio.

These are offline measurements. Newport had a single slow dry pull of 2,168 µs against a 2,667 µs period. A lower p99 does not guarantee glitch-free playback. No hardware output latency was measured.

## What changed

The [sampler](../../../shared/song/sampler.odin) advances through forward and reflected spans. The scalar sampler handles the exact turn, clamped endpoints and wrapping. Silent voices continue advancing phase, age and modulation time without fetching sample pairs in the span. Muted tracks still supply pre-mute traces on request. Four-frame batches use scalar-order additions, packed interpolation and a shared pair of stereo vectors for scopes and output. Non-unity gain, short tails and other targets retain scalar interpolation. This optimization applies to the single-bus XM path. XRNS and processor graphs retain their bus mixer.

The [regression tests](../../../shared/song/scopes_test.odin) compare the sampler state, stereo output and trace with scalar stepping. The exact turnaround caught a one-past-end read during development. On each host, before, dry and scopes produced matching PCM hashes over 86,087 pulls, including the last padded block. The separate Mac libstitch test compared 11,019,136 frames, exercised 32 document edits and observed live render p99 of 6 µs and FFT plus ten scopes p99 of 42 µs.

## Count work, then check timing

Following [Gregg's active benchmarking method](https://www.brendangregg.com/activebenchmarking.html), we checked the loaded paths, compiled vector operations, sample correctness and process-scoped counters. Three separate Newport perf stat runs per case used user-mode counters over the long drive including startup and sorting. Numbers are medians in millions. They cover more work than the timed render intervals.

| Case        | Cycles | Instructions | Branches | Branch misses |
| ----------- | -----: | -----------: | -------: | ------------: |
| Previous    |  1,616 |        4,432 |      737 |          3.54 |
| Current dry |    891 |        1,858 |      163 |          2.96 |
| libxmp      |    913 |        2,571 |      166 |          1.81 |

Retired instructions fell 58% and branches fell 78%. The small gap in cycles against libxmp gives less confidence in the size of the timing advantage. More work on the Mac should start with a native profile. Newport counters cannot explain the remaining Mac gap.

## Short experiments

The phase and scope series each use seven shuffled laps of 180 seconds with 66,750 measured pulls after warm-up. In the phase series, control uses reverse and silent spans, quad uses forward unrolling, and new uses the initial dry SIMD implementation. q16 and q32 round phase and pitch increments to 16 or 32 fractional bits. They were isolated experiments. Relative RMS is the RMS of the error divided by the RMS of the reference signal.

| Phase series, mean µs |   Mac | Newport | Windows | Relative RMS error |
| --------------------- | ----: | ------: | ------: | -----------------: |
| Scalar control        | 1.204 |   4.506 |   3.230 |                  0 |
| 16 fractional bits    | 1.043 |   3.721 |   2.984 |            0.04403 |
| 32 fractional bits    | 1.018 |   4.692 |   3.059 |        0.000001283 |
| Initial dry SIMD      | 1.062 |   2.871 |   2.171 |                  0 |

Both quantized cursors changed the output. Absolute peak differences were 0.19125 and 0.00000947. Neither variant is in the mixer. In the scope series, dry1 and scopes1 use the initial dry-only vectorization. dry2 and scopes2 use the production implementation. Monitored means went from 1.551 to 1.196, 5.207 to 2.911 and 3.993 to 2.337 µs respectively.

For a repeat using the repository harness, build the [normal replay targets](README.md) and stage the previous build separately as described in [the import notes](IMPORT.md). Use the same XM for both. The compare executable accepts whole seconds, so 229 seconds is a close repeat of the long test. Run odin with and without REPLAY_LIVE=1 and xmp with that variable unset. Leave REPLAY_IMPORT_XMP unset throughout. The archived long run used a local C driver with 86,086 pulls and a separate end-of-song check. The private input and scratch variants are excluded.
