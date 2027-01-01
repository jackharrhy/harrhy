"""Generate non-musical XM and XRNS stress fixtures from seeded noise."""
import io
import random
import struct
import sys
import wave
import zipfile
from pathlib import Path


def noise(n, seed):
    rng = random.Random(seed)
    return [rng.randrange(-64, 64) for _ in range(n)]


def xm(path, lanes, size, mode, interval, wide=False, silent=False, vibrato=False):
    # One pattern repeated for at least 30 seconds, one channel per lane.
    data = bytearray(336)
    data[:17] = b'Extended Module: '
    data[37] = 26
    data[38:58] = b'FastTracker v2.00   '
    struct.pack_into('<HI8H', data, 58, 260, 276, 5, 0, lanes, 1, 1, 1, 6, 125)
    data += struct.pack('<IBHH', 9, 0, 64, 5 * lanes * 64)
    for row in range(64):
        for lane in range(lanes):
            trigger = row % interval == 0
            volume = 0x10 if silent and lane % 4 else 0x28
            cmd = (4, 0x32) if vibrato else (0, 0)
            data.extend((49 if trigger else 0, int(trigger), volume if trigger else 0, *cmd))
    ins = bytearray(263)
    struct.pack_into('<I', ins, 0, len(ins))
    struct.pack_into('<HI', ins, 27, 1, 40)
    data += ins
    width = 2 if wide else 1
    data += struct.pack('<III BbBBbB22x', size*width, 0, size*width if mode else 0,
                        32, 17, mode | (16 if wide else 0), 128, 0, 0)
    prev = 0
    for value in noise(size, size):
        delta = (value-prev) * (256 if wide else 1)
        data += (delta % (256**width)).to_bytes(width, 'little')
        prev = value
    path.write_bytes(data)


def xrns(path, lanes, columns, size, mode, interval, rate):
    # Deliberately narrow XRNS subset, no plugins or private template.
    pcm = io.BytesIO()
    with wave.open(pcm, 'wb') as sound:
        sound.setparams((1, 2, rate, 0, 'NONE', ''))
        sound.writeframes(b''.join(struct.pack('<h', x*128) for x in noise(size, rate)))
    mixer = ('<GroupNestingLevel>0</GroupNestingLevel><FilterDevices><Devices>'
             '<TrackMixerDevice><Volume><Value>1</Value></Volume><Panning><Value>0.5</Value></Panning>'
             '<PostVolume><Value>1</Value></PostVolume></TrackMixerDevice></Devices></FilterDevices>')
    master = mixer.replace('TrackMixerDevice', 'MasterTrackMixerDevice')
    defs, tracks = [], []
    for lane in range(lanes):
        defs.append(f'<SequencerTrack><Name>Noise {lane}</Name><NumberOfVisibleNoteColumns>{columns}</NumberOfVisibleNoteColumns><NumberOfVisibleEffectColumns>1</NumberOfVisibleEffectColumns>{mixer}</SequencerTrack>')
        cell = '<NoteColumn><Note>C-4</Note><Instrument>00</Instrument><Volume>20</Volume></NoteColumn>'
        lines = ''.join(f'<Line index="{i}"><NoteColumns>{cell*columns}</NoteColumns></Line>' for i in range(0, 64, interval))
        tracks.append(f'<PatternTrack><Lines>{lines}</Lines></PatternTrack>')
    order = '<SequenceEntry><Pattern>0</Pattern></SequenceEntry>'
    xml = f'''<?xml version="1.0" encoding="UTF-8"?>
<RenoiseSong doc_version="54">
<GlobalSongData><BeatsPerMin>120</BeatsPerMin><LinesPerBeat>4</LinesPerBeat><TicksPerLine>12</TicksPerLine><GlobalTrackHeadroom>0.4</GlobalTrackHeadroom></GlobalSongData>
<Tracks>{''.join(defs)}<SequencerMasterTrack><Name>Master</Name>{master}</SequencerMasterTrack></Tracks>
<Instruments><Instrument><Name>Probe</Name><SampleGenerator><Samples><Sample><Name>Noise</Name>
<Volume>1</Volume><Panning>0.5</Panning><LoopMode>{mode}</LoopMode><LoopStart>0</LoopStart><LoopEnd>{size}</LoopEnd>
<Mapping><Layer>Note-On Layer</Layer><MapVelocityToVolume>true</MapVelocityToVolume><BaseNote>48</BaseNote><NoteStart>0</NoteStart><NoteEnd>119</NoteEnd><VelocityStart>0</VelocityStart><VelocityEnd>127</VelocityEnd></Mapping>
</Sample></Samples></SampleGenerator></Instrument></Instruments>
<PatternPool><Patterns><Pattern><NumberOfLines>64</NumberOfLines><Tracks>{''.join(tracks)}<PatternMasterTrack/></Tracks></Pattern></Patterns></PatternPool>
<PatternSequence><SequenceEntries>{order*5}</SequenceEntries></PatternSequence>
</RenoiseSong>'''
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('Song.xml', xml)
        z.writestr('SampleData/Instrument00 (Probe)/Sample00 (Noise).wav', pcm.getvalue())


def generate(out):
    out.mkdir(exist_ok=True, parents=True)
    xm(out/'forward.xm', 4, 1024, 1, 16)
    xm(out/'reverse.xm', 8, 997, 2, 8)
    xm(out/'tiny-loop.xm', 8, 3, 2, 8)
    xm(out/'dense16.xm', 24, 8192, 1, 16, wide=True)
    xm(out/'silent.xm', 16, 2053, 2, 8, silent=True)
    xm(out/'retrigger.xm', 8, 1536, 0, 1)
    xm(out/'sparse.xm', 2, 1700, 0, 8)
    xm(out/'vibrato.xm', 12, 12289, 2, 4, wide=True, vibrato=True)
    xrns(out/'single.xrns', 1, 1, 4096, 'Forward', 8, 44100)
    xrns(out/'bounce.xrns', 4, 1, 559, 'PingPong', 8, 22050)
    xrns(out/'columns.xrns', 2, 4, 4096, 'Forward', 4, 32000)
    xrns(out/'oneshot.xrns', 8, 1, 7153, 'Off', 1, 48000)
    xrns(out/'long.xrns', 4, 1, 99001, 'Forward', 32, 44100)
    xrns(out/'sparse.xrns', 2, 1, 901, 'Off', 4, 32000)


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    generate(folder)
    if '--banks' in sys.argv:
        # Keep the twelve-channel workload. Rotate through 40 independent
        # copies of the same bank, so the waveform stays directly comparable.
        for count, name in [(3, 'trio.xm'), (40, 'banks.xm')]:
            data = bytearray((folder / 'vibrato.xm').read_bytes())
            data[72] = count
            end = 345 + 64 * 12 * 5
            data += data[end:] * (count - 1)
            for i in range(64 * 12):
                if data[346 + i * 5]:
                    data[346 + i * 5] = (i % 12 + i // 12) % count + 1
            (folder / name).write_bytes(data)
    if '--conformance' in sys.argv:
        # The first note repeats on tick 1 of three row periods. The
        # other lane holds a short retriggering sample over the boundary.
        path = folder / 'delay.xm'
        xm(path, 4, 1536, 0, 4)
        module = bytearray(path.read_bytes())
        module[348:350] = bytes([14, 0xd1])
        module[353:355] = bytes([14, 0xe2])
        module[358:360] = bytes([27, 0x82])
        path.write_bytes(module)
