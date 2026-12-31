# Stitch resources

Open **Run → Resources** in any desktop layout. The left column shows the
paths visible to that desktop. Page Up and Page Down scroll. `watch /proc/0/`
limits the live view to one application. `watch` clears the filter. Escape
dismisses the panel. Use `run prism` or the ordinary Run menu to start an app.

## Route an image

Open Prism first and CRT second in an empty desktop. Check the path numbers
with `ls /proc` and `cat /proc/0/status`. The commands below use those slots.

```text
ls /proc/0/out
bind /proc/0/out/image /mnt/fx
connect /mnt/fx /proc/1/in/in
stat /mnt/fx
disconnect /mnt/fx /proc/1/in/in
unbind /mnt/fx
```

The same cable appears in the graphical editor. Removing the name stops
future lookups. Disconnect an established route to end it. Closing a source
invalidates its leases and removes its routes. Reusing the slot does not
restore an old binding.

## Grant a child access

Start a fresh desktop with Stitch in slot zero. In its parent run

```text
write /env/style graphite
bind /env/style /child/0/theme
```

In the child run `open /mnt/parent/theme` and `read`. Change the value from
the parent and check `changed` followed by `read` in the child. Run
`unbind /child/0/theme` in the parent. Another read returns `Stale`.
Use `close` to release the current open file. `cat` performs a one-shot
read without replacing that open file.

Each desktop has its own in-memory namespace. Only explicitly granted,
read-only byte files cross this boundary. Children cannot pass them on.
The prompt takes space-separated words with a single word for a value.
No command opens a path on the host OS or starts an external program.

## Ownership and transport

- `shared/resource` owns names, generations, access rights and compatible
  offers. `shared/session` resolves names to live pins, checks complete
  repatches for cycles and publishes a revisioned routing table. A graph
  change can invalidate the borrowed table. Never retain a pointer into it.
- The compositor uses an existing TX event with a CSR1 tag and a little-endian
  revision. The reply, index and cable table arrive through `/sys/reply`,
  `/sys/namespace` and `/sys/graph`. No texture pixels or PCM pass through
  the prompt. The render and audio paths consume resolved routes.
- Native and web use the same Odin graph. An image stays on the presenting
  device, audio uses the common chip and Bento uses document bindings.
  The status row describes execution separately. Ring is local TX/RX.
  Stream denotes an executor connection or an explicitly granted media route.
  Media travels on a second stream of the existing World connection.
- The shared Workshop accepts authored graph changes through the ordered
  room document. Use the wall's pins to edit. The local Resources prompt
  can connect or disconnect a room endpoint. It cannot mutate shared cables
  or delegate files from the shared wall. A viewer's checkpoint, executor
  grant and mounts stay local.
- A movable display requires a host-approved, matching, one-use executor
  grant. Browser origin, native certificate and checkpoint checks stay in
  the transport adapters. The test uses QUIC and WebTransport on loopback.
  It does not expose a remote filesystem service.

## Workshop room feed

Private World players share the game clock, invitation, certificate and
WebTransport session. Once the game has issued an entity generation, a
second bidirectional stream carries multiplexed CJRM2 resources. The
authority assigns a fresh grant per directed subscription and checks
the source connection, sink acknowledgement, kind and byte count.
An image and a mix can come from different players. Each player can
publish one pane and one stereo mix and receive both at the same time.
Hosted public rooms do not have a media policy yet, so this is disabled there.

To publish a pane and the wall mixer from the top-level Workshop, use
Resources on the publishing client. Check the slot number with `ls /proc`.
Prism occupies port 2 in the stock project. For the native player the local
`COMPUTER_STITCH_SHARE=prism` setting requests both of these connections
once, as soon as the pane is live.

```text
connect /proc/2/out/image /net/to/room/image
connect /dev/mix /net/to/room/audio
```

Replace `connect` with `disconnect` to stop publishing. Joining alone
publishes nothing. Receivers automatically mount `/mnt/room/image` and
`/mnt/room/audio` from the peer catalog under `/net/from/playerN/`.
Each input follows the lowest numbered available source by default.
Native operators can select sources by player number using
`COMPUTER_STITCH_IMAGE` and `COMPUTER_STITCH_AUDIO`. In a private
browser test use `window.__fbStitchDebug.select(imagePlayer,audioPlayer)`.
Zero selects automatic discovery. Withdrawal revokes the associated lease.
Drag **Room feed** to **East throw** to drive the projector. The cable is
shared and each viewer chooses their local inlet. Nested desktops cannot
publish their parent mixer.

