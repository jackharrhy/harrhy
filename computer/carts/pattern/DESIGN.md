# One pattern, several readers

This document covers score data and processing. [Stitch projects and views](../../STITCH.md) explains how a composition should be shared across applications.

## Which data belongs where?

- [Renoise](https://tutorials.renoise.com/pattern-matrix/) and [SunVox](https://warmplace.ru/soft/sunvox/t/SunVox%20for%20Beginners%20-%20The%20Basics.pdf#page=7) separate placement from the contents being placed. Repeated orders share the same per-lane pattern. A note edit on one repetition changes every linked placement.
- [ReBuzz](https://github.com/wasteddesign/ReBuzz/blob/HEAD/ReBuzzGUI/BuzzGUI.Interfaces/IPatternColumn.cs) gives timed events a destination. Here the document owns its lanes. The graph decides where A, B and C go.
- [Radium](https://github.com/kmatheussen/radium/blob/HEAD/common/nsmtracker.h) separates editor state from block and track data. Two people can select different tabs, banks, instruments and orders without moving each other's view.
- [Pure Data](https://msp.ucsd.edu/Pd_documentation/2.theory.of.operation.htm) and [Bitwig Grid](https://www.bitwig.com/userguide/latest/grid_modules/) distinguish timing and control from audio. Stitch schedules event, register and audio pins on the same sample clock. Type checking prevents a register stream from reaching the speakers directly.

## Processing and compatibility

| Input                        | Time base                                   | Representation                                        |
| ---------------------------- | ------------------------------------------- | ----------------------------------------------------- |
| Module                       | Tick rate and ticks per row                 | Linked pattern columns and looping instrument levels  |
| MIDI clip                    | Integer BPM, sixteenths                     | Short four-lane gate arrangement                      |
| XM and XRNS chip arrangement | Integer BPM, four rows per beat             | Explicit .pat1 extraction, one lane per note column   |
| Sample playback              | XM ticks or Renoise beat time               | FBS1 events, samples and effects feed the Samples pin |
| A running Clock cable        | Row index and fractional position           | Overrides the document clock                          |
| Shared playback              | Predicted room presentation frame at 48 kHz | Reconstruct sounding rows and macro ages on join      |

One voice driver consumes a block of pitch and level events at sample offsets and emits a block of chip writes. The pitch code uses MIDI key plus 48. Lane 255 resets a bus. Levels use the full byte range. A connector with no driver supplies silence. The three driver carts share one lowering implementation. There is no per-chip code in the editor.

The step launcher and physical four-lane card format still have narrower editing capabilities. Preserving them requires checking queued launches, monitor output, shelf load, card printing and old hardware paths independently. A passing chip test alone says nothing about the sample synthesizer or physical output latency.

## Checks and measurement

- The old and new register and stereo buses are compared before summing. The [paired harness](../../tools/song/furnace/verify/compare.mjs) consumes the same diagnostic data and calls both pipelines in alternating order. It checks all 256 float lanes for each of three register blocks and three stereo blocks on every pull. The 4,900 pulls include the loop boundary and 99 discontinuities. The measured 6,000 pulls per implementation start after this warm-up. Timings include the JS calls, kernels and plane copies in Node. The browser mixer, drivers and speaker latency are outside the measurement.
- The reference is the pre-split editable sequencer driving the same three chip emulators. Its timing is separate from the offline register export player. Matching it establishes regression coverage for the supported module subset. It does not establish compatibility with every source effect.
- The first Workshop pass used the native authority and three Chrome clients. The Mac changed a pitch in Tracker, Newport changed a level in Grid, and Windows changed a macro step in Automation. The observed final hash was 1695188492 on all three, matching an independent application of those edits to the 1,166-byte document. An earlier edit targeted the same volume byte twice. Clients converged on the last accepted value. Windows entered after edits to the first two notes and received both on join.
- During this pass Newport had 689 exact rows in 707 sampled updates and Windows 553 in 565. Every other observation was adjacent to the expected 100 ms row. Cursor sampling is asynchronous. This is a check against each browser's estimate of the room playhead. Output devices are not phase locked.
- The standalone desktop check created a new document and exercised all three views. A separate meter check saw nonzero post-monitor peaks on a short MIDI clip, XM and XRNS extracts, and the module fixture. These are isolated calibration inputs. Silence at a single instant is normal for gated notes.

## Final paired run

Measured in microseconds per warmed 128-frame stereo block. Each cell gives median / p95 / p99. The rate is 48 kHz. The same Wasm kernels ran under Node on each host.

| Host    | Pre-split sequencer + chips | Pattern + three drivers + chips |
| ------- | --------------------------: | ------------------------------: |
| Mac     |       26.67 / 28.92 / 42.58 |           27.04 / 29.42 / 44.50 |
| Newport |     72.05 / 128.74 / 138.83 |         73.88 / 132.87 / 141.61 |
| Windows |      65.70 / 86.80 / 115.40 |          67.20 / 88.90 / 117.80 |

Each machine matched all 4,900 reference blocks. The shared-room retest started from New Pattern and switched to the diagnostic module. Its final document hash was 2388683850, matching the independently edited input on all three clients. Newport reported 415 exact rows out of 428 samples and Windows 137 out of 203. The remaining samples were within one row. The new pattern ran at 125 ms per row and the imported diagnostic at 100 ms. The local Mac client verified document changes and monitor levels but provided no per-row trace. The measurements are from Chrome clients with a native server. They do not cover hardware output, speakers or the native desktop mixer.
