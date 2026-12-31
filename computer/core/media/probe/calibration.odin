package main

import "core:archive/zip"
import "core:bytes"
import le "core:encoding/endian"
import "core:math"

// Two empty channels except for one test tone. Isolate tick memory,
// vibrato, tempo, loop and retrigger without any external module files.
xm_probe :: proc() -> []byte {
	x := make([]byte,336+9+160+263+40+128)
	copy(x,"Extended Module: ")
	copy(x[17:],"Clock probe")
	x[37] = 26
	copy(x[38:],"FastTracker v2.00   ")
	le.put_u16(x[58:],.Little,260)
	le.put_u32(x[60:],.Little,276)
	x[64],x[68],x[70],x[72],x[74],x[76],x[78] = 1,2,1,1,1,6,125
	x[336],x[341],x[343] = 9,16,160
	cells := x[345:505]
	cells[0],cells[1],cells[2] = 49,1,0x40
	commands := [7][3]byte{
		{2,10,2},{3,10,0},{4,4,0x32},{6,15,135},
		{8,14,0x60},{9,14,0x91},{10,14,0x61},
	}
	for &c in commands { copy(cells[int(c[0])*10+3:],c[1:]) }
	cells[120] = 97
	ins := x[505:]
	le.put_u32(ins,.Little,263)
	ins[27],ins[29] = 1,40
	w := ins[263:]
	w[0],w[8],w[12],w[14],w[15] = 128,128,64,1,128
	prev: i8
	for &delta,i in w[40:] {
		value := i8(math.round(80*math.sin(f64(i)*2*math.PI/16)))
		delta,prev = u8(value-prev),value
	}
	return x
}

// One second of mono PCM crosses the 16-bit field boundary. Exercise
// sample retention through the Renoise archive and a shared edit.
xrns_probe :: proc() -> []byte {
	xml :: `<RenoiseSong>
		<GlobalSongData><BeatsPerMin>120</BeatsPerMin><LinesPerBeat>4</LinesPerBeat><TicksPerLine>12</TicksPerLine></GlobalSongData>
		<Tracks><SequencerTrack/></Tracks>
		<Instruments><Instrument><Name>Signal</Name><SampleGenerator><Samples><Sample><Name>Signal</Name></Sample></Samples></SampleGenerator></Instrument></Instruments>
		<PatternPool><Patterns><Pattern><NumberOfLines>16</NumberOfLines><Tracks><PatternTrack><Lines>
			<Line index="0"><NoteColumns><NoteColumn><Note>C-4</Note><Instrument>00</Instrument><Volume>40</Volume></NoteColumn></NoteColumns></Line>
		</Lines></PatternTrack></Tracks></Pattern></Patterns></PatternPool>
		<PatternSequence><SequenceEntries><SequenceEntry><Pattern>0</Pattern></SequenceEntry></SequenceEntries></PatternSequence>
	</RenoiseSong>`
	wav := make([]byte,44+96000)
	copy(wav,"RIFF")
	copy(wav[8:],"WAVEfmt ")
	copy(wav[36:],"data")
	wav[16],wav[20],wav[22],wav[32],wav[34] = 16,1,1,2,16
	le.put_u32(wav[4:],.Little,96036)
	le.put_u32(wav[24:],.Little,48000)
	le.put_u32(wav[28:],.Little,96000)
	le.put_u32(wav[40:],.Little,96000)
	for i in 0..<48000 {
		value := i16(math.round(8192*math.sin(math.PI*f64(i)/48)))
		le.put_u16(wav[44+i*2:],.Little,u16(value))
	}
	buf: bytes.Buffer
	w: zip.Writer
	if zip.create_from_stream(&w,bytes.buffer_to_stream(&buf)) != nil { return nil }
	defer zip.close(&w)
	if zip.write_entry(&w,"Song.xml",transmute([]u8)string(xml)) != nil ||
	   zip.write_entry(&w,"SampleData/Instrument00 (Signal)/Sample00 (Signal).wav",wav) != nil ||
	   zip.commit(&w) != nil { return nil }
	return bytes.buffer_to_bytes(&buf)
}