The receiver requests the current inlet size. The server fits each source
without upscaling and intersects refresh rates and codec support. Browsers
offer VP8 through WebCodecs. Native World uses the static libvpx library
when available via `pkg-config vpx`. Use `COMPUTER_VPX=1` to require the
library at build time or `COMPUTER_VPX=0` to test a build without it.
VP8 uses even dimensions and each subscription owns its codec state.
The lossless fallback uses
horizontal prediction and DEFLATE, with raw RGBA when compression expands.
The live stereo mix uses 20 ms blocks at 48 kHz. The two endpoints
negotiate Opus when possible and fall back to S16LE for live mixers.
Each sender has an encoder per grant, outside the audio callback.
Native builds look for static libopus through pkg-config. Use
`COMPUTER_OPUS=1` to require it or `COMPUTER_OPUS=0` to omit it.
The browser probes WebCodecs encoder and decoder support independently. Each track owns its credit. Pictures can cover 50 ms of
flight subject to a 32 MiB decoded allocation budget per track, while audio
has 160 ms of credit. When acknowledgements stall, each sender retains
at most one additional audio window per listener, then expires the oldest
block. A slow reader cannot exhaust another reader's credit.
The underlying ordered stream can still delay sound behind a large picture.
The local mix tap precedes monitor mute and excludes received audio.

## Three-machine check

Use a new private directory for each run. Stage the identical browser
`play/` bundle, `peer.mjs` and resolved `playwright-core/` package on each
browser host. On the Mac run the following from `computer`.

```sh
node tools/verify/resources/world.mjs PATH_TO_PLAYER target/room-test TAILNET_IP
```

The test copies World into a disposable project and moves the three
spawns to the wall. The authority listens on the specified private
100.64.0.0/10 address. Give each browser only its own `NAME.invite`
in a private subdirectory beside `play/`. Touch `target/room-test/start`
once ready. Within the respective subdirectories run
`xvfb-run -a node ../peer.mjs newport` and `node ../peer.mjs windows`.
Only the bundle is served by HTTP. The browser pins the server certificate.
The test uses muted browsers, a headless native player and generated Sweep
audio. It does not verify hardware speaker playback.

Newport starts Sweep and drags the Room feed pin to the projector.
The Mac sends Prism to Newport, Newport sends CRT to Windows, and
Windows sends Composite to the Mac. Audio flows in the reverse direction.
Both browsers check the cable, actual uploads, PCM and the local monitor.
Collect both JSON reports and run
`node tools/verify/resources/compare.mjs DIRECTORY`. The comparison checks
the directed routes and distinct frames and samples during the live interval.
Remove temporary profiles and invitations after the run.

### Workshop observations, 31 December 2026

A headless Metal player and two Chromium clients (Newport Chrome and
Windows Edge, both NVIDIA Pascal) joined the same private room. During the
roughly 3.5 second measurement windows the browser probes recorded the
following rates. The windows overlap but are timed independently. FPS
counts delivered GPU uploads or submitted pictures, not monitor scanout.

| Picture                  | Negotiated VP8     | Observed rate | Counter        |
| ------------------------ | ------------------ | ------------: | -------------- |
| Mac Prism to Newport     | 252 × 230 at 55 Hz |      38.2 fps | Newport upload |
| Newport CRT to Windows   | 336 × 212 at 55 Hz |      13.9 fps | Windows upload |
| Windows Composite to Mac | 336 × 214 at 57 Hz |      56.0 fps | Windows send   |

The reverse audio routes reached about 50 blocks/s. No sender drops were
reported during this final sample. The probes do not detect every ring
starvation or physical playback underrun. Windows sent 1.26 Mbit/s of
VP8 payload versus 24.49 Mbit/s in an earlier lossless run at 336 × 215
and 38.6 fps. This compares the same project with slightly different
cadences and negotiated dimensions. It excludes QUIC overhead and PCM.
Newport publication remains the slow leg. This exercise tests live
surfaces, not replication of portable cart commands.

### Browser video study, 31 December 2026

All three clients used the same Workshop bundle in one private World per trial.
Mac Chrome 159 used Metal, Newport Chrome 159 ran in Xvfb on Vulkan and
Windows Edge 159 used DX12. Mac sent Prism at 252 × 230, Newport sent
CRT at 336 × 212 and Windows sent Composite at 336 × 214. The table shows
outbound VP8 packets per second in separate 5.5 s intervals. No stream
received a fixed 60 Hz promise. The old estimator negotiated just 36 Hz
for the two Mac links. The new median estimator measured 56–60 Hz.
These are short comparative runs. The GPU queue, compositor and other
processes can affect them. The probes do extra hashing for CPU uploads.

