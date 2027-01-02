# Silent song integration check

From `computer/`, build the desktop once to prepare Wasmtime and matching
portable cartridge files. Then run the check with a fresh temporary executable.

```sh
node tools/verify/song/run.ts
```

The test rebuilds the four DSP kernels and checks their exact digests against
the portable files. It runs the stereo test signal through Song, Oscilloscope
and Speakers with both the registered native processors and metered Wasmtime.
It checks the signal, transport and scope monitor during pause, resume, cable
edits, stop, restart, loop and asset replacement. Missing and corrupt assets
must leave the previous source working. The test compares every output sample
and discards the buffers. It opens no device, UI or saved profile.

## Pattern playback

Use the SDK and the same build of the portable processors as the desktop. Generate diagnostic noise and compile the XRNS to a playback bank. Use a fresh directory because the compiler refuses to overwrite existing output.

```sh
out=$(mktemp -d)
python3 tools/verify/replay/loads.py "$out" --conformance
odin run tools/song -- "$out/columns.xrns" "$out/columns.fsng"
node tools/verify/song/run.ts "$out/delay.xm" "$out/dense16.xm" "$out/columns.fsng"
node tools/verify/song/compare.mjs "$out/columns.fsng"
```

The native test requests 511 frames at a time from the linked graph and 128 from the metered graph. They must agree within 0.00001 for each stereo sample. The Wasm comparison exercises variable pulls down to one frame against the Song Deck kernel.

For the device check on macOS, use the default output and silence only the test mix. The driver times the same `st_render` used by Pattern, with the grid and scopes read at 30 Hz and one edit and undo per second for XM. FBS1 banks are read-only. Hardware periods can differ from the 128-frame processor quantum. Times exclude device conversion, queueing and physical output.

```sh
sh hosts/tracker/build-lib.sh
ma="$(odin root)/vendor/miniaudio"
cc -O2 libstitch/tests/device.c -I"$ma/src" "$ma/lib/darwin/miniaudio.a" -Ltarget/pattern -lstitch -Wl,-rpath,"$PWD/target/pattern" -o "$out/device"
cc -O2 libstitch/tests/xm.c -Ltarget/pattern -lstitch -Wl,-rpath,"$PWD/target/pattern" -o "$out/compare"
for input in "$out/dense16.xm" "$out/columns.fsng"; do
  "$out/device" "$input"
  "$out/compare" "$input"
done
```

The second program compares every sample from the full and live Pattern graphs and measures the cost of the grid's FFT and lane taps separately. Keep assertions active for all build modes.
