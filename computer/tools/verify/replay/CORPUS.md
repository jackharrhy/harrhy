# What slows XM playback on Apple Silicon?

These measurements predate integration. The EEx, slice and FLAC failures below are regression cases in [the current suite](README.md). To reproduce the direction experiment on a disposable checkout, run `git apply --unidiff-zero tools/verify/replay/direction.patch` from `computer/`.

The M5 Pro benefits from moving the direction choice outside the four-frame loop. Keep that change experimental. It costs time on the Xeon, offers little on Windows and has no intended effect on the XRNS bus mixer. All results are offline, with the native graph built from Odin and a 48 kHz stereo output. No hardware latency or audible playback was measured.

[Per-file comparison](workloads.md) · [Long playback](authored.csv) · [Short playback](workloads.csv) · [Public tests](probes.csv) · [Sources and SHA-256](probe-sources.tsv)

## Method and limits

There are 27 XM and 13 XRNS files. Three are local songs, 14 are generated engineering workloads and 23 are public test projects. Treat those groups separately. Only one of the three songs is an authored XRNS. This collection is too small to estimate performance across an artist's whole library.

- Before uses the span mixer before reverse spans and silent handling. Current is the exact SIMD mixer from the [last pass](PHASE.md). Split uses [this experimental diff](direction.patch) selecting forward or reverse once per span with an Odin compile-time argument. The shipping code was left alone.
- Long runs used seven interleaved laps with E1M777 for 229 seconds, mini1111 for 62 seconds and the local XRNS for 90 seconds. The short set used five interleaved laps of 24 seconds per XM and 12 per XRNS. We excluded loading and two seconds of warm-up. The [harness](corpus.py) checked the SHA-256 of every rendered block as one continuous stream across the three Odin builds on each machine over the corresponding duration.
- Newport had other activity and a noisy first pass. We restricted our own longer runs and public probes to logical CPU 5. The other hosts ran with their normal scheduling. There was no change to CPU power settings. Numbers are medians of lap means. Very small differences are inconclusive.
- Native XM references were libxmp with linear interpolation and libopenmpt. The XRNS reference was xrns-player. The output signals and feature sets differ. Use the external measurements as cost comparisons only.
- All 17 local and generated inputs yielded matching Odin output in the timed windows. The Windows reference xrns-player process exited with 0xC0000005 on 11 generated runs, five each on columns and sparse and one on bounce. The CSV only contains completed runs. The current Odin build had one 3.84 ms pull during the longer Windows XRNS comparison. Offline outliers include OS scheduling.

## Apple CPU evidence

Following [active benchmarking](https://www.brendangregg.com/activebenchmarking.html), we recorded CPU Profiler traces with Xcode xctrace on an M5 Pro in separate processes from the benchmark. The driver repeated 85,000 pulls of E1M777 per pass with no audio device. It reopened the Odin song or restarted the libxmp module. Sample weights came from the cpu-profile table, resolving frame and backtrace references. Percentages use named leaves. No comparison of raw cycle totals between recordings of different lengths.

| Recording |   Rows | Largest leaf by cycle weight        | Weight |
| --------- | -----: | ----------------------------------- | -----: |
| Current   | 13,555 | playback::render                    | 96.11% |
| Split     | 16,775 | playback::render                    | 95.91% |
| libxmp    | 20,622 | 8-bit mono linear mixer into stereo | 83.60% |

The current dry SIMD loop at image offsets 0x3e0d4 through 0x3e1c0 accounted for 72.6% of named weight in that build. The arm64 disassembly showed a comparison, mask creation, two reflected-position subtracts and two selects even on forward spans. The split forward loop at 0x3dfd0 through 0x3e0a0 removed those seven instructions, reducing the loop body from 60 to 53 instructions. The split keeps all sequential double-precision increments and packed interpolation. libxmp instead used [integer linear interpolation](https://github.com/libxmp/libxmp/blob/5d4f6aa2c7dcdf8e9cd8129fe579d45b36a302da/src/mix_all.c#L48-L59). The Apple trace concentrated many samples at single PCs, so the direct A/B is stronger evidence than assigning a cost to any one instruction.

Split beat current in seven of seven longer Mac laps on both XMs, by 9.7% and 9.4% on medians. Against libxmp it won all seven E1M777 laps and four of seven mini1111 laps. The latter means differ by just 0.003 µs. On Newport the split was 9.1% and 12.6% slower than current. Windows differed by less than 0.3%. In the short set, the previously implemented optimizations beat before on 9/10 XMs on Mac, 9/10 on Newport and 10/10 on Windows. On Mac, split beat current on all ten. Mostly silent and three-sample ping-pong inputs remained slower than libxmp. Its [mixer](https://github.com/libxmp/libxmp/blob/5d4f6aa2c7dcdf8e9cd8129fe579d45b36a302da/src/mixer.c#L638-L703) can advance a silent channel by an entire run. Our cursor still steps in scalar order for exactness.

## Online cases and compatibility gaps

We used [OpenMPT's XM diagnostics](https://wiki.openmpt.org/Development%3A_Test_Cases/XM) and Renoise forum reports on [hi-hat volume](https://forum.renoise.com/t/bug-vol-command-is-ignored-on-added-columns-when-using-fx-commands/67518), [sample routing](https://forum.renoise.com/t/fixed-3-5-2-sync-issues-with-instruments-that-have-multiple-samples-when-using-multiple-dsp-chains/76702) and [wave generation](https://forum.renoise.com/t/help-with-custom-wave-synth-renoise-tool/66771). No public module data is included in this report.

The [short driver](probes.c) measures up to 7,500 blocks starting at the first pull, omitting the final incomplete block from timings. The [runner](probes.py) compares complete Odin output signatures, including that final block, and the number of complete blocks across builds. All 20 accepted inputs matched on each host. One diagnostic was silent. The split had lower median cost on all 16 audible public XMs on Mac, by 8.6% at the median across files. This is a throughput test, not a reference render conformance pass.

- The XM reader handles EDx note delays but drops EEx pattern delay. On Mac, E90, PatternDelay-NoteDelay and DelayCombination ended at blocks 719, 351 and 89. libopenmpt ended at 1,395, 2,988 and 135. Each contains one EEx. At the recorded speeds the omitted durations are 675, 2,636.72 and 45 blocks, accounting for each discrepancy to one block. Do not rank engines by time to song completion.
- The volume test with local effects has 35 sample slots, 34 marked as aliases, and a single embedded FLAC. The importer reported SMP loop. Both waveform projects reported unsupported or invalid FLAC on 32-bit, 842-frame samples. This does not establish that every 32-bit FLAC is unsupported. The three files failed to open on all builds. No silent substitution.
- For a repeat, stage before, current and split beneath a private test directory with graph libraries and the same compare executable in each. Put the three local songs under inputs as e1.xm, mini.xm and original.xrns, and run loads.py against that directory of inputs to add the noise workloads. Place corpus.py at the root and run with --long for the longer pass. Use a separate tree for the public suite, with probes.py at the root and probes.c compiled as probe against the same static libxmp in each build directory. Keep trusted fixtures separate from game sources.
