# Pattern in Stitch

Run `node build.ts native target/levels ../games/world` from the computer directory. The Workshop uses the [Ensemble preset](../stitch/ensemble.kv3). Focus the wall with **E** and click **Pattern** in the top bar. Choose **New Pattern** for an empty four-order document with four editable 16-step instrument envelopes, or drop a local `.fur` onto Stitch. Click **Pattern** again to see the patch. On the standalone browser desktop you can also open `/#canvas=ensemble`. Only drop a score you intend to share with everyone in the room.

The wall prewires one nested Ensemble with Pattern, three voice drivers, an SN76489, an AY and a Game Boy APU. It feeds the room monitor through the oscilloscope. Dropping a file loads that project in place. It replaces the previous score and preserves your cables, level and pan settings. The chevron on Ensemble folds the chip rack. Each green register cable can be unplugged and driven from another source. Unused chips are silent.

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

Drop a FastTracker II XM 1.04 file directly on Ensemble. Choose **Pattern** to
expand the same [tracker grid](../../sdk/odin/pattern/surface.odin) used by
[Pattern.app](../../hosts/tracker/README.md#workshop-attachment). Select a
field, use the arrows to move and Tab to cycle fields. Enter pitches from Z,
Return for note off or Delete to clear. Instrument, volume and argument use
two hexadecimal digits. Click a selected cell to advance its value.

The [composition index](../../shared/composition/document.odin) keeps one
editable XM. Shared patterns use five bytes per cell so edits leave offsets
stable. Repeated orders reference the same physical pattern. Samples, unknown
effect bytes and untouched instrument data stay in the document. Sample and
envelope editing are outside this grid. The **Samples** pin plays a derived
bank. The three chip event outputs stay idle during sample playback.

The compact XM grid follows the wall's audio processor. The footer shows the
module title and live order and row in hexadecimal. Select a cell to hold the
grid for editing, then choose **Follow** to return to playback. The expanded
grid starts in edit mode. Pattern.app shares the score and edits with the
room. Its transport and audio output run locally.

In Workshop, trace **Samples** to the mixer and monitor. Dim cables and
**OFF PATH** identify chip branches outside that route. They remain wired for
chip scores. The highlight shows connectivity, so it stays on through rests.
Disconnecting the Samples cable silences the wall's XM output even while a
separate Pattern.app window can still play its own monitor.

[Compile an XRNS](../../shared/song/README.md#compile-a-tracker-song) to
`.fsng` for playback. A bank dropped directly into Ensemble is read-only.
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
See the [design and timing notes](DESIGN.md) for the import boundaries.
