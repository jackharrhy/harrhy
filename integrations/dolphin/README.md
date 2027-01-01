# Sluggers GX spectator experiment

An optional Stitch provider built around Dolphin's FIFO recorder and player. The console runs once on the sender. The Mac replays GX commands and ordered memory writes with Metal. It receives stereo game audio over the same connection. Build it separately from ComputerJack. The adapter runs in its own process.

Use only your own verified disc and trusted endpoints. A GX capture carries game data. Keep disc images, profiles, packet streams, screenshots, builds and log files outside the repository. Use a private room with explicit replay grants. The older direct benchmark relies on its private link for authentication. CRC32 detects accidental divergence. This parser expects the exact matching encoder.

## Fixture

- The input is USA RMBE01 revision 0. Start from a new profile. The setup script selects Mario Stadium and enters exhibition mode with an emulated Wiimote. The input times are specific to this title and boot sequence.
- The lineup reader, fixture and match checks derive from Jack's Starworks runner, commit 3c6013531c304c82f1a6bf741c833479b9621416. The roster mapping and MIT notice are in `starworks/`. The other useful reference was `sluggers-characters` at fbf3def.
- `lineup.py` validates two distinct nine-player teams and their positions. The sender reads the order task, installs the lineups in emulated RAM, chooses the batting side, and releases all four pads on the way into play. It checks both batting orders, the initial nine defenders, and the inning setting against game state. It stops two seconds after a terminal state. It doesn't require a custom DOL, Gecko loader or the original server.
- The test uses one regulation inning, with normal extra innings on ties. The original demo's metadata describes seven innings. Only the lineup and fielding tables come from that fixture. No custom stats or league rule package is installed. Run `python3 -B -m unittest test_station` here to check the fixture and accounting.

## Build outside this directory