| Trial                                            |  Mac | Newport | Windows | Newport mean RAF to encoded output |
| ------------------------------------------------ | ---: | ------: | ------: | ---------------------------------: |
| Original                                         | 30.0 |    13.4 |    28.1 |                     uninstrumented |
| Corrected pacing, CPU on both ends               | 53.6 |    14.0 |    55.7 |                            64.6 ms |
| External upload only                             | 52.2 |    14.4 |    56.2 |                            61.8 ms |
| Canvas capture only                              | 56.9 |    20.2 |    55.0 |                            78.6 ms |
| Canvas capture and external upload               | 52.7 |    14.5 |    56.3 |                           108.1 ms |
| Overlapping padded readbacks and external upload | 58.0 |    27.4 |    55.8 |                            71.6 ms |
| Automatic selection                              | 59.4 |    28.2 |    56.3 |                            68.3 ms |

The corrected CPU run on Newport saw 166 busy callbacks and zero
credit-blocked callbacks. Its readback averaged 51.5 ms. Canvas capture
returned in 0.28 ms but output took longer. WebCodecs can do additional
work internally. These probes cannot establish driver zero-copy or tell
which hardware encoder ran. Pipelining spends more of the existing credit
on overlapping GPU work. It can improve throughput while individual frames
still take a long time.

In the automatic trial the Mac and Windows stayed on canvas and Newport
switched to staging. Windows received 28.7 fps from Newport. No sender
or tap drops were recorded. Skipped capture opportunities count separately.

A final interoperability run kept the Mac on the native player while
Newport and Windows used the browser. Newport received native Prism at
50.5 fps and Windows received Newport CRT at 28.7 fps. Windows sent
Composite to the Mac at 56.1 fps. All three used VP8 for this check.

The default browser sender tries canvas capture first and samples age
over a second. If the mean exceeds a full window of credits it switches
that grant to concurrent mapped buffers with native stride and format.
Later grants probe afresh. The receiver tries external image copies first.
The wire codec stays VP8. A deadline accumulator on both native and browser
preserves phase across late frames and skips missed capture opportunities.

#### Shader replay and prepared video

The browser study offers an additional format when the local operator
opts in with `window.__fbStitchDebug.shareSignal(true)`. The operator still
has to authorize publication. A signal includes a 256-byte spectrum and
waveform row from the monitor and 52 bytes per pass for the live shader
digest, program number and four floats. Only enable it for shareable
signal data. No shader source, mesh, handles or output image travel in
these packets. The viewer reuses local admitted shaders and quad geometry
in private render targets. A missing or different shader causes video
renegotiation. The experiment covers Prism and Prism feeding CRT. It
renders at the negotiated resolution and can differ from scaling the
sender's finished frame. Native viewers continue to negotiate video.

| State route                   | Sent/s | Replayed/s | Distinct received updates | Outbound payload |
| ----------------------------- | -----: | ---------: | ------------------------: | ---------------: |
| Mac Prism → Newport           |   54.5 |       54.9 |                       302 |       134 kbit/s |
| Newport Prism + CRT → Windows |   42.0 |       39.2 |                       216 |       121 kbit/s |
| Windows Prism → Mac           |   56.2 |       56.2 |                       309 |       139 kbit/s |

Windows changed its source to Prism for this run. The digest probe sees
each replay's row and constants when the GPU texture is written. External
VP8 uploads are counted using decoded timestamps. Counters measure work
submitted, with no physical display or audio hardware timing. Payload
rates exclude framing, transport and audio. The reverse audio streams
delivered about 50 blocks/s in each direction.

To repeat, stage `peer.mjs` and `playwright-core/` beside the player too.
Add `--browser` after the address in the World command, set `VIDEO_MODE`
on the server and pass the same mode after each remote peer's name.
Modes are `cpu`, `upload`, `capture`, `gpu`, `pipe`, `auto`, `signal`
and `movie`. The separate `cinema` check below covers the soundtrack and seeks. Include the Mac JSON in the comparison directory.

### A local movie in the Workshop

Use FFmpeg and ffprobe on the source machine to prepare a local video once.

```sh
node tools/verify/resources/prepare-movie.mjs input.mp4 output.cjmv
```

Optional trailing width and height default to 320 and 180. Choose even
dimensions that fit the receiving socket. The importer keeps the first
video and audio tracks, pads the picture to fit, resamples audio to 48 kHz
stereo and inserts silence for video-only sources. Reprepare old CJM1 files.
The CJM2 index has microsecond source timestamps, byte offsets, lengths and
a SHA-256 per independent VP8 picture and per 20 ms Opus packet. The hash of
the index identifies the entire prepared rendition. A different encode of
the same movie can have a different ID. Keep the same prepared file if
you want local playback on more than one machine. Preparation needs disk
space for temporary encoded tracks. Playback reads the index and individual
ranges. Independent pictures make seeks cheap at the expense of bitrate.

