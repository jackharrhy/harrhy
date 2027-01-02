# Pattern in Stitch

Build with `node build.ts native target/levels ../games/world`. Press **E** at the Workshop wall. A fresh session has an empty canvas. Drop a supported score on the root to create a song. Everyone in the room can see it.

Choose **Open** on the song to edit its grid and cables. **Root** returns to the parent. Choose **Run → Monitor** and wire a song's output to the monitor to hear it. Each drop creates an independent performance even when the files match. A disconnected song keeps time. **Run → Clear workspace** removes the room's patch for everyone.

Sampled projects expose the stereo mix and dry channel sends. Chip projects use the voice drivers and chips named by the score. The [Ensemble preset](../stitch/ensemble.kv3) remains available as an example with all three chips on the standalone desktop at `/#canvas=ensemble`.

### Rewire a sampled song

**Pattern** edits the score. **Sequencer** follows its timing and runs the voices together. Open the song to see a pair of nodes for each instrument in the file.

- **Instrument** selects a bank entry with the arrows. The note chooses a sample within that entry. Drag its mapping cable to a **Sampler** to change what that slot plays without editing any notes.
- **Sampler** selects the instrument number used in the score. Click across the level bar for 0–200% gain or use **Mute**. The scope shows the signed peak of each block, summed across the voices using that slot.
- Pull a mapping cable to stop that slot, including release tails. Reconnect it and listen for the next note. Leave the sampler chain connected to **Sequencer** so it receives the slot assignments.
- To send a track through an effect, use its dry channel pin on **Sequencer**. The mapping cable carries an instrument selection, not an audio signal.

### Edit the score

- **Order**, **Row** and **Bank** select an order, a page of 16 rows and a bank of four channels. All positions are hexadecimal. Selection is local.
- Click a lane label to see its volume column. Click a cell to set a note using **Oct** and **Inst**. Repeated clicks advance through the semitones, OFF and empty. The green bars set row volumes. A pattern shared by several orders changes in all of them.
- Choose **Inst** and **Step** to page through an instrument's volume macro. Click an amber bar to change its level. The green underline marks the imported loop. Changes affect every note using that instrument.

The tabs are local views of the same cells. **Tracker** puts time on the vertical axis. Click individual pitch, instrument and volume columns to change them. **Automation** exposes all four level lanes of this bank. Empty values inherit the last setting. **Grid** shows notes, selected lane levels and the instrument sequence.

The amber A, B and C outputs carry timed pitch and level changes. SN Voice, AY Voice and GB Voice turn these into chip registers on the green cables. Plug any event output into a driver. A driver plays only lanes it has hardware channels for. Connect a running Clock to sync to sixteenth notes, or leave it free to use the module tempo.

Short MIDI clips follow the existing four-lane card convention, quantized to 64 sixteenths with one tempo. The import keeps pitches and treats each occupied step as a gate. For sample modules, use `odin run tools/song -- source.xrns notes.pat1` or supply an XM file, then drop the .pat1. This is an explicit pitched arrangement for the chips. It keeps repeat references, splits note columns into lanes and rounds levels to four bits. Drop the original XM for sampled editing. Use .fsng for compiled playback. Keep the source file.

Start a private room from the computer directory after building. The server prints one invitation file for each player. Open the URL in an invitation file with Chrome. To see individual cells up close, use **Pattern** in the Workshop bar or **+** on the pane. Physical card controls remain under **Run → Cards**.

```sh
COMPUTER_PROJECT_DIR="$(cd ../games/world && pwd)" \
COMPUTER_ENGINE_DIR="$PWD/engine" \
COMPUTER_DATA_DIR="$(mktemp -d)" \
target/levels/native/player serve --map workshop --players 3
```

## Edit an XM

