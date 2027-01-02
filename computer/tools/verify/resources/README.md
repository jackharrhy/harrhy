# Stitch resources

Open **Run → Resources** in any desktop layout. The left column shows the
paths visible to that desktop. Page Up and Page Down scroll. `watch /proc/0/`
limits the live view to one application. `watch` clears the filter. Escape
dismisses the panel. Use `run prism` or the ordinary Run menu to start an app.

Use `stat /env/style` to read a document revision. If it returns revision
2, `write /env/style bond 2` saves only if that revision is still current.
On `Conflict`, read again before retrying. Omitting the revision or using
zero overwrites the current value. The graph revision guards the command
route independently. A child observes its provider's revision even when
several edits arrive in one update.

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
Prism occupies port 2 in the Projection fixture. For the native player the local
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
In Stitch, open **Run → Resources** and drag **Local mix** to **Broadcast**.
**Room feed → Speakers** monitors the selected participant. Unplug either
cable independently. During a delivery gap the speakers stay on the chosen
feed. Disconnecting restores the local monitor.

The chip processes samples directly. The room hosts negotiate stereo at
48 kHz, preferring Opus over S16LE when both support it. A live packet
holds 120 frames (2.5 ms) if both support 400 packets/s, otherwise 960
frames (20 ms). Encoded movies keep their original 20 ms packets.
Each sender has an encoder per grant, outside the audio callback.
Native builds look for static libopus through pkg-config. Use
`COMPUTER_OPUS=1` to require it or `COMPUTER_OPUS=0` to omit it.
The browser probes WebCodecs encoder and decoder support independently.
Each track owns its credit. Pictures can cover 50 ms of
flight subject to a 32 MiB decoded allocation budget per track, while audio
has 160 ms of credit at either rate. When acknowledgements stall, each sender retains
at most one additional audio window per listener, then expires the oldest
block. A slow reader cannot exhaust another reader's credit.
The underlying ordered stream can still delay sound behind a large picture.
The local mix tap precedes monitor mute and excludes received audio.

### Live codec benchmark

Install the libopus development files and run these commands from `computer/`.

```sh
cc -O3 tools/verify/resources/opus-bench.c $(pkg-config --cflags --libs opus) -o target/opus-bench
target/opus-bench
```

For each setting, the probe warms up for one second and measures ten
seconds of generated stereo noise five times in rotating order. The table
shows the median of the five p95 encode + decode times with libopus 1.6.1
at 96 kbit/s.

| Host    | 20 ms audio | 2.5 ms restricted low delay | Short packets over 2.5 ms |
| ------- | ----------: | --------------------------: | ------------------------: |
| Mac     |      126 µs |                       22 µs |                0 / 20,000 |
| Newport |      331 µs |                       75 µs |                0 / 20,000 |
| Windows |      217 µs |                       57 µs |                0 / 20,000 |

Restricted low delay reduced encoder lookahead from 312 to 120 frames.
The short setting used more total processing per second. Measured payload
plus the 32-byte CJRM2 header rose from 109 to 202 kbit/s, excluding ACKs
and QUIC. These timings exclude transport, device buffers and speaker latency.

## Three-machine check

Use a new private directory for each run. The default Workshop starts empty.
Build Projection separately so the baked player, browser and live authority
agree about Prism, CRT and Composite. From `computer/` on the Mac, build the
tools once, then prepare a fresh fixture.

```sh
node build.ts native target/manual-room ../games/world
node tools/verify/resources/fixture.mjs target/manual-projection
```

Stage `target/manual-projection/release/native/play/`, the peer script and
the resolved `playwright-core/` package side by side on each browser host.
Choose `peer.mjs` for the full wall or `stream-peer.mjs` for the protocol
check below. Use the same mode for both peers. Start the Mac last. Clear old peer reports before each run.

