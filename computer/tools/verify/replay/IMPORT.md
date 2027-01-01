# Native module import and display measurements

See the [reverse spans, SIMD and fixed-point follow-up](PHASE.md) for the latest XM measurements.

This follow-up uses the existing playback graph and a native import experiment. See [the individual runs](import.csv) and [original methodology](README.md). Each value below is the median of three block means in microseconds for a stereo 128-frame pull at 48 kHz. Each run has 66,750 timed pulls after warm-up. We rotated test order. These are offline wall times.

| Case                                               | M5 Pro | Newport W-2133 | Windows i7-6700K |
| -------------------------------------------------- | -----: | -------------: | ---------------: |
| E1M777, original Odin                              |  4.838 |         16.100 |           13.253 |
| Odin with cached loop bounds and span mixing       |  1.314 |          5.357 |            4.094 |
| libxmp import into the same optimized graph        |  1.312 |          5.271 |            4.099 |
| Optimized Odin with per-sample atomic scope writes |  1.597 |         10.470 |            9.404 |
| Optimized Odin with scope pages                    |  1.510 |          6.221 |            5.027 |
| libxmp playback reference                          |  0.980 |          2.672 |            2.292 |
| libopenmpt playback reference                      |  1.383 |          4.603 |            3.801 |
| XRNS, original Odin                                | 13.694 |         39.994 |           36.509 |
| XRNS, cached loop bounds                           | 10.474 |         27.939 |           28.502 |

The atomic scope row uses the first pass. All other rows use the second pass. The atomic pass used a slightly earlier importer that differed in inactive envelope flags. The scope cases use the built-in reader in both passes. Dry times also vary between passes. The Mac scope change is small enough to warrant caution. We discarded and reran both Windows passes with absolute executable paths after a relative path selected the new DLL during baseline timing. We checked the two DLL hashes against the builds.

The original Mac sample profile had 1,477 leaf observations in sample and 580 in read32 out of 2,496. The loop bounds and mode are now read when the voice starts. Dry XM mixes contiguous spans per voice and uses the ordinary scalar sampler at boundaries. Loop turns, fractional positions, bus gains and muting stay in the same renderer. XRNS keeps the multibus path.

In the second pass each host matched the original Odin full-playback PCM digest and block count for both inputs, including the XM import and scope variants. The external renderers produce different audio. Buffered libxmp wins on mean time but its p99 is 6.25 / 20.88 / 16.10 µs versus 2.08 / 10.64 / 7.10 for dry Odin. The Mac recorded one 2.94 ms scope pull and one 4.87 ms XRNS pull above the 2.67 ms period. Windows recorded one 4.38 ms XRNS pull above it. This experiment cannot identify device underruns.

## Scope handoff

[Dn-FamiTracker](https://github.com/Dn-Programming-Core-Management/Dn-FamiTracker/blob/c5b6f35359cab5bc3420890e2e54c97830eff1e8/Source/VisualizerWnd.cpp#L278-L337) publishes completed scope blocks. [OpenMPT](https://github.com/OpenMPT/openmpt/blob/d11e2f5b83686aba96e8d100fa25463ba819e5f7/mptrack/MainFrm.cpp#L738-L767) drops obsolete timed notifications against device position. [MilkyTracker](https://github.com/milkytracker/MilkyTracker/blob/e3ceb05105e8c5bdc907d6451245bf5a1926b1f9/src/tracker/PlayerController.cpp#L1272-L1355) reconstructs a channel trace from recorded mixer state on demand.

Our waveform tap keeps full-rate mono samples per lane, before mute. The renderer owns one page, the UI owns one and a mailbox holds the third. One atomic exchange publishes all lanes every 512 frames. The single UI reader calls st_scope_begin once per draw and reads only visible lanes. The mixer can replace an unread page. Three pages take 192 KiB for 32 lanes. A scope shows a 10.67 ms window at 48 kHz. A 30 Hz display can miss a transient between windows. Continuous peak meters and display synchronization to the device clock would need their own summaries or timestamps.

The scope benchmark latches at a simulated 30 Hz without drawing. The separate Mac [libstitch test](../../../libstitch/tests/xm.c) read the FFT and ten lanes 6,886 times at that cadence, with p50/p95/p99 of 28/31/37 µs per read. Live block p95 was 5 µs. The full and live graphs matched for 11,019,136 frames including restart. No AppKit painting or real audio device is timed here. This change covers libstitch XM lane scopes. The downstream Stitch FFT monitor is independent.

## Import boundary

[libxmp 4.7.4](https://github.com/libxmp/libxmp/tree/5d4f6aa2c7dcdf8e9cd8129fe579d45b36a302da) is optional for native asset tools. [odin-c-bindgen](https://github.com/karl-zylinski/odin-c-bindgen/tree/379291f78545c6cfd9b4c310b47a2c6dd2a34a70) generated core/xmp/xmp.odin from include/xmp.h and bindgen.sjson. The adjacent module.odin owns the handle and exposes borrowed event slices. The tracker adapter copies data into the song writer's arena, closes the C context and uses the existing bank checks. The shared composition compiler can take the reader as an argument. No third-party player runs in the graph.

The Mac inspect tool compared the complete packed PCM16 bank for E1M777, including 44 orders, 40 patterns, 10 channels, 39 instruments and 13,661 cells. It matched byte for byte. A dense document edit and undo regenerated the original bank. A synthetic MOD checks shared patterns and a playable pulse. This establishes neither a lossless source round trip nor general MOD, S3M or IT compatibility. The normalized commands lose source distinctions. Unsupported secondary effects, envelopes and pitch approximations have warnings. Stereo, synthesized, reverse and sustain-loop samples are rejected. Keep the original XM document for editing and export, portable XM reader and XRNS reader. No alternate editor or automatic routing of new formats in Pattern.

For native tool testing, put the pinned libxmp.a in a library search directory and run from computer/ on Mac.

```sh
odin build tools/song -out:target/song-xmp -define:COMPUTER_LIBXMP=true "-extra-linker-flags:-fuse-ld=/usr/bin/ld -L$XMP_LIB"
odin test core/media/tracker -vet -strict-style "-extra-linker-flags:-fuse-ld=/usr/bin/ld -L$XMP_LIB"
odin run tools/verify/replay/inspect "-extra-linker-flags:-fuse-ld=/usr/bin/ld -L$XMP_LIB" -- "$XM"
```

For replay, retain a baseline compare executable and graph library from the original 7201599a harness in a separate before/ directory before rebuilding. Use build.sh with the desired targets. In a private staging directory place before/, the new executable and graph library, matrix.py, test.xm and test.xrns. Run python3 matrix.py from there. The script checks PCM locally and prints only aggregate results. The atomic variant was an intermediate build. The current source measures the page implementation.