Pin [Dolphin](https://github.com/dolphin-emu/dolphin/tree/c0e9ed325a686c258f027355a357ca069d0a6229) and its required submodules. Keep its GPL notices. Use a clean disposable source copy for the sender overlays. The build scripts assume a sibling `dolphin/` and a copy of this directory called `src/`. Run commands from their parent. The Mac helper instead takes the Dolphin checkout path as an argument. Use 64-bit systems with little-endian byte order.

- Linux requires CMake, Ninja, a C++20 compiler, Dolphin's dependencies, Opus, liblzma, zlib and zstd development files. Run `sh src/linux.sh`, `sh src/linux-overlay.sh`, then `ninja -C build -j4 dolphin-nogui`. Copy `src/server.sh` to the scratch root. Put a private disc at `disc.iso`. For the original Vulkan path run `bash src/cast.sh RUN` over SSH with compression off and stdout piped directly to the Mac viewer. Choose a fresh, simple run name. The optional `headless.py` optimization is for a dedicated single-threaded Null build only. Run it once after overlaying, choose Null in server.sh and set GX_NULL_ONLY=1. Never enable the comparison cache with a parallel guest CPU.
- Windows uses the Visual Studio 2026 x64 native tools with CMake and Ninja. The script expects the Build Tools installation. The scratch directory also contains Opus 1.5.2 in `opus/` and unpacked pinned FetchContent sources for glslang, watcher, zlib-ng, xz (in liblzma), lz4 and libusb-cmake. Include Microsoft's WIL and bzip2 submodules. Run `python src/windows.py` once, then `cmd /c src\\windows.cmd`. The native sender uses the Null backend. It omits decoding the server-side XFB image and reuses already checked prefixes within one synchronous FIFO call.
- On Apple Silicon use Homebrew dependencies under /opt/homebrew. From an empty directory run `sh /path/to/src/mac.sh /path/to/dolphin`. The overlay relinks the no-GUI target with a streaming FifoPlayer and a 3840×2160 Metal drawable. The window is 1280×720 points. The six-times EFB and the final drawable have different sizes. The Mac needs no disc.

## Stitch and ComputerJack

The supported test path uses the [private room transport](../../computer/tools/verify/resources/README.md).
Dolphin is an external process. ComputerJack knows only ordered replay bytes,
RGBA8 preview frames and stereo PCM. The optional receiver runs on macOS.
In provider mode it renders into a private 3840×2160 Metal texture on the same command queue as the preview pass. It publishes a reduced 640×360 preview
every second presentation, plus 48 kHz sound. The subscriber can negotiate
a smaller viewport. The preview uses the ordinary VP8 and Opus paths.

In a fresh private directory, build the receiver using the Mac instructions.
Then from `computer/`, use an already captured local recording and a fresh
test output directory. The fixture must contain enough playback for the
sustained browser test.

```sh
adapter="$(cd ../integrations/dolphin && pwd)"
GX_PROVIDER=1 node tools/verify/resources/provider.mjs target/projection \
  target/proof-dolphin verified /private/clip sh "$adapter/watch.sh" /private/receive
```

The proof directory contains private screenshots and may contain local
Dolphin state. Keep it out of source control. The harness starts four
participants in one disposable room. Two transfer the recording, one
publishes the rendered preview, and Chrome connects Room feed to East throw.
The receiver waits 12 seconds by default. Its compressed queue holds up to
16 MiB or 2,048 records, with one oversized record allowed in an empty queue.
Only 16 decoded frames are queued. The first frame carries startup state.
A new viewer can join the room preview while replay is running. Starting a
fresh decoder at an arbitrary mid-game block is unsupported.

For a frozen league export, run
`python3 -B frozen.py league.json characters.json --match ID --home TEAM_ID`.
The mapping file is a JSON object keyed by season player ID with console
roster names as values. Use the resulting JSON with `station.py --fixture`
or `MATCH_FIXTURE` for server.sh. This validates frozen orders for a live
match. Home team is explicit and starred settings are rejected. The
exhibition still uses the fixture stadium and rules.

## Viewing an existing room

Run the Mac receiver in a private working directory. The operator needs
two distinct invitations, one to receive replay bytes and another to
publish a normal Stitch feed. Both must belong to the same trusted room.
The sender needs its own invitation and the replay receiver's participant
number. Use the same one-use key on those two replay endpoints only.
Set the paths below to absolute paths. The local player needs the same
World build as the authority. Use a room with a shared Stitch board.

```bash
set -eo pipefail
"$REPLAY" receive "$RECEIVER_INVITE" "$PIN" "$SENDER_NUMBER" 0 - \
  --live-key "$MATCH_KEY" 3>&1 1>&2 |
  GX_PROVIDER=1 sh "$ADAPTER/watch.sh" "$RECEIVE" |
  "$PLAYER" play --join "$PUBLISHER_INVITE" --provider-stdin
```

Descriptor 3 carries verified replay bytes. Diagnostics stay off the
media pipe. The Mac renders GX locally and publishes image and audio
to subscribers. A spectator selects that publishing participant's Room
feed on the shared board, then connects it to a projector. No game disc,
key or Dolphin executable is needed on preview clients.

Check every process's exit status. In provider mode a broken pipe or an
overflow in either adapter queue fails the receiver even if Metal
presented every frame. Stitch counters only cover what reached its pipe.
The native participant exits on complete input and fails a partial record.

The direct pipe above ran on Mac with the unmodified Workshop spawn points
and a 1,400-frame recording, with no spectator connected. The provider
mounted and consumed 701 images and 1,168 stereo blocks. A separate test
with Chrome viewers forced a 20 s replay outage, resumed at page 243 and
delivered the same record counts with no drops in the adapter or publisher.
The browser observations cover part of the clip. They do not prove
continuous playout through a 20 s outage.

## Native room publisher

Run `station.py --room REPLAY TICKET GAME_PIN VIEWER` on the producer.
The arguments identify the local ComputerJack replay binary, private room
invitation file, matching game pin file and intended viewer number.
The station asks the ComputerJack publisher to pace all room pages at
4,300 kbit/s by default. Pass `--rate-kbps` to change the submission rate.
QUIC retries and network bursts can exceed this rate. The Python pacer is
only used by the direct benchmark. No second socket
carries logs. Use `--emulator` and `--fixture` for a fresh private match or
`--recording` for a previously captured stream. Only a known recording has
a precomputed trusted page index on the viewer. Never automatically open a
remote capture in the native emulator.

This loopback check from `computer/` runs the paced sender through a private
Workshop, severs the receiver path and checks every byte after reconnection.

```sh
export REPLAY_PUBLISHER='["python3","-B","../integrations/dolphin/station.py","--recording","/private/clip","--room"]'
REPLAY_DISCONNECT=1 node tools/verify/resources/replay.mjs target/projection /private/clip
unset REPLAY_PUBLISHER
```

### Live match

Use `--live-key KEY_FILE` with `--room` to authenticate a fresh match. A
private launcher on the receiver handles remote setup. It receives the
local replay tool path, invitation path, pin path, viewer number and
`--live-key` with a one-use key path. Transfer the invitation, public
certificate, pin and key privately to the trusted station. Run the locally
built publisher there, with the sender's own disc in its working directory.
Forward its exit status and the `FINAL` and `GX_CAPTURE` lines on stderr.
Remove temporary files at the end. The operator controls the launcher.
No invitations, game data or machine-specific login scripts belong in Git.

```sh
# On the sender, using local paths supplied by the private launcher
python -B src/station.py --emulator build26/Binaries/DolphinNoGUI.exe \
  --run fresh-match --room replay.exe viewer.invite game.pin 4 --live-key live.key
```

On the Mac, set `COMPUTER_QUIC_BIND` to its tailnet IP and `REPLAY_METER_IP`
to the sender's. Run from `computer/` with a new private proof directory.

```sh
adapter="$(cd ../integrations/dolphin && pwd)"
REPLAY_PUBLISHER='["/private/start-station"]' GX_PROVIDER=1 \
  node tools/verify/resources/provider.mjs target/projection target/proof-match \
  live - sh "$adapter/watch.sh" /private/receive >/private/room.log 2>&1
python3 -B "$adapter/report.py" --room /private/room.log
```

The report requires a completed, verified CPU match, every recorded frame
and presentation in order, a 3840×2160 target, matching byte counts and
zero provider drops. The room harness checks preview clients separately.
Keep Python assertions enabled. For a short rehearsal without a fresh boot
the local `--recording` launcher above also accepts this mode, but cannot
supply a new game result.

## Historical direct transport benchmark

Use a new private working directory on the Mac. For Linux pipe sender output to `sh /path/to/src/watch.sh /absolute/path/to/receive macos` there. For Windows use these endpoints on a private tailnet, substituting the two device IPs and an unused high port. Only the selected sender address can connect. The second connection carries diagnostics after the game.

```sh
# Mac
python3 -B /path/to/src/station.py WINDOWS_IP PORT --local MAC_IP --receiver /absolute/path/to/receive
# Windows, in the sender scratch directory
python -B src/station.py MAC_IP PORT --run exhibition
```

Run `python3 -B /path/to/src/report.py /path/to/trial`. The SSH variant needs the matching sender run.log and verbose ssh.log in that directory. Keep private SSH diagnostics local. Run without Python optimization so assertion checks are active.

## Measurement

The initial register image is followed by indexed frames. Each carries ordered commands, referenced RAM, reset flags and a checksum of the uncompressed GPU input. Repeated draws, matrix uploads and dynamic vertex ranges use separate dictionaries and predictors. The audio path taps emulated DMA, converts to 48 kHz and codes stereo Opus in 20 ms packets. A final partial packet can be shorter than 20 ms and is discarded.

The payload pacer targets 4.7 Mbps. The original benchmark waited five seconds, then targets 60000/1001 presentations per second. The report divides all transmitted application bytes by the nominal game duration. Raw five-second demand can exceed the link budget. The ideal-link simulation charges each frame to a serialized queue as it becomes available at nominal speed. Its worst backlog is the minimum lead for that trace before adding encode costs or jitter. The separate real playback counters include the effects of a slow source. An empty audio queue on submission is a starvation warning, not a measurement of speaker output. MAC/IP, VPN and retransmission overhead require separate network measurement.

## Reproducing the baseline

Read [NOTICE.md](NOTICE.md) before building. From bench/ run
`python3 -B test.py` for the synthetic DFF round trip and use
`python3 -B bench.py --help` for local measurements. The silent tournament
used short Mac captures. The two JSON summaries used longer full matches
over SSH and TCP before the provider integration. Keep these runs distinct.

## Integration checks

One 1,400-frame capture was replayed twice through the Mac private room.
The input was 11,036,675 bytes, paced at 4.7 Mbit/s. The receiver verified
337 blocks in 19.04 seconds. Metal presented every frame. The preview pipe
delivered 701 images and 1,168 stereo blocks without queue drops. In the
sustained test Chrome observed 489 uploads and 839 PCM blocks before the
test viewer exited. In the late test Chrome subscribed during playback,
disconnected both inputs, then resumed from 146 images and 245 blocks to
207 images and 347 blocks. Both tests used muted browser audio.

A separate transport test recovered a local seven-block prefix and verified
SHA-256 after receiving the remaining 10,807,299 bytes. Linux Chrome and
Windows Edge each verified 500,003 generated bytes from a Mac room.
These checks measure neither full-match wire bitrate nor hardware playback.
The earlier full match used a separate direct transport. A live
Windows-to-Mac match via a Linux room remains unverified.

## Private replay checkpoints

For a trusted recording with at least 1,202 frames, run from `computer/`
with a new output directory. Use the same receiver build throughout.

```sh
python3 -B ../integrations/dolphin/checkpoint.py /private/receive \
  /private/clip target/projection /private/proof --frame 1200
```

The harness resets the encoder dictionaries eight frames before the chosen
presentation. It compares uninterrupted playback of the original with both
the indexed playback and a fresh process reading only the granted suffix.
The first eight presentations after recovery stay hidden. Check mode reads
back the entire 3840×2160 render target and records CRCs of both pixels and stereo
PCM. Normal preview playback avoids this full readback.

The checkpoint belongs to this viewer, recording and executable. It holds
emulated RAM, video state and an Opus packet history. The decoder rebuilds
its audio history on startup. Keep the initial `start.dff` and the private
`local-*.gxs` file together. Never accept either from a remote peer. Only
indexed replay bytes travel on the room channel. The test verifies the
original prefix plus the received suffix against the local recording before
launching the decoder. The harness supplies the requested block explicitly.
With `REPLAY_DISCONNECT=1`, the receiver can also reopen its connection
mid-suffix using the trusted recording index and a replacement grant.
This preserves a running decoder. A cold start still needs the local checkpoint.

On a 1,400-frame Mac run, adding one restart increased the recording from
11,036,675 to 12,701,855 bytes. Rejoining at block 287 transferred 3,297,439
bytes in 424 ms on loopback. All 200 measured frames and audio blocks
matched the unmodified run. The local cache took 53,863,173 bytes. The
GPU and RAM snapshot paused playback for 146 ms even with compression
on a worker. Restore took 342 ms excluding process startup and warm-up.
This is a correctness test. Periodic foreground snapshots remain too
expensive for smooth live playback.

## Simultaneous spectator test

A Mac authority ran the native replay participants, Metal receiver and
provider. Mac Chrome patched the preview onto the projector, left its
subscriptions and resumed. Newport Chrome and Windows Edge joined this
same room as preview-only clients. They used WebTransport, VP8 and Opus.
They never received the replay grant. The additional browser tests stopped
after decoding at least 100 images and 150 audio packets with changes in
the picture and non-silent output. No speakers were tested.

The offscreen renderer matched the previous window renderer for the 200
tested 4K and audio checksums. The first measured window run under load
took 26.14 seconds for a 23.36 second recording. A subsequent offscreen
run took 23.38 seconds. These single runs include variable system load.

With early video deferral, two separate runs withheld seven audio credits
on Newport using the [pressure test](../../computer/tools/verify/resources/README.md#simultaneous-preview-viewers).
Each run delivered all 337 verified blocks on the Mac and the adapter
lost zero input records. The numbers below count 20 ms blocks that expired
in the publisher's per-viewer audio queue after the adapter.

| Run    | Mac Chrome | Newport Chrome | Windows Edge | Elapsed presentation |
| ------ | ---------: | -------------: | -----------: | -------------------: |
| First  |          0 |              0 |            1 |              23.45 s |
| Repeat |          0 |             11 |           38 |              23.44 s |

Both runs failed the zero-expiration test. A separate local moving-bars
control with the same credit hold deferred six pictures with no audio
expiration. The remote tests demonstrate simultaneous decoding, with
unresolved pressure on the room delivery path. The three computers did
not run three copies of Dolphin. A replay of a recorded segment does not
establish the full-match live wire rate.

### Buffered preview measurements

Splitting delivery streams alone left 10 expired Opus blocks on Newport
and 279 on Windows in one run. Disabling entity traffic still left 17 and
58 in the next run. Packet gaps exceeded 400 ms. These observations vary
with the network and do not isolate the cause of the gaps.

Two further runs used timed subscriptions, ten seconds of compressed
preview buffering, and the same withheld audio acknowledgements. Both
delivered all 337 replay blocks to the Mac and presented all 1,400 frames
with zero dry reads, provider drops, or publisher expirations. The remote
browser tests monitored a shorter playout interval and then revoked both
tracks. Audio was scheduled into a muted sink. Slack is measured at the
time of scheduling against the browser audio clock.

| Observer       | Entity bytes | Pictures / audio blocks tested | Max picture / audio arrival gap | Minimum audio scheduling slack |
| -------------- | -----------: | -----------------------------: | ------------------------------: | -----------------------------: |
| Newport Chrome |            0 |                      100 / 254 |                    463 / 355 ms |                          58 ms |
| Windows Edge   |            0 |                      103 / 317 |                    967 / 326 ms |                          68 ms |
| Newport Chrome |      574,080 |                      103 / 224 |                    371 / 333 ms |                          57 ms |
| Windows Edge   |      554,496 |                      101 / 245 |                    608 / 325 ms |                          70 ms |

The source was a private recording sent on the Mac. This test measures
the browser fallback in a shared room. The Mac's earlier direct Windows
transmission and 4K replay measurements are separate experiments.

### Source stalls

With a fresh receiver and the combined Pattern build, a 1,067 ms source
stall at presentation 173 was followed by a burst that expired five live
audio blocks on the Mac. The provider now limits catch-up to 10% of each
frame period. The hidden Metal producer uses a scoped macOS activity while
streaming and allows idle system sleep. A timed-out producer or one that
exits before draining its input fails verification.

With `COMPUTER_PROVIDER_PAUSE=1067` and `COMPUTER_PREVIEW_STALL=1`, the
Mac rerun recorded both a 1,122 ms gap at frame 173 and the injected
1,080 ms gap at frame 180. All 1,400 frames and 1,121,280 stereo sample
frames reached the end in 27.58 seconds of presentation. The publisher
reported zero expired audio blocks and the extra buffered Chrome viewer
scheduled its 210 decoded blocks with at least 89 ms to spare. The live
projector can still pause when its source stalls. Only the timed browser
viewer uses the extra playout buffer.

A follow-up on the same build without the injected source pause completed
in 24.12 seconds of presentation, with the same frame and sample counts,
no expired audio and 90 ms minimum scheduling slack for 192 monitored
Opus packets. These last two tests used a local Mac authority, a local
late-joining Chrome projector and a separate local Chrome spectator.

## Forced network interruption

On a Mac loopback run, the test dropped the replay receiver's UDP path after
a third of the recording, then blocked all replacement paths for 20 seconds.
The replacement grant resumed at page 113. All 337 blocks arrived. The
receiver presented 1,400 frames and emitted 1,121,280 stereo sample frames.
The live projector visibly paused and resumed. Its six-second throughput
check passed after the first refill. A separate muted Chrome viewer with
10 seconds of playout lead saw a 3,961 ms gap in arriving audio and
scheduled 102 blocks after it with at least 88 ms of slack across the test.
Maximum decoded picture hold was 156 ms. The outage affected the upstream
replay link only. This measures scheduling, not physical speaker output.

To repeat, add `REPLAY_PROVE_GAP=1 REPLAY_DISCONNECT=1 REPLAY_OUTAGE_MS=20000`
to the local `late` provider test with `COMPUTER_PREVIEW_STALL=1` and
`COMPUTER_PREVIEW_CLIENTS='[["node","tools/verify/resources/replay-web.mjs"]]'`.

## Windows to Mac over QUIC

A native Windows replay publisher ran the Python station with a private copy
of the same 1,400-frame recording in two six-participant Workshop tests.
The Windows participant was linked on Newport with the pinned Windows SDK,
picoquic and OpenSSL. The Mac ran the authority, native receiver, external
Metal adapter, native preview publisher and a late Chrome projector client.
Newport Chrome and Windows Edge were additional preview-only participants.

| Run                          | Replay blocks verified | Mac pictures / stereo frames | Newport minimum audio slack / longest picture hold | Windows minimum audio slack / longest picture hold |
| ---------------------------- | ---------------------- | ---------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| Normal                       | 337                    | 1,400 / 1,121,280            | 25 / 121 ms                                        | 57 / 120 ms                                        |
| Delayed Newport audio credit | 337                    | 1,400 / 1,121,280            | 18 / 214 ms                                        | 67 / 1,343 ms                                      |

The Mac provider reported zero image and audio drops in both runs. It deferred
video for individual subscribers. The stalled run included a visible freeze
on Edge. Browser values cover the muted observation intervals, not the entire
recording. The 4.7 Mbit/s pacer applies only to the input. This does not
measure total network cost, delivery to multiple previews or a new live match.

For a split-machine test, set `COMPUTER_QUIC_BIND` to the authority's private
tailnet address and use a local `REPLAY_PUBLISHER` launcher with the provider
harness. Forward the producer's invitation, the adjacent public `room.crt`
and matching game pin over a private control channel. Keep the room key on
the authority. Select a locally built Windows executable and start the
station on Windows with the same private clip, assigned viewer number and
the three local files. Pass the invitation and pin as file paths. Place the
certificate beside the invitation. Keep the independently trusted index
on the receiver. Remove temporary invitations after the test.

### Two complete live exhibitions

Windows ran a new CPU match from the private disc for each trial. Both
finished 3–0 in the third inning. The Mac verified every authenticated
page, presented every frame to the 3840×2160 Metal target and published
the reduced preview. The receiver checked the cumulative stereo frame
count at every presentation. The local provider dropped no frames or
PCM blocks. Neither trial sustained real time.

| Measurement                              | Original timer, 4,300 kbit/s | Precise timer, 3,600 kbit/s |
| ---------------------------------------- | ---------------------------: | --------------------------: |
| Pictures                                 |                       38,905 |                      38,903 |
| Stereo sample frames                     |                   31,160,640 |                  31,158,720 |
| Nominal duration (s)                     |                      649.065 |                     649.032 |
| Sender duration (s)                      |                      779.555 |                     853.904 |
| Playout duration (s)                     |                      808.904 |                     843.683 |
| GX and Opus bytes                        |                  245,859,071 |                 245,857,612 |
| Publisher UDP bytes                      |                  254,004,315 |                 253,875,865 |
| UDP at nominal game speed (Mbit/s)       |                        3.131 |                       3.129 |
| UDP over measured transfer time (Mbit/s) |                        2.604 |                       2.376 |
| Peak sliding second (Mbit/s)             |                        5.687 |                       5.621 |
| Presentation gap p99 (ms)                |                        105.2 |                       157.9 |
| Gaps over 100 ms with next frame decoded |                          672 |                           0 |
| Gaps over 100 ms awaiting decode         |                            0 |                         618 |

The meter counts encrypted forward datagrams at the Mac, including retries.
It excludes return traffic, outer network headers, tunnels and redistribution
to spectators. The 12 s initial replay delay is excluded from playout time.
The two runs changed both pacing and timer. They cannot isolate either
effect. An independent same-clip comparison of 1,400 frames on the Mac
reduced p99 from 23.44 to 16.90 ms with the precise timer. The room default
combines this timer with the original 4,300 kbit/s setting. That combination
has not been timed for a full match.

The Mac Chrome projector reconnected during both runs. Newport Chrome and
Windows Edge each checked at least 100 preview frames and timed audio with
ten seconds of extra buffering. These were short muted observations.
Longest holds were 125/160 ms in the first run and 340/895 ms in the second.
Neither a gapless broadcast nor physical speaker output has been verified.

The report counts a frame as already decoded when its RX record precedes
the previous PLAY record. A later RX can reflect slow emulation, page
submission, network delivery or decoding. Trace these separately before
changing the buffer size.