```sh
COMPUTER_PROJECT_DIR=target/manual-projection/world FRAMES=2050 \
  node tools/verify/resources/world.mjs target/manual-projection/release/native/player target/room-test TAILNET_IP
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

Pass `cable` after the peer name on both browser hosts to exercise the
Resources cable gesture instead of entering the send command directly.
Newport also unplugs and reconnects its sender. Build a second fixture
with `COMPUTER_OPUS=0` on the Mac to exercise the same patch with two
PCM links and a browser-to-browser Opus link.
Newport starts Sweep and drags the Room feed pin to the projector.
The Mac sends Prism to Newport, Newport sends CRT to Windows, and
Windows sends Composite to the Mac. Audio flows in the reverse direction.
Both browsers check the cable, actual uploads, PCM and the local monitor.
Collect both JSON reports and run
`node tools/verify/resources/compare.mjs DIRECTORY`. The comparison checks
the directed routes and distinct frames and samples during the live interval.
Remove temporary profiles and invitations after the run.

### Protocol without a display

For this run substitute `stream-peer.mjs` in both browser commands. Collect
the same two JSON reports and run the same comparison. Each browser uses
the packaged session and transport modules to join World, then opens a
CJRM2 stream. The browsers send marked 64×48 RGBA images and stereo PCM.
Each withdraws both subscriptions after four packets and requests them
again. The test checks fresh grants, sources, acknowledgements and markers
on browser-to-browser packets. The native sender uses the actual wall.
This run does not exercise browser drawing, patch edits or speaker output.

### Shader replay and prepared video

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

The execution check bakes a temporary copy of World with Display bench.
Chrome resumes locally on executor loss, then moves the same pane to a
second process with a fresh grant. On macOS and Linux the first process
wakes up while its replacement runs. The test checks the cable table,
native recovery and projected pixels. The [browser test](../../../hosts/web/test/execution.test.ts)
delivers two replies for the same tick in reverse ownership order and
checks that only the current one changes the checkpoint.

The benchmark compares a linear scan with indexed lookup on a fan-out graph.
First publication includes namespace creation. It then alternates two image
sources on one inlet, republishes the unchanged graph and lists directories
with distinct or interleaved children. These report p50 and p95 of 41 warm
batch averages. All timings are local CPU costs without rendering or networking.

### Three browsers with two songs

Use the stock Workshop release for this check. Put `peer.mjs` and
`playwright-core/` beside the player and beside each remote copy of
`play/`. Start the authority as above with `VIDEO_MODE=songs` and pass
`--browser` after the address. Before signalling start, generate the
non-musical fixture on the authority machine with
`python3 tools/verify/replay/loads.py target/room-test`.
Start the other peers with `xvfb-run -a node ../peer.mjs newport songs`
and `node ../peer.mjs windows songs`. Give both browsers time to start
before touching the start file.

The Mac loads the same score twice, connects one output and pulls and
restores its internal cable. Each peer checks the restored endpoints.
The four samples record browser animation intervals and projected frames
over 2.6 seconds per view. An animation callback can happen without a new
wall frame. Measure DSP separately with the bridge tests. Pass
`-define:PATTERN_TWIN_BENCH=true` and optionally
`-define:PATTERN_TWIN_BANK=diagnostic.xm` to the bridge test build, with
a dense XM generated by the same script next to the test in a disposable
checkout. The default fixture remains the small sample bank.

## External provider on a private Workshop

Use a private invitation for a participant in a room with a shared Stitch
board. The local operator supplies the source and the switch explicitly.

```sh
producer | computerjack play --join /private/publisher.invite --provider-stdin
```

The player runs offscreen, mounts the provider on its local Stitch graph
and connects both outputs to the room. It needs no keyboard or mouse input.
EOF after complete records ends the participant. A denied mount, empty
input, invalid header or partial final record returns an error. Do not
combine this mode with a tick limit or scripted input.
The producer owns the write end of a private pipe and paces the records.
Closing it withdraws the offer. The room client handles negotiation, VP8
or lossless video, Opus or PCM audio and separate credits per recipient.
A cartridge cannot name an executable or read host files through this path.

Each record starts with ASCII CJP1 followed by five little-endian u32
words, then the declared bytes. Only a complete record is delivered.

| Kind | Width or rate | Height or channels |         Frequency | Byte count | Payload                                        |
| ---- | ------------: | -----------------: | ----------------: | ---------: | ---------------------------------------------- |
| 0    |             w |                  h | frames per second |  4 × w × h | tightly packed RGBA8, top row first            |
| 1    |         48000 |                  2 |                50 |       3840 | 960 stereo frames, signed 16-bit little endian |

The image profile stays fixed until EOF. Malformed headers and truncated
records retire both endpoints. A stalled pipe must let the host continue
rendering. Publication uses `/dev/provider/image` and `/dev/provider/audio`.
Use Resources to disconnect either from `/net/to/room/image` or
`/net/to/room/audio`. Replacing a producer invalidates its routes.

After preparing the normal game assets, build the disposable Projection
fixture. Use a fresh output directory for each run.

```sh
node tools/verify/resources/fixture.mjs target/projection
node tools/verify/resources/provider.mjs target/projection target/test-bars
node tools/verify/resources/provider.mjs target/projection target/test-truncated truncated
```

For a different local producer pipe its output into the second command
and append `stdin`. The test uses a private loopback authority, muted
Chrome, and a native publisher. It observes image upload and PCM delivery.

### Explicit replay subscriptions

This is an experimental room protocol extension. It uses the same pinned
private World membership and ordered CJRM2 channel as the display and mixer.
It is outside the portable cart ABI. Only a local operator can attach a pipe
or start the external processor. Room packets never select an executable.

- Track 2 requests a combined recording. Image and audio grants cannot
  request it. Both sides name the other participant. The room only advertises
  this track to requesters, so older viewers still see the two ordinary tracks.
- The offer profile is `[32768, 0, 1, 64]`. A request places the starting
  block in word two. A new position replaces the grant. Eight blocks may be
  outstanding. The DATA profile contains the record size and absolute block
  index. A zero byte precedes each full block. A one byte precedes the final
  short block, which is empty for an exact multiple. ACK follows output.
- A recording can resume from a verified, block-aligned prefix. The receiver
  writes only the suffix. A live pipe starts at block zero. Replay data is
  opaque. A transfer boundary alone cannot restore a renderer or decoder.
- The native receiver creates a new, private destination file. A dash selects
  a supervised binary pipe on file descriptor 3 on POSIX. Standard output is
  reserved for diagnostics. Keep input on a separate participant from the app
  with a display. The command-line participant has one selected remote peer.

From `computer/` on Mac after building the native Projection fixture with
`COMPUTER_KEEP_STAGE=1` and enabling VP8 and Opus, run the following checks.

```sh
odin build tools/replay -out:target/tools/replay -vet -strict-style \
  -collection:shared=shared -collection:computer=sdk/odin \
  -collection:programs=programs -collection:engine=engine \
  "-extra-linker-flags:-fuse-ld=/usr/bin/ld -L$PWD/target/tools"
