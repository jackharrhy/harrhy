package xrns

import "core:encoding/base64"
import "core:math"
import "core:strconv"
import "core:strings"
import "../song"

// Presets carry opaque plugin state. Read only the first 512 decoded bytes,
// never load the plugin or interpret embedded code.
@(private)
parameters :: proc(d: Node, marker: string, out: []f32) -> int {
	prefix: [684]byte
	size := 0
	for ch in text(d,"ParameterChunk") {
		if ch <= ' ' { continue }
		if ch > 127 { return 0 }
		prefix[size] = byte(ch)
		size += 1
		if size == len(prefix) { break }
	}
	if size == 0 { return 0 }
	decoded,err := base64.decode(string(prefix[:size]))
	if err != nil { return 0 }
	data := string(decoded[:min(512,len(decoded))])
	i := strings.index(data,marker)
	if i < 0 { return 0 }
	count := 0
	for line in strings.split_lines(data[i+len(marker):]) {
		s := strings.trim_space(line)
		if s == "" { continue }
		x,ok := strconv.parse_f32(s)
		if !ok || math.is_nan(x) || math.is_inf(x) { break }
		out[count] = x
		count += 1
		if count == len(out) { break }
	}
	return count
}

@(private)
plugin :: proc(d: Node, bpm: f32) -> (song.Preset, bool) {
	name := text(d,"PluginShortDisplayName")
	if name == "" { name = text(d,"PluginIdentifier") }
	switch {
	case strings.contains(name,"Wow"),strings.contains(name,"Flutter"):
		return {song.DRY,.Wow,{68,200,520,30,song.unorm(0.8),0}},true
	case strings.contains(name,"CRMBL"):
		p: [12]f32
		n := parameters(d,"Program 1",p[:])
		beat := 60/max(bpm,40)
		delay,feedback,mix := beat*0.75,f32(0.42),f32(0.38)
		if n >= 2 && p[1] >= 1 {
			delay = clamp(beat*(p[1]*0.25),0.08,0.62)
		} else if n >= 1 && p[0] > 0.05 {
			delay = clamp(p[0],0.08,0.62)
		}
		if n >= 7 { feedback = clamp(p[6],0,1) }
		if n >= 12 { mix = clamp(p[11],0,1) }
		return {song.DRY,.Crumble,{song.ms(delay),song.unorm(feedback),song.unorm(mix),song.unorm(0.68),0,0}},true
	case strings.contains(name,"Pisstortion"):
		p: [8]f32
		n := parameters(d,"Default",p[:])
		// Sinefold approximates the drive and harmonic controls. The source has no wet knob.
		drive := n >= 2 ? p[1] : 0.24
		grit := n >= 4 ? p[3] : 0.22
		return {song.DRY,.Sinefold,{song.unorm(drive),song.unorm(grit),65535,0,0,0}},true
	}
	return {},false
}

@(private)
level :: proc(d: Node, name: string, default_value: f32) -> u16 {
	return song.unorm(knob(d,name,default_value))
}

@(private)
allocate_lane :: proc(rack: ^Rack) -> song.Bus {
	if rack.lanes == 254 {
		rack.err = "FBS1 has exhausted its one-byte lane addresses"
		return song.DRY
	}
	rack.lanes += 1
	return song.Bus(rack.lanes)
}

@(private)
Rack :: struct {
	presets: [dynamic]song.Preset,
	lanes: u8,
	err: string,
}

