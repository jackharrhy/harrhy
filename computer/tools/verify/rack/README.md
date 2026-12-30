# Trusted cartridge execution study

The M5 Pro results support an opt-in native target for reviewed, built-in
cartridges. The rack remains portable. Both loaders run the same Odin packet
code with the same pin order, controls, MIDI state and buffer copies. Only the
test executable links DSP kernels. The desktop continues to use metered,
interruptible WasmEdge AOT. The browser runs Wasm.

## Reproduce

From computer/ with the [starter desktop built](../../../README.md#stitch-audio-racks),
run these commands separately on an idle machine. Keep the browser capture and
the native run on the same build. These commands use Chrome and a local player.

```sh
node tools/verify/rack/roundtrip.mjs
node tools/verify/rack/browser.mjs target/desktop/play --vcv --matched
node tools/verify/rack/build-native.ts
env COMPUTER_AUDIO_LANES=3 target/rack/compare production
env COMPUTER_AUDIO_LANES=3 target/rack/compare linked
target/rack/compare bridges
target/rack/compare production paced
target/rack/compare linked paced
target/rack/compare production buffered
target/rack/compare linked buffered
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

## Matched results on Apple M5 Pro, 2026-12-30

Each cell gives p50 / p99 in microseconds, median of three batch statistics.
Each batch has 224 stereo blocks of 128 frames at 48 kHz after 256 warmup
blocks. The deadline is 2,667 µs. Offline renders keep all voices. The first
two columns use the 15-processor starter. The last has four independent copies
with 60 processors total. Compilation, UI and output device time are excluded.

| Runtime and lanes | 64 notes | 256 notes | 64 notes × 4 | Late blocks per 672, in order |
|---|---:|---:|---:|---|
| Chrome 3 | 265 / 310 | 1015 / 1110 | 1050 / 1185 | 0, 0, 0 |
| WasmEdge 1 | 3101 / 3259 | 12305 / 12754 | 12449 / 13254 | 672, 672, 672 |
| Linked Odin 1 | 517 / 542 | 2056 / 2098 | 2101 / 2151 | 0, 0, 0 |
| WasmEdge 3 | 1168 / 1216 | 4493 / 4647 | 4596 / 4744 | 0, 672, 672 |
| Linked Odin 3 | 184 / 199 | 723 / 740 | 746 / 779 | 0, 0, 0 |
| WasmEdge auto (15, 15, 15) | 383 / 560 | 1299 / 1943 | 1600 / 2215 | 0, 0, 0 |
| Linked Odin auto (5, 15, 15) | 130 / 137 | 333 / 409 | 329 / 423 | 0, 0, 0 |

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

* Before extracting the shared packet code, generic O1/O2/O3 took 4625,
  4733 and 4566 µs at 256 voices on three lanes. Host O3 took 3994 µs.
  Another build ran during part of that sweep. Treat the host difference as
  directional. Changing the runtime optimization flag alone leaves cached
  compiled code unchanged.
* On the shared packet build the generic O3 pair took 4961 µs with metering
  and 3134 µs without it. Both missed all 672 heavy deadlines. The same
  comparison for 64 notes was 1226 versus 811 µs. Neither result identifies
  NaN canonicalization as the cause. ARM64 disassembly of the earlier
  rack_6 module showed scalar FP multiplies and adds interleaved with loads
  and integer adds. With and without gas instrumentation the optimized IR
  contained the same 229 lines matching constrained FP operations. Disassembly
  grew from roughly 11,700 to 32,000 lines with metering. Static sizes alone
  cannot establish time spent executing that code.
* The bridges probe runs one isolated processor at a time with fixed controls,
  silent inputs and the real packet sizes. It reports medians of five batches
  of 512 calls. On oscillator 6, copies took 74 ns, budget reset 10 ns and
  function lookup 15 ns. A zero-frame named call took 1185 ns versus 1154 ns
  with a cached function. The whole zero-frame bridge took 1292 ns versus
  4264 ns for 128 frames. Zero frames still runs configuration. These timings
  overlap and must not be added. The two oscillators, wave, mixer and envelopes
  each took about 4 µs per full call. Scope took 10.9 µs once per block.
  A 256-note rack makes 14 × 256 polyphonic calls plus the mono scope.
  Batching voices per processor is a better experiment than caching names.
* In a separate 128-block automatic dispatch probe at 256 notes, p99 time
  from the submitter finishing its last local job until dispatch returned was
  113 µs for WasmEdge and 198 µs for linked Odin. This includes
  uneven job completion and scheduler delays.

## Output under edits

The paced probe uses the real mixer, workers and render ring. A timed consumer
substitutes for hardware. It toggles an oscillator wire 25 times across 750
requests. Live overload handling stays enabled. One run at automatic width
gave the following short reads. All requested voices survived.

| Policy | WasmEdge 64 / 256 | Linked 64 / 256 |
|---|---:|---:|
| Periodic one-block reserve | 6 / 13 | 0 / 6 |
| Eager two-block reserve | 0 / 0 | 0 / 0 |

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

| Earlier implementation | 64 | 256 | 64 × 4 |
|---|---:|---:|---:|
| Wasmtime default, three lanes | 1147 | 4652 | 4631 |
| Wasmtime optimized, three lanes | 213 | 817 | 877 |
| Chrome, three lanes | 270 | 1040 | 1080 |
| Wasmtime optimized, automatic (5, 15, 15) | 152 | 413 | 465 |
| Harrhy 61c322f3, WasmEdge three lanes | 1132 | 4431 | 4482 |

The historical Wasmtime audio configuration disabled forced NaN
canonicalization for import-free local DSP only. The relevant source was
machine.rs at recovery/stitch-42-handoff, commit 8b109386. WasmEdge uses a
different compiler and the historical result does not justify a global FP change.

## Proposed production boundary

1. Keep one portable cartridge identity and one portable implementation for
   the web, third-party content and unsupported hosts. Build reviewed native
   entry points with the host. A remote peer cannot grant native execution.
2. Generate the host manifest from locally reviewed source and verify the
   portable artifact digest. For a persistent build cache, include the source
   and dependency digests, ABI, compiler options, target triple and CPU feature
   fingerprint. The prototype rebuilds fresh and only maps exact portable
   digests to statically linked factories. It cannot load a library from a cart.
3. Keep state private per worker and instance, and keep the same packet ABI
   and checkpoints. Treat linked code as fully trusted host code. A native
   crash or infinite loop can affect the whole process.
4. Before shipping, test a second cartridge class, cross-architecture replay,
   save/restore, hot replacement, physical MIDI and sound, and signed build
   provenance. Keep the existing metered Wasm fallback. Evaluate batching
   for the portable path independently of trusted linking.