node tools/verify/resources/replay.mjs target/projection
node tools/verify/resources/replay.mjs target/projection /path/to/local-recording 7
```

For a recording you trust locally, `replay index FILE PAGE_HASHES` creates
a private file with one raw SHA-256 digest per block including the terminal
block. Pass the index as the last argument to
`replay receive TICKET GAME.PIN SOURCE FIRST_BLOCK DEST [PAGE_HASHES]`.
The receiver checks each page and the terminal position before output.
Keep the index local. An index from the same remote source as the data
does not authenticate the contents.

Use `replay send TICKET GAME.PIN VIEWER FILE|- --resume` to allow a replacement
grant. A pipe retains the eight outstanding pages (256 KiB) and applies
backpressure. It cannot rewind further. After two seconds without progress,
a receiver with verified output can retry the pinned room up to four times
from the first missing page. It keeps the output open. Index failures and
explicit revocations stop the transfer. A live pipe can use a one-use
publisher key instead of a file index.

Append `--rate-kbps RATE` last on the publisher to space page submissions.
The limit includes the relay header and applies to retransmitted pages after
a new grant. Unused time never accumulates. QUIC packet overhead and network
retransmissions are additional.

Set `REPLAY_DISCONNECT=1` to drop the original UDP path in the local test.
`REPLAY_OUTAGE_MS=20000` also drops replacement connections for 20 seconds.
For an external sender, `REPLAY_PUBLISHER` is a local JSON argument array.
The harness appends the replay executable, private ticket path, pin path
and viewer number. In recording mode the producer must deliver the same
file being checked.

The first check sends generated bytes. The second caches seven blocks locally,
then verifies the complete SHA-256 after receiving the suffix. With
`REPLAY_SSH` and `COMPUTER_QUIC_BIND` set, the generated test can instead use
a Linux Chrome participant with Playwright installed under
`~/repos/personal/harrhy`. Only the one-use invitation and three browser modules
use the SSH setup pipe. All test payload goes over WebTransport.

The `verified` provider test paces the sender at 4.7 Mbit/s of input. It
precomputes trusted block hashes from a local fixture and verifies each
incoming block before the external adapter receives it. It exercises a
real cable drag from Room feed to East throw, WebGPU, and muted browser
audio. Wide-area live input still needs a trust policy for the decoder.

Use `late` in place of `verified` to wait for 24 MiB of decoded local pipe
traffic before starting Chrome. The viewer wires the live feed to the
projector, switches to a seat without an image or audio offer, checks that
both counters stop, then switches back and requires new frames and PCM.
This covers subscription recovery on a connected viewer. Losing the QUIC
session, reconnecting with a new invitation and restoring GPU state are
separate cases.

### Live replay from a trusted producer

A source that cannot know future frames uses a fresh, randomly generated
32-byte key for one match. Append `--live-key KEY_FILE` to both
`replay send TICKET GAME.PIN VIEWER - --resume` and
`replay receive TICKET GAME.PIN SOURCE 0 -`. The operator supplies the key
on a separate private control channel. Never reuse it or deliver it to
the server or preview clients. Each page holds a 32-byte HMAC-SHA256
tag over the little-endian 32-bit page number and up to 32,732 payload
bytes. The last payload is shorter, possibly empty. The receiver verifies
the position and tag before writing. This authenticates the producer.
It cannot make an untrusted decoder or producer safe.

The receiver can enter the room while the publisher boots. Until the first
grant it renews its request every ten seconds for up to three minutes.
After the first authenticated page the normal progress timeout applies.

```sh
REPLAY_LIVE=1 REPLAY_DISCONNECT=1 node tools/verify/resources/replay.mjs target/projection
REPLAY_LIVE=wrong-key node tools/verify/resources/replay.mjs target/projection
```

For a live provider test, replace `late /private/clip` with `live -`.
The harness requires `REPLAY_PUBLISHER` and appends `--live-key` plus
a temporary file path to that command. The operator selects both the
publisher and decoder locally. To measure encrypted traffic, set
`REPLAY_METER_IP` to the producer's private tailnet address, or
`127.0.0.1` on loopback. This routes only that publisher through a local
UDP forwarder and counts bytes in each direction including retries.
The peak covers a sliding second. The meter excludes outer IP, UDP and
tunnel headers, file setup and downstream preview traffic.

### Simultaneous preview viewers

`provider.mjs` accepts optional `COMPUTER_PREVIEW_CLIENTS`, a JSON array
of argument vectors for trusted local test launchers. Each child receives
one private JSON object on stdin with its invitation and four public
browser modules. Forward that input over an authenticated private pipe to
a matching `replay-web.mjs` alongside Playwright Core. Return the browser's
stdout and exit status unmodified. Keep invitations out of command lines
and logs. Remote viewers require the room's own private tailnet IPv4 in
`COMPUTER_QUIC_BIND`. The room and player remain local by default.

To check the extra observer on the same Mac from `computer/`, use

```sh
COMPUTER_PREVIEW_CLIENTS='[["node","tools/verify/resources/replay-web.mjs"]]' \
  node tools/verify/resources/provider.mjs target/projection target/preview-proof bars
