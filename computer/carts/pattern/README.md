# Pattern in Stitch

Run `node build.ts native target/levels ../games/world` from the computer directory. The Workshop uses the [Ensemble preset](../stitch/ensemble.kv3). Focus the wall with **E** and click **Pattern** in the top bar. Choose **New Pattern** for an empty four-order document with four editable 16-step instrument envelopes, or drop a local `.fur` onto Stitch. Click **Pattern** again to see the patch. On the standalone browser desktop you can also open `/#canvas=ensemble`. Only drop a score you intend to share with everyone in the room.

The wall prewires one nested Ensemble with Pattern, three voice drivers, an SN76489, an AY and a Game Boy APU. It feeds the room monitor through the oscilloscope. Dropping a file loads that project in place. It replaces the previous score and preserves your cables, level and pan settings. The chevron on Ensemble folds the chip rack. Each green register cable can be unplugged and driven from another source. Unused chips are silent.

- **Order**, **Row** and **Bank** select an order, a page of 16 rows and a bank of four channels. All positions are hexadecimal. Selection is local.
- Click a lane label to see its volume column. Click a cell to set a note using **Oct** and **Inst**. Repeated clicks advance through the semitones, OFF and empty. The green bars set row volumes. A pattern shared by several orders changes in all of them.
- Choose **Inst** and **Step** to page through an instrument's volume macro. Click an amber bar to change its level. The green underline marks the imported loop. Changes affect every note using that instrument.

The tabs are local views of the same cells. **Tracker** puts time on the vertical axis. Click individual pitch, instrument and volume columns to change them. **Automation** exposes all four level lanes of this bank. Empty values inherit the last setting. **Grid** shows notes, selected lane levels and the instrument sequence.

The amber A, B and C outputs carry timed pitch and level changes. SN Voice, AY Voice and GB Voice turn these into chip registers on the green cables. Plug any event output into a driver. A driver plays only lanes it has hardware channels for. Connect a running Clock to sync to sixteenth notes, or leave it free to use the module tempo.

Short MIDI clips follow the existing four-lane card convention, quantized to 64 sixteenths with one tempo. The import keeps pitches and treats each occupied step as a gate. For sample modules, use `odin run tools/song -- source.xrns notes.pat1` or supply an XM file, then drop the .pat1. This is an explicit pitched arrangement for the chips. It keeps repeat references, splits note columns into lanes and rounds levels to four bits. Use .fsng for the sample instruments, inserts, envelopes and detailed effects. Keep the source file.

Start a private room from the computer directory after building. The server prints one invitation file for each player. Open the URL in an invitation file with Chrome. To see individual cells up close, use **Pattern** in the Workshop bar or **+** on the pane. Physical card controls remain under **Run → Cards**.

```sh
COMPUTER_PROJECT_DIR="$(cd ../games/world && pwd)" \
COMPUTER_ENGINE_DIR="$PWD/engine" \
COMPUTER_DATA_DIR="$(mktemp -d)" \
target/levels/native/player serve --map workshop --players 3
```

## Edit sampled instruments

[Compile the original XM or XRNS](../../shared/song/README.md#compile-a-tracker-song)
to `.fsng` and drop the bank onto Ensemble. The **Samples** output feeds the
final mixer. The three chip event outputs stay idle. This shares the entire
bank with the room, including its samples.

Choose **ORD** and **PG** to find a recorded event. Click the minus or plus
side of a column to change note, instrument, volume command, level, effect
or argument. The numbers are hexadecimal FBS1 values. The
[effect and volume enums](../../shared/song/format.odin) define their order.
A repeated pattern references the same cells in every order. The editor
changes existing cells only. It does not insert rows, edit waveforms or
export to the source format. Keep the original project.

The converter reads embedded FLAC and PCM or float WAV samples in XRNS.
Consult its warnings for approximated effects and skipped features. The
[renderer notes](../../shared/song/README.md) cover loop and join behaviour.

## Scope

This is an editable subset for one chip of each family in the first subsong. The Odin reader accepts INFO/PATR and INFO or INF2 with PATN, notes, note-off, instrument and volume columns, and normal INS2 volume sequences at one step per tick. Use a constant row speed and integer tick rate. There is a 16 MiB file expansion limit and a chip arrangement is limited to 65,535 bytes. Effects, legacy INST instruments and unsupported macro modes are rejected. Chip settings, wave tables, hardware envelopes, tuning, detailed mixer settings and routing from Furnace are not reproduced. The rack uses its own default voices. The [register export](../../tools/song/furnace/README.md) remains useful for reference playback.

A drop replaces the score. After that, the cart publishes only changed bytes in the current checkpoint. The room applies them in order. Edits to different cells survive even when both cells occupy the same eight-byte chunk. The last committed value wins for a byte edited twice. There is no .fur export. The source file stays on your machine. On join, the local sequencer uses the room frame to find the row, held notes, amplitudes and macro positions. It starts new oscillator phases.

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

Use the [generated XRNS signal](../../shared/song/README.md) to check two
editors changing the pitch and level of the same event after a late join.

```sh
odin run tools/song -- target/signal.xrns target/signal.fsng
node tools/verify/network/workstation.mjs target/levels/native/player --browser --ensemble target/signal.fsng --edit-bank
```

The check creates a pattern and loads the fixture with a browser file drop. It checks that selecting a view leaves the document serial alone, that editing each view advances it and that the monitor receives nonzero samples. It also drops a sampled fixture and verifies that a pitch edit changes exactly one byte. Pass a compiled diagnostic bank as the optional third argument to test a different sample payload. See [the design and timing notes](DESIGN.md) for the import boundaries and interpretation of the benchmarks.
