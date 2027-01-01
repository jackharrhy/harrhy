// Offline Renoise import. The returned song borrows strings from the XML
// document. Give the complete import and pack operation a shared arena.
package xrns

import "core:fmt"
import "core:math"
import "core:strings"
import "../flac"
import "../wave"
import "../song"
import "../zip"

@(private)
TRACK_ERROR :: "XRNS exceeds the FBS1 limit of 32 tracks"

@(private)
instrument :: proc(n: Node, bpm: f32, rack: ^Rack) -> song.Instrument {
	ins := song.instrument(text(n,"Name"))
	props := first(n,"GlobalProperties")
	ins.gain = song.gain(clamp(knob(props,"Volume",1),0,4))
	ins.transpose = i8(clamp(num(props,"Transpose",0),-48,48))
	chains := nodes(first(n,"DeviceChains"),"DeviceChain")
	lanes := make([]song.Bus,len(chains))
	modulations(first(n,"ModulationSets"),&ins)

	samples := nodes(first(n,"Samples"),"Sample")
	ins.samples = make([]song.Sample,len(samples))
	for d,i in samples {
		s := &ins.samples[i]
		s.rate,s.high = 44100,119
		switch text(d,"NewNoteAction") {
		case "Cut": s.new_note = .Cut
		case "None", "Continue": s.new_note = .Continue
		}
		s.pan = i16(math.round((clamp(knob(d,"Panning",0.5),0,1)*2-1)*32767))
		s.low = u8(clamp(num(d,"NoteStart",0),0,119))
		s.high = u8(clamp(num(d,"NoteEnd",119),0,119))
		s.base = u8(clamp(num(d,"BaseNote",48),0,119))
		s.start = u32(max(0,num(d,"LoopStart",0)))
		s.end = u32(max(0,num(d,"LoopEnd",0)))
		s.gain = song.gain(knob(d,"Volume",1))
		s.tune = i16(clamp(num(d,"Finetune",0),-128,127))
		s.transpose = i8(clamp(num(d,"Transpose",0),-48,48))
		if idx := num(d,"DeviceChainIndex",-1); idx >= 0 && idx < len(chains) {
			if lanes[idx] == song.DRY { lanes[idx] = devices(chains[idx],bpm,rack) }
			s.bus = lanes[idx]
		}
		if s.bus == song.DRY && ins.bus == song.DRY { ins.bus = allocate_lane(rack) }
		if s.bus == song.DRY { s.bus = ins.bus }
		switch text(d,"LoopMode") {
		case "Forward": s.loop = .Forward
		case "PingPong": s.loop = .Ping_Pong
		}
	}
	return ins
}

@(private)
slot :: proc(name, key: string) -> int {
	start := strings.index(name,key)
	if start < 0 { return -1 }
	s := name[start+len(key):]
	n := 0
	for n < len(s) && s[n] >= '0' && s[n] <= '9' { n += 1 }
	return integer(s[:n],-1)
}

@(private)
load_samples :: proc(entries: []zip.Entry, instruments: []song.Instrument, defs: []Node, rack: ^Rack) -> string {
	rights := make([][][]i16,len(instruments))
	for ins,i in instruments { rights[i] = make([][]i16,len(ins.samples)) }
	for e in entries {
		if !strings.has_prefix(e.name,"SampleData/") { continue }
		name := strings.to_lower(e.name)
		wav := strings.has_suffix(name,".wav")
		if !wav && !strings.has_suffix(name,".flac") { continue }
		i,j := slot(e.name,"Instrument"),slot(e.name,"/Sample")
		if i < 0 { return fmt.aprintf("invalid XRNS instrument in %s",e.name) }
		if j < 0 { return fmt.aprintf("invalid XRNS sample in %s",e.name) }
		if i >= len(instruments) || j >= len(instruments[i].samples) {
			return fmt.aprintf("unknown XRNS sample slot in %s",e.name)
		}
		data,ok := zip.read(e)
		if !ok { return fmt.aprintf("failed to inflate %s",e.name) }
		right: [dynamic]i16
		pcm: wave.PCM
		if wav {
			issue: string
			pcm,issue = wave.wav(data,right=&right)
			if issue != "" { return fmt.aprintf("%s in %s",issue,e.name) }
		} else {
			valid: bool
			pcm,valid = flac.decode(data,&right)
			if !valid { return fmt.aprintf("invalid or unsupported FLAC in %s",e.name) }
		}
		s := &instruments[i].samples[j]
		if len(s.pcm) != 0 { return "duplicate XRNS sample slot" }
		s.rate,s.pcm = pcm.rate,pcm.samples
		rights[i][j] = right[:]
	}
	for &ins,i in instruments {
		samples := nodes(first(defs[i],"Samples"),"Sample")
		if err := resolve_slices(samples,ins.samples,rights[i]); err != "" { return err }
		if err := stereo_layers(&ins,rights[i],rack); err != "" { return err }
	}
	return ""
}