```

The additional viewers independently join over WebTransport, ask only for
VP8 and Opus, and fail on a replay message. Each must decode at least 100
frames and 150 stereo packets, detect ten changes on a reduced canvas and
measure non-silent PCM. They test transport and decoding. The main Chrome
observer separately exercises the Workshop, cables and projector.

For a bounded backpressure check, set `COMPUTER_PREVIEW_STALL=1` with at
least one extra observer. The first extra browser withholds seven Opus
acknowledgements, continues accepting video, then releases the accumulated
credits 55 ms after receiving the eighth packet. The publisher must defer
video for that viewer and report zero audio expirations. This checks
publisher queues. It cannot detect speaker glitches.

The additional observers request a private media-only lease by default.
This suppresses the periodic game snapshots without changing membership or
grant checks. Set `COMPUTER_PREVIEW_ENTITIES=1` to restore them as a control.
The observer checks the datagram byte count in both modes.

A compatible browser opens a second bidirectional WebTransport stream on
the same connection after the room HELLO. Only audio deliveries and their
mount and revocation messages move to this stream. Grant requests and
acknowledgements still go through the control stream. Each viewer can
request timed Opus from an external provider. The relay retains up to 50
outstanding packets for that profile. Live audio has 160 ms of credit,
or 64 packets at 400 Hz and eight at 50 Hz. In timed mode the DATA rate word is a presentation timestamp in
milliseconds plus one, from the source PCM clock on both tracks.

The preview harness queues encoded VP8 and Opus for ten seconds (two for
test bars) before playout. The shared browser module schedules PCM into a
muted Web Audio sink, measuring the smallest scheduling margin. A missing
20 ms block, a missed scheduling deadline, or an oversized queue fails
the probe. A late video frame can still leave a held picture. The ten
seconds apply to preview viewers only and are additional to any startup
buffer inside a producer. Normal Workshop clients continue to use live
media.

On POSIX, set `COMPUTER_PROVIDER_PAUSE=1067` with a verified recording to
pause the local adapter after it publishes 80 MiB. The adapter command
must run the producer directly or use `exec`. This suspends only the child
process. Use the timed preview and credit hold above to check recovery
while both QUIC endpoints continue running. The probe rejects a timeout
even if the producer returns zero. Check the producer's terminal frame
and sample counts against the fixture as well.