[FFmpeg passthrough](https://ffmpeg.org/ffmpeg.html#Advanced-Video-options)
retains variable cadence. The final picture duration is estimated from
the previous interval. An isolated still gets one second. The shared
Odin player searches timestamps at millisecond resolution, skipping stale
pictures under load. The negotiated Hz is a capacity hint. Audio follows
its own clock on the same timeline. The old two audio packets per picture
assumption would have forced every source to 25 Hz.

The Opus preparation step pads the encoder lookahead to one whole priming
packet. Playback decodes and discards up to four preceding packets on
seek, following the [80 ms recommendation](https://www.rfc-editor.org/rfc/rfc7845.html#section-4.6).
[WebCodecs](https://www.w3.org/TR/webcodecs-opus-codec-registration/)
and libopus consume the same packets. Movie audio requires Opus decode.
A browser publishing a prepared file needs no live encoder.

In a browser, focus the Workshop desktop and drop the prepared file on
the canvas. For automation use `await window.__fbStitchDebug.mountMovie(file)`
with a browser File. Mounting grants no broadcast rights. From Run → Resources
issue the two local connections. Replacing the file clears both connections.

```text
connect /dev/movie /net/to/room/image
connect /dev/movie-audio /net/to/room/audio
seek /dev/movie 20000
seek /dev/movie 4000
```

Native launchers can explicitly publish both tracks by setting
`COMPUTER_STITCH_MOVIE` to the absolute prepared path before joining.
For a local copy without publication use `COMPUTER_STITCH_LOCAL` or
mount the same file in the receiving browser. The publisher owns the
seek command. Times are milliseconds, with the preceding picture and
containing audio packet selected on the new timeline. A seek advances
the generation and flushes queued audio. Late subscribers join at the publisher's current
position. Choose player 2 with `window.__fbStitchDebug.select(2,2)` or
`COMPUTER_STITCH_IMAGE=2 COMPUTER_STITCH_AUDIO=2` if several peers publish.
The movie source can monitor its own file via the same subscription protocol.
Ordinary mixer and display offers cannot subscribe to themselves.

The shared Odin code in `shared/relay` selects the mutually supported
profile and schedules reads. The host supplies a local monotonic clock and
range reads. Each recipient has separate credits and a cursor. The server
checks grants and frame bounds. After START, IDENTIFY announces one index
hash to the subscriber. HAVE acknowledges an explicitly mounted match.
No local directories or asset inventories are advertised. A matched track
receives CLOCK at each seek and every 500 ms during playback. Each local
packet is checked before decode. Failed reads or mismatches switch the
track back to compressed delivery. DATA carries presentation milliseconds
plus one and generation in the last two words. Live blocks use zero.
The approach follows [Jellyfin's direct playback principle](https://jellyfin.org/docs/general/post-install/transcoding/).
A miss streams prepared bytes without decoding or transcoding at the sender.
There is no automatic download cache, hardware clock calibration or
background-tab guarantee. Incompatible picture dimensions require a
smaller rendition.

The design borrows the shared timeline idea from
[GMod Media Player](https://github.com/samuelmaddock/gm-mediaplayer/blob/master/lua/mediaplayer/players/base/cl_init.lua#L132-L154)
and [Metastream](https://github.com/samuelmaddock/metastream/blob/archive/packages/metastream-app/src/lobby/reducers/mediaPlayer.helpers.ts).
Stitch also needs to reach peers without a local copy of the source file.

To reproduce the cinema check, prepare the following synthetic source.

```sh
ffmpeg -nostdin -n -f lavfi -i 'testsrc2=size=320x180:rate=30000/1001' \
  -f lavfi -i 'aevalsrc=0.06*sin(2*PI*if(between(t\,18\,29)\,880\,440)*t):s=48000' \
  -vf "drawbox=x=10:y=10:w=105:h=80:c=cyan:t=fill,drawbox=x=10:y=10:w=105:h=80:c=red:t=fill:enable='between(t,18,29)',select='if(between(t,18,29),not(mod(n,2)),1)'" \
  -fps_mode passthrough -t 75 -c:v libx264 -preset ultrafast -c:a pcm_s16le test.mkv
node tools/verify/resources/prepare-movie.mjs test.mkv test.cjmv
```

Run the private Workshop check above with `VIDEO_MODE=cinema` and
`STITCH_MOVIE` set to the absolute prepared path on the Mac. Pass
`cinema` after each remote name. Set `STITCH_MOVIE` to an identical copy
on Newport only. Leave Windows without a copy. Add `--browser` for the browser publisher.
The probe delays Windows, patches Room feed to East throw, seeks forward
and back, and checks source identity, picture delivery, the two tracks'
timestamps and each PCM block's tone against its position. The original
`movie` study still exercises separate live mixer audio with a video file.

### Movie and live audio checks, 31 December 2026

The mixed Workshop test used native Mac, Newport Chrome and Windows Edge.
A 75 s synthetic 320×180 clip changed between approximately 29.97 and
14.985 frames/s. It occupied 6,317,321 bytes including the index. Opus
averaged 122.6 kbit/s including priming versus 1,536 for stereo S16LE.
During the native publisher run Newport decoded 295 local pictures and
628 decoded audio blocks with 26 clock updates per track and zero media payload
bytes. Windows received 723,434 video and 180,734 audio payload bytes,
decoding 262 pictures and 566 decoded audio blocks. Both began the two new
soundtrack generations at 20,000 and 4,000 ms with zero gaps or wrong tones.
The Mac reported zero desktop faults. The browser publisher run also
exercised switching from streaming to a matched local file after joining.
In the final browser run the three clients decoded 2,548 soundtrack blocks
with no gaps within a generation. The first returned block after the backward
seek was 4,020 ms on Newport and 4,000 ms on Mac and Windows. The sampled
picture and soundtrack timestamps differed by 33–86 ms. Picture scheduling
intentionally trails audio by 40 ms to prime the worklet.

In a separate live run the three participants sent visuals around a ring
and mixed sound in the reverse direction. All audio links negotiated Opus.
Both browser receivers averaged 49.9 blocks/s with zero tap and sender
drops. The native process reported zero drops. The tests used muted outputs.
These are delivery measurements, separate from physical speaker sync.
Use `node tools/verify/resources/compare.mjs DIRECTORY` on the JSON reports.

## Reproduce

Run from `computer` after building a matching desktop and World release.
The native compositor probe is described in [Desktop verification](../rack/library.md).

```sh
odin test shared/resource -vet -strict-style
odin test shared/session -vet -strict-style
odin run tools/verify/resources -o:speed -vet -strict-style
pnpm --dir hosts/web test
mkdir -p target/proof/recursive
node tools/verify/rack/desktop.mjs target/desktop/play target/proof/desktop
target/desktop/verify-compositor tools/verify/rack/recursive.kv3 target/proof/audio.bgra
COMPUTER_WORKSTATION_CAPTURE="$PWD/target/proof/mixed.png" node tools/verify/network/workstation.mjs target/workshop/native/player --browser
COMPUTER_WORKSTATION_CAPTURE="$PWD/target/proof/recursive" node tools/verify/network/workstation.mjs target/workshop/native/player --browser --recursive
COMPUTER_WORKSTATION_CAPTURE="$PWD/target/proof/room.png" node tools/verify/network/workstation.mjs target/workshop/native/player --browser --concurrent
COMPUTER_WORKSTATION_CAPTURE="$PWD/target/proof/exec.png" node tools/verify/resources/execution.mjs
```

The mixed test also checks the first score sent to a newly created tracker
output. It must reach the native peer intact and produce nonzero PCM. The
pane can become live one tick before the mixer discovers its checkpoint
capability, so pending state belongs to the exact pane lease until delivery.

The execution check bakes a temporary copy of World with Display bench
enabled, leaving the stock catalog unchanged. It interrupts the two test
executors after delegation and checks the resumed browser cable table,
native fault count and actual projected waveform pixels.

The benchmark alternates the original linear scan and indexed lookup over
the same live fan-out graph, checks both results and reports medians over
nine batches. First publication includes namespace creation. Lookup times
are CPU nanoseconds per destination, independent of rendering and networking.

### M5 Pro reference run

Odin dev-2026-12-nightly 0cb00f8, arm64, speed build.

| Connections | Scan per lookup | Indexed per lookup | First publication |
| ----------: | --------------: | -----------------: | ----------------: |
|          10 |         18.2 ns |             2.5 ns |           96.9 µs |
|          64 |         32.3 ns |             3.0 ns |          223.8 µs |
|         256 |         84.4 ns |             3.1 ns |        1,885.9 µs |

First publication is a single observation per size. This deliberately
isolates the per-frame lookup tradeoff. Building a large namespace still
requires conflict checks and formatting the inspector index on edits.
