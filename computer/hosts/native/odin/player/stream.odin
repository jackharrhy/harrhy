// Shared handoff from validated FE transactions to the native devices.
// Each stream owns its last display list. Retries and exposes reuse the list
// without issuing a second guest tick or playing its audio twice.
package player

import "core:slice"
import "core:strings"
import "core:fmt"
import kv "../../../../core/kv3"
import w "../../../../core/wasm"

import audio "../audio"
import d "../device"
import g "../graphics"
import p "../presenter"

Stream :: struct {
	recording: g.Recording,
	submission: g.Submission,
	programs: []d.Source_Code,
	ready, dirty, installed, explicit: bool,
}

// The archive's ordered name table resolves optional hints after admission.
// Hints cannot introduce programs or grant capabilities.
@(private)
sources :: proc(s:^w.Session) -> []d.Source_Code {
    result:=make([]d.Source_Code,len(s.programs))
    if len(result)==0 { return result }
    names:=string(s.files["info/gpu.names"])
    by_name:map[string]int
    defer delete(by_name)
    for code,i in s.programs {
        label,_,rest:=strings.partition(names,"\n")
        names=rest
        _,_,path:=strings.partition(label,"/")
        if path!="" { by_name[path]=i }
        result[i]={text=code.source,label=label,inputs=code.inputs}
    }
    doc,err:=kv.parse(string(s.files["src/cart.kv3"]))
    if err.line!=0 { return result }
    defer delete(doc)
    a:=kv.get(doc,0,"gpu_warmup")
    if a<0 || doc[a].kind!=.Array { return result }
    for i:=a+1; i<doc[a].next; i=doc[i].next {
        name,ok:=kv.as_string(doc,i)
        if !ok { continue }
        if index,found:=by_name[name]; found {
            result[index].warm=true
        } else if d.trace_boot { fmt.println("gpu_hint unknown",name) }
    }
    return result
}

release :: proc(stream: ^Stream) {
	g.release(&stream.recording)
	delete(stream.programs)
	stream^ = {}
}

@(private)
pcm :: proc(m: ^audio.Mixer, tx: []byte, effect: g.Effect) -> string {
	at, n := int(effect.data.offset), int(effect.data.count)
	channels, frames := effect.size.x, effect.size.y
	if effect.id != audio.RATE || channels < 1 || channels > 2 || n != int(frames)*int(channels)*4 ||
	   at+n > len(tx) || at%4 != 0 { return "invalid PCM span" }
	// The FE stream is little-endian. All current native targets are LE.
	when ODIN_ENDIAN != .Little { #panic("PCM needs conversion on a big-endian host") }
	samples := slice.reinterpret([]f32, tx[at:at+n])
	audio.stage(m, samples, channels, true)
	return ""
}

record :: proc(stream: ^Stream, s: ^w.Session, tx: []byte, mixer: ^audio.Mixer = nil, parent := false) -> string {
	if stream.dirty { return "frame awaiting presentation" }
	if len(tx) == 0 { return "" }
	g.release(&stream.recording)
	out := &stream.submission
	if why := g.committed(&stream.recording, w.arena(s), s.stage, s.directory,
	                     s.authority, u32(len(tx)), s.commands, parent, nil, s.tick-1, out); why != "" {
		return why
	}
	if !stream.ready {
		stream.programs = sources(s)
		stream.explicit = s.coproc & 1024 != 0
	}
	if mixer != nil {
		for effect in out.effects {
			if effect.kind != .Audio { continue }
			if why := pcm(mixer, tx, effect); why != "" { return why }
		}
	}
	stream.ready, stream.dirty = true, true
	return ""
}

bind :: proc(stream: ^Stream, slot: ^p.Input) {
	slot.recording, slot.present, slot.explicit = &stream.submission, stream.ready, stream.explicit
	if !stream.installed { slot.programs = stream.programs }
}

submitted :: proc(stream: ^Stream) {
	if stream.dirty { stream.installed = true }
	stream.dirty = false
}

present :: proc(stream: ^Stream, host: ^p.Host, pixels: [2]u32, dpr: u32, message: []byte, nested: ^p.Frame = nil) -> bool {
	inputs: [1]p.Input
	frame := p.Frame{slots=inputs[:],pixels=pixels, dpr=dpr, game=true}
    inputs[0].nested=nested
	if stream.dirty { frame.dirty = 1 }
	bind(stream, &frame.slots[0])
	if !p.present(host, &frame, message) { return false }
	submitted(stream)
	return true
}