// One strip per referenced chain, in XML order. The physical board has
// a separate state for every entry, including repeated effects.
@(private)
devices :: proc(chain: Node, bpm: f32, rack: ^Rack) -> song.Bus {
	ops: [dynamic]song.Preset
	list := first(chain,"Devices")
	if list.ends == nil { return song.DRY }
	for i := list.i+1; i < list.ends[list.i]; i = list.ends[i] {
		d := Node{list.elements,list.ends,i}
		if knob(d,"IsActive",1) <= 0.5 { continue }
		switch d.elements[i].ident {
		case "AudioPluginDevice":
			if op,ok := plugin(d,bpm); ok { append(&ops,op) }
		case "Distortion2Device":
			kind := u16(clamp(knob(d,"Type",0),0,65535))
			append(&ops,song.Preset{song.DRY,.Distortion,{
				kind,level(d,"Drive",0.5),level(d,"Tone",0.5),level(d,"WetOut",1),level(d,"DryOut",0),0,
			}})
		case "Lofi2Device":
			bits := u16(math.round(clamp(knob(d,"Bits",8),1,16)*100))
			append(&ops,song.Preset{song.DRY,.Lofi,{
				bits,level(d,"Rate",0.7),level(d,"WetOut",1),level(d,"DryOut",0),0,0,
			}})
		case "DigitalFilterDevice":
			model := text(d,"Model")
			cheby := strings.contains(model,"8n") || strings.contains(model,"Chebyshev")
			append(&ops,song.Preset{song.DRY,.Filter,{level(d,"Cutoff",0.8),level(d,"Q",0.1),u16(cheby),0,0,0}})
		}
	}
	if len(ops) == 0 { return song.DRY }
	lane := allocate_lane(rack)
	for &op in ops {
		op.bus = lane
		append(&rack.presets,op)
	}
	return lane
}

@(private)
duration :: proc(n: Node, name: string, fallback: f32) -> u16 {
	x := clamp(knob(n,name,fallback),0,1)
	return x <= 0.0005 ? 0 : song.ms(x*x*x*22+x*0.24)
}

@(private)
modulations :: proc(set: Node, ins: ^song.Instrument) {
	for d in nodes(set,"SampleFaderModulationDevice") {
		if knob(d,"IsActive",0) <= 0.5 { continue }
		points := [3]u16{level(d,"From",1),level(d,"To",0),duration(d,"Duration",0.25)}
		switch text(d,"Target") {
		case "Volume": ins.mod += {.Volume}; ins.volume = points
		case "Pitch": ins.mod += {.Pitch}; ins.pitch = points
		}
	}
	for d in nodes(set,"SampleAhdsrModulationDevice") {
		if knob(d,"IsActive",0) <= 0.5 || text(d,"Target") != "Volume" { continue }
		ins.mod += {.AHDSR}
		ins.ahdsr = {duration(d,"Attack",0),duration(d,"Hold",0),duration(d,"Decay",0.3),
		             level(d,"Sustain",0),max(20,duration(d,"Release",0.2))}
	}
	// Reuse the existing point table. Bit 7 selects note-stepped panning
    // instead of XM volume points, and start stores the signed stride.
    for d in nodes(set,"SampleStepperModulationDevice") {
        if knob(d,"IsActive",0)<=0.5 || text(d,"Target")!="Panning" || text(d,"Operator")!="+" { continue }
        table := first(d,"Nodes")
        points := nodes(table,"Point")
        step := num(d,"StepAmount",1)
        if len(points)==0 || len(points)>255 || len(points)!=num(table,"Length",0) || step < -128 || step>127 || text(table,"PlayMode")!="Points" { continue }
        curve:=make([][2]u16,len(points))
        valid:=true
        for p,i in points {
            fields:=strings.split(body(p),",",context.temp_allocator)
            if len(fields)<2 || integer(fields[0],-1)!=i { valid=false; break }
            value,ok:=strconv.parse_f32(fields[1])
            if !ok || !(value>=0 && value<=1) { valid=false; break }
            curve[i]={u16(i),song.unorm(value)}
        }
        if !valid { delete(curve); continue }
        ins.envelope=curve
        ins.start=u8(i8(step))
        ins.modes|=128
        break
    }
    index := 0
    for d in nodes(set,"SampleLfoModulationDevice") {
		if knob(d,"IsActive",0) <= 0.5 { continue }
		if text(d,"Target") == "Panning" {
			k := 0 if text(d,"Mode") != "Random" else 2
			ins.pan_lfo[k] = u8(level(d,"Frequency",0) >> 8)
			ins.pan_lfo[k+1] = u8(level(d,"Amplitude",0) >> 8)
			continue
		}
		if text(d,"Target") != "Pitch" { continue }
		x := clamp(knob(d,"Frequency",0.2),0,1)
		hz := x <= 0.0005 ? 0 : 0.15+x*x*14
		ins.mod += {index == 0 ? song.Mod.LFO0 : song.Mod.LFO1}
		if text(d,"Mode") == "Random" { ins.modes |= 1<<uint(index) }
		ins.lfo[index] = {u16(math.round(hz*100)),level(d,"Amplitude",0)}
		index += 1
		if index == len(ins.lfo) { break }
	}
}
