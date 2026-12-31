package media

import pattern "../../sdk/odin/pattern"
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

@(test)
pattern_projection :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    dst:[pattern.MAX_BYTES]byte
    doc:pattern.Score
    xm:[336+9+5]byte
    copy(xm[:],"Extended Module: ")
    xm[37],xm[58],xm[59]=0x1a,4,1
    le.put_u32(xm[60:],.Little,276)
    xm[64],xm[68],xm[70],xm[74],xm[76],xm[78]=2,1,1,1,6,120
    xm[336],xm[341],xm[343]=9,16,5
    xm[345],xm[347]=49,0x50
    n,why:=extract_pattern(xm[:],"xm","test",dst[:])
    testing.expect(t,why=="" && pattern.decode(&doc,dst[:n]),why)
    if n==0 {return}
    first:=pattern.cell(&doc,0,0,0)
    testing.expect(t,first.note==108 && first.volume==15 && first==pattern.cell(&doc,0,1,0))
    xm[348],xm[349]=0x0f,4
    _,bad:=extract_pattern(xm[:],"xm","test",dst[:])
    testing.expect(t,bad!="")
    xml :: `<RenoiseSong><Tracks><SequencerTrack/></Tracks>
      <PatternPool><Patterns><Pattern><NumberOfLines>16</NumberOfLines><Tracks>
        <PatternTrack><Lines><Line index="3"><NoteColumns>
          <NoteColumn/><NoteColumn><Note>OFF</Note></NoteColumn>
        </NoteColumns></Line></Lines></PatternTrack>
      </Tracks></Pattern></Patterns></PatternPool></RenoiseSong>`
    buf:bytes.Buffer
    w:zip.Writer
    testing.expect(t,zip.create_from_stream(&w,bytes.buffer_to_stream(&buf))==nil)
    defer zip.close(&w)
    testing.expect(t,zip.write_entry(&w,"Song.xml",transmute([]u8)string(xml))==nil)
    testing.expect(t,zip.commit(&w)==nil)
    n,why=extract_pattern(bytes.buffer_to_bytes(&buf),"xrns","test",dst[:])
    testing.expect(t,why=="" && pattern.decode(&doc,dst[:n]),why)
    if n!=0 {testing.expect(t,doc.lanes==2 && pattern.cell(&doc,1,0,3).note==pattern.OFF)}
}

@(test)
xrns_stereo_wav :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	xml :: `<RenoiseSong>
		<Tracks><SequencerTrack/></Tracks>
		<Instruments><Instrument><SampleGenerator><Samples><Sample/></Samples></SampleGenerator></Instrument></Instruments>
		<PatternPool><Patterns><Pattern><NumberOfLines>16</NumberOfLines><Tracks>
			<PatternTrack><Lines><Line index="0"><NoteColumns><NoteColumn>
				<Note>C-4</Note><Instrument>00</Instrument>
			</NoteColumn></NoteColumns></Line></Lines></PatternTrack>
		</Tracks></Pattern></Patterns></PatternPool>
		<PatternSequence><SequenceEntries><SequenceEntry><Pattern>0</Pattern></SequenceEntry></SequenceEntries></PatternSequence>
	</RenoiseSong>`
	wav: [52]u8
	copy(wav[:],"RIFF")
	copy(wav[8:],"WAVEfmt ")
	copy(wav[36:],"data")
	wav[4],wav[16],wav[20],wav[22],wav[32],wav[34],wav[40] = 44,16,1,2,4,16,8
	le.put_u32(wav[24:],.Little,48000)
	le.put_u32(wav[28:],.Little,192000)
	wav[45],wav[47],wav[49],wav[51] = 1,2,3,4
	buf: bytes.Buffer
	w: zip.Writer
	testing.expect(t,zip.create_from_stream(&w,bytes.buffer_to_stream(&buf)) == nil)
	defer zip.close(&w)
	testing.expect(t,zip.write_entry(&w,"Song.xml",transmute([]u8)string(xml)) == nil)
	testing.expect(t,zip.write_entry(&w,"SampleData/Instrument00 (Probe)/Sample00 (Probe).wav",wav[:]) == nil)
	testing.expect(t,zip.commit(&w) == nil)
	p := pack(bytes.buffer_to_bytes(&buf),"xrns","probe",.Pcm16)
	testing.expect(t,p.err == "",p.err)
	if p.err != "" {return}
	header,issue := song.inspect(p.data)
	testing.expect(t,issue == "" && header.counts[.Samples] == 2 && header.decoded == 4)
	if header.counts[.Samples] != 2 {return}
	zones := song.u32_at(p.data,36+8*int(song.Section.Samples))
	for i in 0..<2 {
		offset := int(song.u32_at(p.data,int(zones)+i*song.STRIDES[.Samples]))
		testing.expect(t,song.u16_at(p.data,offset) == u16(i+1)*256)
		testing.expect(t,song.u16_at(p.data,offset+2) == u16(i+3)*256)
	}
}