// Renoise stores the audio once. Slice positions are absolute frames in
// the parent, while each alias owns its mapping, gain and local loop.
@(private)
resolve_slices :: proc(defs: []Node, samples: []song.Sample, rights: [][]i16) -> string {
	parent, next := -1,0
	markers: []Node
	for d,i in defs {
		s := &samples[i]
		if text(d,"IsAlias") == "true" {
			if next >= len(markers) || len(s.pcm) != 0 { return "invalid XRNS slice alias" }
			src := samples[parent]
			start := num(markers[next],"SamplePosition",-1)
			next += 1
			stop := len(src.pcm)
			if next < len(markers) { stop = num(markers[next],"SamplePosition",-1) }
			if start < 0 || stop <= start || stop > len(src.pcm) { return "invalid XRNS slice bounds" }
			if text(d,"SingleSliceTriggerEnabled") == "false" { stop = len(src.pcm) }
			s.rate,s.pcm = src.rate,src.pcm[start:stop]
			if len(rights[parent]) > 0 { rights[i] = rights[parent][start:stop] }
		} else {
			parent,next = i,0
			markers = nodes(first(d,"SliceMarkers"),"SliceMarker")
		}
		if s.end == 0 || int(s.end) > len(s.pcm) { s.end = u32(len(s.pcm)) }
		if s.start >= s.end { s.start = 0 }
	}
	return ""
}

@(private)
stereo_layers :: proc(ins: ^song.Instrument, rights: [][]i16, rack: ^Rack) -> string {
	n := len(ins.samples)
	for r in rights { if len(r) > 0 { n += 1 } }
	if n == len(ins.samples) { return "" }
	buf := make([]song.Sample,n)
	j := copy(buf,ins.samples)
	// Keep all slices of the same stereo source on the same pair of buses.
	mates: [256]song.Bus
	for r,i in rights {
		if len(r) == 0 { continue }
		s := &buf[i]
		if mates[s.bus] == song.DRY {
			mates[s.bus] = allocate_lane(rack)
			if rack.err != "" { return rack.err }
			for op in rack.presets[:] {
				if op.bus != s.bus { continue }
				clone := op
				clone.bus = mates[s.bus]
				append(&rack.presets,clone)
			}
		}
		buf[j] = s^
		buf[j].pcm,buf[j].bus = r,mates[s.bus]
		balance := f32(s.pan)/32767
		s.gain = u16(math.round(f32(s.gain)*math.sqrt((1-balance)*0.5)))
		buf[j].gain = u16(math.round(f32(buf[j].gain)*math.sqrt((1+balance)*0.5)))
		s.pan,buf[j].pan = -32767,32767
		j += 1
	}
	ins.samples = buf
	return ""
}

@(private)
decode :: proc(data: []byte, entries: []zip.Entry, fallback: string) -> (song.Song,string) {
	doc,ok := root(data)
	if !ok { return {},"invalid XRNS Song.xml" }
	props := first(doc,"GlobalSongData")
	bpm := clamp(knob(props,"BeatsPerMin",120),32,400)
	s := song.Song{
		title=text(props,"SongName"),bpm=u16(math.round(bpm*100)),
		lpb=u8(clamp(num(props,"LinesPerBeat",4),1,32)),
		tpl=u8(clamp(num(props,"TicksPerLine",12),1,32)),
		tracks=1,buses=1,gain=256,
	}
	report(doc,&s,entries)
	s.gain = song.gain(clamp(knob(props,"GlobalTrackHeadroom",1),0,1))
	if s.title == "" || strings.equal_fold(s.title,"untitled") { s.title = fallback }

	tracks := first(doc,"Tracks")
	gains := nodes(tracks,"SequencerTrack")
	if len(gains) > song.MAX_TRACKS { return {},TRACK_ERROR }
	s.tracks = max(s.tracks, u8(len(gains)))
	s.gains = make([]u16,len(gains))
	for t,i in gains { s.gains[i] = song.gain(knob(first(t,"TrackMixerDevice"),"Volume",1)) }
	rack: Rack
	inst := nodes(first(doc,"Instruments"),"Instrument")
	s.instruments = make([]song.Instrument,min(len(inst),64))
	for &ins,i in s.instruments { ins = instrument(inst[i],bpm,&rack) }
	if rack.err != "" { return {},rack.err }
	if err := load_samples(entries,s.instruments,inst,&rack); err != "" { return {},err }
    presets := rack.presets
	s.buses = rack.lanes + 1
	master := first(first(tracks,"SequencerMasterTrack"),"MaximizerDevice")
	if master.ends != nil && knob(master,"IsActive",1) > 0.5 {
		s.flags = 2
		append(&presets,song.Preset{song.MASTER,.Maximizer,{song.gain(math.pow(f32(10),(knob(master,"InputGain",0)-knob(master,"Threshold",0))/20)),
			song.unorm(math.pow(f32(10),knob(master,"Ceiling",0)/20)),
			u16(clamp(knob(master,"TransientRelease",8),1,65535)),
			u16(clamp(knob(master,"LongTermRelease",85),1,65535)),0,0}})
	}
	if len(presets) > 255 { return {}, "DSPN cannot encode more than 255 processors per packet" }
	s.presets = presets[:]
	
	patterns := nodes(first(doc,"PatternPool"),"Pattern")
	if len(patterns) > 65535 { return {},"too many XRNS patterns" }
	s.patterns = make([]song.Pattern,len(patterns))
	for p,i in patterns {
		pat,err := pattern(p,&s.tracks)
		if err != "" { return {},err }
		s.patterns[i] = pat
	}
	s.orders = sequence(first(doc,"PatternSequence"),len(patterns))
	return s,""
}

read :: proc(data: []byte, fallback: string) -> (song.Song,string) {
	entries,err := zip.directory(data)
	if err != "" { return {},err }
	for e in entries {
		if e.name == "Song.xml" {
			body,ok := zip.read(e)
			if !ok { return {},"failed to inflate Song.xml from XRNS" }
			return decode(body,entries,fallback)
		}
	}
	return {},"XRNS archive missing Song.xml"
}
