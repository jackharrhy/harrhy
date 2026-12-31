package xrns

import "core:fmt"
import "core:strings"
import "../song"
import "../zip"

@(private)
report :: proc(doc: Node, s: ^song.Song, entries: []zip.Entry) {
	for e in entries {
		if strings.has_prefix(e.name,"SampleData/") && !strings.has_suffix(e.name,"/") &&
		   !strings.has_suffix(strings.to_lower(e.name),".flac") &&
		   !strings.has_suffix(strings.to_lower(e.name),".wav") { song.warn(s,"XRNS unsupported sample format skipped") }
	}
	if len(nodes(first(doc,"Instruments"),"Instrument")) > 64 { song.warn(s,"XRNS only the first 64 instruments are imported") }
	if text(first(doc,"GlobalSongData"),"ShuffleIsActive") == "true" { song.warn(s,"XRNS shuffle skipped") }
	for item in nodes(doc,"Sample") {
		if text(item,"InterpolationMode") == "Cubic" { song.warn(s,"XRNS cubic sample interpolation approximated with linear interpolation") }
		if text(item,"LoopMode") == "Reverse" { song.warn(s,"XRNS reverse loop skipped") }
		if num(item,"ModulationSetIndex",0) > 0 { song.warn(s,"XRNS multiple modulation sets combined into one instrument") }
	}
	for n in nodes(doc,"Line") {
		notes := nodes(first(n,"NoteColumns"),"NoteColumn")
		if len(notes) > 12 { song.warn(s,"XRNS note columns beyond 12 skipped") }
		for d in notes {
			if text(d,"Panning") != "" { song.warn(s,"XRNS note-column panning skipped") }
			if text(d,"Delay") != "" { song.warn(s,"XRNS note-column delay skipped") }
			if text(d,"EffectNumber") != "" { song.warn(s,"XRNS note-column sample effect skipped") }
			if v := text(d,"Volume"); v != "" {
				if cmd,_ := volume(v); cmd == .None { song.warn(s,"XRNS unknown volume command skipped") }
			}
		}
		count := 0
		for d in nodes(first(n,"EffectColumns"),"EffectColumn") {
			switch code := text(d,"Number"); code {
			case "":
			case "0D","0G","0O","0I","0L": count += 1
			case: song.warn(s,fmt.aprintf("XRNS effect %.2s skipped",code))
			}
		}
		if count > 1 { song.warn(s,"XRNS only the first supported effect per line retained") }
	}
	for list in nodes(doc,"Devices") {
		for i := list.i+1; i < list.ends[list.i]; i = list.ends[i] {
			d := Node{list.elements,list.ends,i}
			if knob(d,"IsActive",1) <= 0.5 { continue }
			switch name := d.elements[i].ident; name {
			case "AudioPluginDevice":
				if _,ok := plugin(d,f32(s.bpm)/100); ok { song.warn(s,"XRNS third-party effects approximated by built-in presets") }
				else { song.warn(s,"XRNS unsupported plugin skipped") }
			case "SampleMixerModulationDevice","SampleMixerDevice","TrackMixerDevice","MasterTrackMixerDevice","SendTrackMixerDevice":
				if knob(d,"Panning",0.5) != 0.5 && name != "SampleMixerModulationDevice" { song.warn(s,"XRNS mixer panning skipped") }
			case "Distortion2Device","Lofi2Device","DigitalFilterDevice","MaximizerDevice":
				song.warn(s,"XRNS native effects approximated by built-in stereo processors")
			case "SampleFaderModulationDevice","SampleAhdsrModulationDevice","SampleLfoModulationDevice","SampleStepperModulationDevice":
				song.warn(s,"XRNS modulation timing and curves approximated")
			case: song.warn(s,fmt.aprintf("XRNS device %.64s skipped",name))
			}
		}
	}
}
