# Song in Stitch

The Song patch connects a stereo source through Oscilloscope to Speakers.
Play starts or resumes it. Stop rewinds, Loop repeats the sequence, and the
slider controls gain before the scope. Reopening a saved profile restores
the graph and controls with playback paused at the start. The order and row
follow the mixer cursor. [Pattern](../pattern/README.md) uses the same playback graph.
Drop a compiled bank there to edit events without rebuilding this patch.

From `computer/`, build with Node and open the dedicated patch on a fresh
profile. The normal build uses a synthetic test signal.

```sh
node build.ts desktop
COMPUTER_STITCH_PROFILE="$PWD/target/my-song.json" target/desktop/player --boot tools/verify/rack/song.kv3
```

For the browser, serve the generated `target/desktop/play` directory using
the desktop server and open `/?profile=my-song#canvas=song`. Use a separate
profile so an existing layout does not replace the starter.

## Use a local project

Choose an unused output name. The converter accepts XM and XRNS. Append
`--compact` to the first command for mixed PCM16, BRR and µ-law banks.
On Macs that need the system linker add
`-extra-linker-flags:-fuse-ld=/usr/bin/ld` before `--`.

```sh
odin run tools/song -- "$INPUT" target/my-song.fsng
odin run tools/song -- --check target/my-song.fsng
COMPUTER_SONG="$PWD/target/my-song.fsng" node build.ts desktop
```

The choice is made at build time. The project bank travels inside the
cartridge in **both desktop and web output**. Keep private builds local.
Rebuild with COMPUTER_SONG unset to restore the fixture. Keep the original
project for editing and check conversion warnings for approximated effects.

## Implementation and verification

The cart reads its display header from `dsp.data`. The processor prepares
the complete immutable asset once, off the audio callback. The five control
words carry transport and gain. The chip manages graph replacement and
retires the old processor after use. The [shared player](../../shared/song/README.md)
documents format limits, sampler semantics and reference checks.

Use the fixture build for the [silent comparison](../../tools/verify/song/README.md)
and run these checks from `computer/`.

```sh
node tools/verify/song/run.ts
node tools/verify/rack/browser.mjs target/desktop/play --song
node tools/verify/rack/browser.mjs target/desktop/play --song --serial
```
