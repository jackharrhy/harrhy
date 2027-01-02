# FBS1 playback

Import `song "shared:song"` and zero-initialize a `song.Graph`. Call
`song.prepare(&p, image)` on a non-render thread. An empty error string means
success. Keep the image immutable and alive until successful replacement or
`song.destroy(&p)`, using the same allocator. Publish a separate prepared player
at a safe boundary and wait for readers before destroying the old player.

One consumer calls `play`, `pause`, `stop`, `seek` and `render`. Stop rewinds.
Seek takes zero-based order and row, clears voices, effects and instrument
memory and starts a fresh clock at that position. Set `p.looping` to repeat
from the imported XM restart order, otherwise order zero. Render overwrites a slice of stereo float pairs at 48 kHz.
A supplied `p.trace` receives up to its length of events. Reset `p.written`
after draining. Voice admission is bounded at max(128, tracks × columns).
`p.stats.dropped` reports excess layers.

The canonical writer and player share FBS1 v1 table and command definitions.
Playback accepts PCM16, BRR and µ-law, up to 16 MiB of decoded audio, 4,096
sample descriptors, 255 instruments and four seconds of total delay storage.
XM E6x uses effect 23. EEx uses effect 24 and holds the row for x extra
periods. EDx notes on nonzero ticks repeat during the hold. Recompile older
modules to retain these commands.
Native Renoise processors, modulation and third-party effects are approximate.
Use the offline converter's per-project warnings and retain the source project.

From `computer/`, run the following with your own local inputs. The probe
discards audio. Both reference arguments are optional. Append
`-extra-linker-flags:-fuse-ld=/usr/bin/ld` before `--` on Macs that require it.

```sh
odin test core/media -vet -strict-style
odin test shared/song -vet -strict-style
odin run core/media/probe -o:speed -- "$XM" "$LIBOPENMPT"
odin run core/media/probe -o:speed -- "$XRNS" "$STEREO_WAV"
odin run core/media/probe -- fixture /tmp/new-stereo-test.fsng
cmp /tmp/new-stereo-test.fsng shared/song/fixture.fsng
odin run core/media/probe -- fixture target/clock.xm
odin run core/media/probe -- fixture target/signal.xrns
```

The bundled fixture is an original 500 Hz alternating stereo test signal.
The XM fixture adds a volume slide with memory, vibrato, tempo change,
retrigger and pattern loop. The XRNS fixture embeds one second of PCM
in a WAV file. Both are generated test inputs. The minimal XRNS archive
exercises the importer and is not a reference bounce from Renoise.

## Compile a tracker song

From `computer/`, run the offline converter on a local Renoise or FastTracker
module. Choose a new destination for each run. The tool refuses to overwrite.
These macOS commands select the system linker for newer Xcode SDKs. Omit the
`-extra-linker-flags` argument on Linux and Windows.

```sh
odin run tools/song -extra-linker-flags:-fuse-ld=/usr/bin/ld -- input.xrns target/reference.fsng
odin run tools/song -extra-linker-flags:-fuse-ld=/usr/bin/ld -- input.xm target/compact.fsng --compact
odin test core/media -extra-linker-flags:-fuse-ld=/usr/bin/ld
```

Both readers produce one FBS1 song with sequence data, instruments, supported
effects and a shared sample bank. The default stores decoded samples as PCM16.
Use `--compact` to allow BRR and µ-law compression. The compiler prints bank
sizes and codec counts. Keep the source project for editing. The converter
supports a subset of tracker features. Drop the resulting bank onto
[Pattern](../../carts/pattern/README.md) in Stitch for editing. The Song Deck
transport and Pattern use the same sequencer, voice bank and insert mixer.

## Synchronisation and conformance

A loop restarts the song with clean instrument, tick and effect state. This
lets a late listener skip whole cycles after measuring one complete pass.
`render_at` handles two-frame clock corrections from recent output. A large
jump silently reconstructs state in at most four extra 128-frame chunks per
callback. Long songs can take time to become audible after a join or edit.
A connected step clock supplies pulses and phase while song commands control
row order. Disconnecting it returns to the room timeline.

The XM vibrato model follows the integer period convention in
[FT2 doVibrato](https://github.com/8bitbubsy/ft2-clone/blob/master/src/ft2_replayer.c#L1736-L1768).
The probe reports raw RMS error, waveform cosine and the multiplicative gain
that would best match libopenmpt. No gain correction is applied to the output.
A Renoise reference bounce should use the same length without an effect tail.

After building the desktop, run `node tools/verify/song/run.ts` to exercise
the production linked and Wasmtime loaders. Run
`node tools/verify/song/compare.mjs target/reference.fsng` to compare the
two portable outputs at unity gain, including short and full DSP blocks.