Drop a FastTracker II XM 1.04 file at the root. Open the song and use **+** to
expand the same [tracker grid](../../sdk/odin/pattern/surface.odin) used by
[Pattern.app](../../hosts/tracker/README.md#workshop-attachment). Select a
field, use the arrows to move and Tab to cycle fields. Enter pitches from Z,
Return for note off or Delete to clear. Instrument, volume and argument use
two hexadecimal digits. Click a selected cell to advance its value.

The [composition index](../../shared/composition/document.odin) keeps one
editable XM. Shared patterns use five bytes per cell so edits leave offsets
stable. Repeated orders reference the same physical pattern. Samples, unknown
effect bytes and untouched instrument data stay in the document. Sample and
envelope editing are outside this grid. The editor sends the score to the sequencer. The sequencer and voice bank
process all channels in one batch. Each instrument provides a mapping to
its sampler. Pulling that mapping silences the slot on every channel.

The compact XM grid follows the wall's audio processor. The footer shows the
module title and live order and row in hexadecimal. Select a cell to hold the
grid for editing, then choose **Follow** to return to playback. The expanded
grid starts in edit mode. Pattern.app shares the score and edits with the
room. An attached editor observes the room performance without running a local player.

Follow **T01** from the voice bank through Channel 1 to the mixer. Break
the cable before the strip and insert a delay there to hear only the
processed track. Each channel has its own level, mute and scope. The
sampler's stereo output taps that instrument across all channels. Connect
it to a scope to inspect a slot. Sending it to speakers in parallel with
the mixer doubles that signal. A compiled bank with bus effects keeps
its processed master on **Samples**.

[Compile an XRNS](../../shared/song/README.md#compile-a-tracker-song) to
`.fsng` for playback. A bank dropped on the wall is read-only.
The converter reads embedded FLAC and PCM or float WAV samples in XRNS.
Consult its warnings for approximated effects and skipped features.

## Scope

This is an editable subset for one chip of each family in the first subsong. The Odin reader accepts INFO/PATR and INFO or INF2 with PATN, notes, note-off, instrument and volume columns, and normal INS2 volume sequences at one step per tick. Use a constant row speed and integer tick rate. There is a 16 MiB file expansion limit and a chip arrangement is limited to 65,535 bytes. Effects, legacy INST instruments and unsupported macro modes are rejected. Chip settings, wave tables, hardware envelopes, tuning, detailed mixer settings and routing from Furnace are not reproduced. The rack uses its own default voices. The [register export](../../tools/song/furnace/README.md) remains useful for reference playback.

For chip scores, a drop replaces the score. After that, the cart publishes only changed bytes in the current checkpoint. The room applies them in order. Edits to different cells survive even when both cells occupy the same eight-byte chunk. The last committed value wins for a byte edited twice. There is no .fur export. The source file stays on your machine. On join, the local sequencer uses the room frame to find the row, held notes, amplitudes and macro positions. It starts new oscillator phases.

## Check the importer

The level probes contain fixed frequencies and changing amplitudes. No external music is needed.

```sh
node tools/song/furnace/levels.mjs target/levels.fur
node tools/song/furnace/levels.mjs target/levels.raw --raw
node tools/song/furnace/fixture.mjs target/legacy.raw
odin run tools/song/furnace/verify -vet -strict-style -out:target/check-levels -- target/levels.raw target/legacy.raw
```

The fixture writer follows the [Furnace file format](https://github.com/tildearrow/furnace/blob/44cae228d125bca29bb57b4ae937e73571dfe0e4/papers/format.md) and [instrument features](https://github.com/tildearrow/furnace/blob/44cae228d125bca29bb57b4ae937e73571dfe0e4/papers/newIns.md). For PATN's channel width it follows [the actual writer](https://github.com/tildearrow/furnace/blob/44cae228d125bca29bb57b4ae937e73571dfe0e4/src/engine/fileOps/fur.cpp#L2842).

## Verify the editor

The diagnostic needs the ordinary desktop web bundle and a generated levels fixture. Run it from the computer directory. Set `COMPUTER_CHROME` if Chrome is installed outside the standard location.

```sh
node tools/verify/rack/pattern.mjs target/desktop/play target/levels.fur
node tools/verify/network/workstation.mjs target/levels/native/player --browser --ensemble target/levels.fur
```

The desktop check covers the three chip views and monitor output. It also
checks that a compiled sample bank stays unchanged. Pass a bank as the
optional third argument to use another sample payload. For XM editing, run
the [mixed Workshop checks](../../hosts/tracker/README.md#collaboration-checks).
See the [score contract](../../spec/pattern.fdoc) for import boundaries.
The [paired comparison](../../tools/song/furnace/verify/compare.mjs) checks
register and stereo blocks against the earlier sequencer. A match covers
the tested module subset. It says nothing about unimplemented effects.
