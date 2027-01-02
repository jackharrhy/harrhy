# KMQuake II on FE-POSIX

Archived integration source only. The instructions below describe the
historical Footbag checkout. Set `COMPUTER_ARCHIVE` to the absolute path
of that checkout and build its CLI there. ComputerJack does not ship the
game or use this port for its Blendo board test.

This build links Blendo's [Thirty Flights of Loving source](https://github.com/blendogames/thirtyflightsofloving/tree/245e73bb183396319d75d4ca79e4421670a73be3) and the matching game module into a single local cart. Provide a clean, extracted baseq2 tree from your copy of the game. It contains both campaigns. Keep the packed file private. The upstream source license does not include the game data.

## Build on Apple silicon

Build the checkout's CLI with `cargo build -p footbag --release --locked`. With Xcode command line tools and SDL2 headers available, run the following from this directory. Use absolute paths without spaces. CACHE must be outside the cart source tree.

```sh
make SOURCE=/path/to/thirtyflightsofloving DATA=/path/to/baseq2
make verify
make run
```

Set GL_HEADER to override the Homebrew SDL_opengl.h location. The build fetches pinned WASI SDK, Ogg, Vorbis and zlib archives into target/kmquake2 and verifies SHA-256 before extraction. Set CACHE consistently on all three commands to relocate it. Only the packed thirty_flights.wasm is needed at runtime. Place it in ~/.local/share/footbag/carts/ to see it in Stitch. Use this revision of the native host.

## Runtime

The 60 Hz FE clock drives Qcommon_Frame using integer milliseconds with carried remainder. Each tick supplies 800 stereo sample frames at 48 kHz. Blendo's menus, local client/server, visibility, game logic, Ogg decoder and mixer run inside Wasm. GameAPI is statically linked. File opens resolve against the bundled archive and a private in-memory profile. Only env.fe_sys crosses the import boundary.

[graphics.c](graphics.c) binds KMQuake II's qgl table to the shared guest GL adapter (`fe_gl.h` in the historical checkout). On resize the game updates its view and HUD in logical units. The native presenter rasterizes into the pane at display density, with a uniform reduction beyond a 4096-pixel edge. The initial window hint is 960 × 640. Textures and sky use their original base level. Bloom is disabled. Fog, stencil, lighting, filtering and other effects can differ from desktop GL. Save writes last one instance. Engine errors relying on longjmp stop the guest.

The menu opens directly because the expected introductory movie is absent in this data set. Press Enter twice for Thirty Flights. For Gravity Bone press Enter, Down, Down, Enter. Other choices enable commentary. Use WASD, E and mouse look. A focused gesture arms capture in gameplay. Escape releases the pointer. If you switch away, click the pane to resume. F11 toggles the native window's fullscreen state.

## Hardware check

Set FOOTBAG_CART_DIR to a directory containing only the packed cart. From the repository root, run the following once with each sequence. Optionally set FOOTBAG_RENDER_DIR to an existing private output directory for raw BGRA captures.

```sh
export FOOTBAG_CART_DIR=/path/to/isolated-cart-directory
for keys in '40 40' '40 81 81 40'; do
  FOOTBAG_HIDS="$keys" cargo test --release -p footbag-native --features presenter --lib live_resize_and_capture -- --ignored --nocapture || exit 1
done
```

The test goes through Stage 0, the validator, Stitch input routing and an offscreen GPU target. It changes the viewport while playing, samples a two-second interval, checks audio, sends relative motion and releases with Escape. It checks the rendered scene as well as counting submissions. Its tick times exclude scanout and are not end-to-end frame times.

## Trace a fault on this Mac

Use a fresh local filename. Recording is opt-in for one local cartridge. Do not type secrets into a recorded game. Key codes can reveal what you typed even though text events are excluded.

```sh
cart="$HOME/.local/share/footbag/carts/thirty_flights.wasm"
trace="$HOME/Downloads/flight-$(date +%s).jsonl"
echo "$trace"
footbag open "$cart" --record "$trace"
```

Use the printed path in another terminal with `footbag session probe PATH` to inspect the last complete tick while it runs or after it stops. Add `--json` for the recorded events and counters. The console shows elapsed host time in the tick, fuel, syscall count in JSON, Wasm pages, command bytes and count, and live asset bytes. Pages measure linear memory size. They do not measure resident physical RAM. The live asset count includes full textures even when only one stripe has arrived. On an allocation fault the last good allocation total and the refused demand are distinct. The byte limit for one command transaction is separate. FBM1 asks for at least 16 MiB of live images and the host's available range above that. The linker supplies initial pages for static data, the stack and TX. The heap grows on demand within the independent CPU offer. The presenter grows its working set based on actual references. The probe reports the previous completed presentation's residency, cache growth, eviction and reload counts. It also counts visuals skipped when the working set cannot fit. A GPU allocation is not implied by the virtual size. Entries are uploaded on demand.

Close the window to end recording. The file is an append-only sequence of a header and game ticks, created exclusively with owner-only access on Unix and limited to 128 MiB. No global keyboard hook, raw text, clipboard, frame pixels, microphone, network access, save files or machine-wide session state is involved. Only key codes, modifiers, pointer data and viewport changes delivered to this single game are replayed. Some games depend on omitted inputs or external state. Capture overhead includes hashing all command bytes. Trace files remain private.

```sh
footbag open "$cart" --replay "$trace"
footbag open "$cart" --replay "$trace" --allow-revision
```

The first command requires the original cart SHA-256, boots it locally, compares each guest TX hash and checks that the same fault occurs. The second explicitly permits a changed local executable and reports the first changed TX. If a rejected tick now succeeds, it runs 120 extra ticks with no new input so a multi-part upload has a chance to finish. This CLI replay checks Wasm and the validator offscreen. For a GPU regression run the ignored replay_gpu_residency test with FOOTBAG_CART_DIR pointing to a directory containing the fixed cartridge and FOOTBAG_TEST_REPLAY pointing to the original failure trace.
