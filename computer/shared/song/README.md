# FBS1 playback

Import `song "shared:song"` and zero-initialize a `song.Player`. Call
`song.prepare(&p, image)` on a non-render thread. An empty error string means
success. Keep the image immutable and alive until successful replacement or
`song.destroy(&p)`, using the same allocator. Publish a separate prepared player
at a safe boundary and wait for readers before destroying the old player.

One consumer calls `play`, `pause`, `stop`, `seek` and `render`. Stop rewinds.
Seek takes zero-based order and row, clears voices, effects and instrument
memory and starts a fresh clock at that position. Set `p.looping` to restart
at order zero. Render overwrites a slice of stereo float pairs at 48 kHz.
A supplied `p.trace` receives up to its length of events. Reset `p.written`
after draining. Voice admission is bounded at max(128, tracks × columns).
`p.stats.dropped` reports excess layers.

The canonical writer and player share FBS1 v1 table and command definitions.
Playback accepts PCM16, BRR and µ-law, up to 16 MiB of decoded audio, 4,096
sample descriptors, 255 instruments and four seconds of total delay storage.
XM E6x uses effect 23. Recompile older modules to retain these pattern loops.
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
```

The bundled fixture is an original 500 Hz alternating stereo test signal.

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
supports a subset of tracker features and the separate Stitch pattern card
cannot load these song files directly.
