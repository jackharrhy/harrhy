# Silent song integration check

From `computer/`, build the desktop once to prepare WasmEdge and matching
portable cartridge files. Then run the check with a fresh temporary executable.

```sh
node tools/verify/song/run.ts
```

The test rebuilds the three DSP kernels and checks their exact digests against
the portable files. It runs the stereo test signal through Song, Oscilloscope
and Speakers with both the registered native processors and metered WasmEdge.
It checks the signal, transport and scope monitor during pause, resume, cable
edits, stop, restart, loop and asset replacement. Missing and corrupt assets
must leave the previous source working. The test compares every output sample
and discards the buffers. It opens no device, UI or saved profile.
