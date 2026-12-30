package media

import "core:archive/zip"
import "core:bytes"
import le "core:encoding/endian"
import "core:testing"
import "song"

@(test)
xm_disjoint_sample_zones :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	// One empty pattern, two tiny delta-coded samples. The keyboard switches
	// to sample 1 for a single octave, then returns to sample 0.
	xm: [336+9+263+80+4]byte
	copy(xm[:], "Extended Module: ")
	xm[37], xm[58], xm[59] = 0x1a, 4, 1
	le.put_u32(xm[60:], .Little, 276)
	xm[64], xm[68], xm[70], xm[72], xm[76], xm[78] = 1, 2, 1, 1, 6, 125
	xm[336], xm[341] = 9, 64
	ins := xm[345:]
	le.put_u32(ins, .Little, 263)
	ins[27], ins[29] = 2, 40
	for &key in ins[33+48:33+60] { key = 1 }
	ins[263], ins[303] = 2, 2
	ins[343], ins[345] = 1, 2

	p := pack(xm[:], "xm", "fixture", .Pcm16)
	testing.expect(t, p.err == "", p.err)
	if p.err != "" { return }
	h, err := song.inspect(p.data)
	testing.expect(t, err == "" && h.counts[.Samples] == 3)
	testing.expect(t, p.stats.unique == 2 && h.decoded == 4)
	start := int(song.u32_at(p.data, 36+8*int(song.Section.Samples)))
	for key in 0..<96 {
		matches := 0
		for i in 0..<int(h.counts[.Samples]) {
			d := p.data[start+i*song.STRIDES[.Samples]:]
			if key < int(d[26]) || key > int(d[27]) { continue }
			matches += 1
			expected := u16(ins[33+key]+1)<<8
			testing.expect(t, song.u16_at(p.data, int(song.u32_at(d, 0))) == expected)
		}
		testing.expect(t, matches == 1)
	}
}

@(test)
xrns_instrument_only_and_trailing_track :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	xml :: `<RenoiseSong>
		<Tracks><SequencerTrack/><SequencerTrack/></Tracks>
		<Instruments><Instrument/></Instruments>
		<PatternPool><Patterns><Pattern><Tracks>
			<PatternTrack><Lines><Line index="12"><NoteColumns>
				<NoteColumn/><NoteColumn><Instrument>00</Instrument></NoteColumn>
			</NoteColumns></Line></Lines></PatternTrack><PatternTrack/>
		</Tracks></Pattern></Patterns></PatternPool>
	</RenoiseSong>`
	buf: bytes.Buffer
	w: zip.Writer
	testing.expect(t, zip.create_from_stream(&w, bytes.buffer_to_stream(&buf)) == nil)
	defer zip.close(&w)
	testing.expect(t, zip.write_entry(&w, "Song.xml", transmute([]u8)string(xml)) == nil)
	testing.expect(t, zip.commit(&w) == nil)
	p := pack(bytes.buffer_to_bytes(&buf), "xrns", "fixture", .Pcm16)
	testing.expect(t, p.err == "", p.err)
	if p.err != "" { return }
	h, err := song.inspect(p.data)
	testing.expect(t, err == "" && h.tracks == 2 && h.counts[.Cells] == 1)
	if h.counts[.Cells] != 1 { return }
	cell := p.data[song.u32_at(p.data, 36+8*int(song.Section.Cells)):]
	testing.expect(t, song.u16_at(cell, 0) == 12 && cell[3] == 1 && cell[4] == 0 && cell[5] == 1)
}
