// Names belong to a catalog. Numeric keys are local to one pane's layout.
package pins

// The device end is captive. A parked cord stays in the room and can
// be reselected by another visitor, including after a disconnect.
Cord :: struct {
    pin:enum { Capture, Projection, Display },
    socket:int,
    selected:u32,
    held:u32,
}

holding :: proc(cords:[]Cord,user:u32) -> int {
    if user!=0 {for c,i in cords {if c.held==user {return i}}}
    return -1
}

grab :: proc(cords:[]Cord,socket:int,parked:bool,user:u32) -> bool {
    if user==0 || socket<0 || socket>=len(cords) || holding(cords,user)>=0 {return false}
    i:=socket if parked else attached(cords,socket)
    if i<0 || cords[i].held!=0 || (parked && cords[i].socket>=0) {return false}
    for &c in cords {if c.selected==user {c.selected=0}}
    cords[i].socket,cords[i].held,cords[i].selected= -1,user,0
    return true
}

// A missed drop leaves the plug on its hook. A displaced plug goes home too.
release :: proc(cords:[]Cord,user:u32,socket:int) -> bool {
    i:=holding(cords,user)
    if i<0 {return false}
    cords[i].held=0
    if socket<0 || socket>=len(cords) || cords[i].pin!=cords[socket].pin {return false}
    if prior:=attached(cords,socket); prior>=0 {cords[prior].socket= -1}
    cords[i].socket=socket
    return true
}

attached :: proc(cords:[]Cord,socket:int) -> int {
    for c,i in cords { if c.socket==socket {return i} }
    return -1
}

// A socket and its original lead always have the same direction.
patch_cord :: proc(cords:[]Cord, socket:int, user:u32, park, commit:bool) -> cstring {
    if user==0 || socket<0 || socket>=len(cords) || holding(cords,user)>=0 {return nil}
    pin:=cords[socket].pin
    selected:=-1
    for c,i in cords {
        if c.pin==pin && c.socket<0 && c.selected==user {selected=i}
    }
    if park {
        if cords[socket].socket>=0 || cords[socket].held!=0 {return nil}
        if commit {
            if selected>=0 {cords[selected].selected=0}
            cords[socket].selected=user
        }
        return "E   Take loose plug"
    }
    prior:=attached(cords,socket)
    if selected<0 && prior<0 {
        for c,i in cords {if c.pin==pin && c.socket<0 && c.held==0 {selected=i;break}}
    }
    if selected<0 && prior<0 {return nil}
    if commit {
        if prior>=0 {cords[prior].socket,cords[prior].selected= -1,user}
        if selected>=0 {cords[selected].socket,cords[selected].selected=socket,0}
    }
    if selected<0 {return "Drag plug   /   E   Unplug"}
    if prior>=0 {return "E   Swap cables"}
    return "E   Plug in cable"
}

split :: proc(text:string,sep:u8) -> (string,string) {
	for i in 0..<len(text) {
		if text[i]==sep { return text[:i],text[i+1:] }
	}
	return text,""
}

identity :: proc(name:string,seed:u32=2166136261) -> u32 {
    h:=seed
    for b in transmute([]byte)name {h=(h~u32(b))*16777619}
    return h
}

// Scope a leaf by its project instance so repeated groups have independent pins.
node_id :: proc(scope,local:u32) -> u32 {
    if scope==0 {return 0x80000000 | local}
    key:=scope*16777619
    for i in 0..<4 {key=(key~((local>>uint(i*8))&255))*16777619}
    return 0x80000000 | (key&0x3fffffff)
}

terminal_id :: proc(name:string,pin:u32)->u32 {
    return 0xc0000000 | (identity(name,2166136261~pin)&0x3fffffff)
}

TAP :: 1
PROBE :: 2
AUDIO :: 3
SPEAKER :: 4
IMAGE :: 5
BENTO :: 7
CONTROLS :: 1 << 23
BENTO_OUT :: 1 << 22
CLOCK :: 9
EVENTS :: 8
REGISTERS :: 11
NOTES :: 13
MASK :: 10
MATERIAL :: 15

AUDIO_OUT :: 1 << 19
AUDIO_SINK :: 1 << 20
IMAGE_OUT :: 1 << 8
MASK_OUT :: 1 << 9
MATERIAL_OUT :: 1 << 18

Kind :: enum { Invalid, Probe, Audio, Clock, Notes, Image, Bento, Mask, Material, Events, Registers }

// An ordinary local window already owns a rendered surface. Its image can
// feed effects without requiring the application to implement a graph API.
// Respect explicit output types and dedicated hardware probe sockets.
desktop_flags :: proc(flags:u32, inputs:string) -> u32 {
    if flags & (AUDIO_OUT | AUDIO_SINK | BENTO_OUT | MATERIAL_OUT | MASK_OUT | IMAGE_OUT)!=0 {return flags}
    for i in u32(0)..<count(inputs) {
        if kind,_:=port(inputs,i); kind==TAP {return flags}
    }
    return flags | IMAGE_OUT
}

output :: proc(flags: u32) -> u32 {
	if flags&AUDIO_OUT!=0 {return AUDIO}
	switch flags & (IMAGE_OUT | MASK_OUT | MATERIAL_OUT | BENTO_OUT) {
	case BENTO_OUT: return BENTO
	case IMAGE_OUT: return IMAGE
	case MATERIAL_OUT: return MATERIAL
	case MASK_OUT: return MASK
	}
	return 0
}

// The low nibble identifies the kind. The high bits address the socket.
// Invalid and absent declarations grant no access.
key :: proc(source, index: u32) -> u32 {
	if index >= 1<<28 { return 0 }
	switch source {
	case CLOCK, NOTES, EVENTS, REGISTERS, AUDIO, IMAGE, BENTO, MASK, MATERIAL: return index*16+source+1
	}
	return 0
}

// All sample-timed ports travel through the DSP schedule. Kinds remain
// distinct through matching, serialization and graph edits.
signal_output :: proc(pin:u32) -> bool {
    kind := pin%16
    return kind==AUDIO || kind==CLOCK || kind==NOTES || kind==EVENTS || kind==REGISTERS
}
outputs :: proc(layout:string) -> string {
    _,out:=split(layout,';')
    if out=="" {return "audio:out"}
    return out
}
send :: proc(i:u32,source:=u32(AUDIO)) -> u32 {return source+i*16}

sampler :: proc(source, sink: u32) -> (u32, bool) {
	if sink==0 { return 0,false }
	index := (sink-1)/16
	return index, key(source%16 if signal_output(source) else source,index)==sink
}

kind :: proc(source, sink: u32) -> Kind {
	if source==TAP && sink==PROBE { return .Probe }
	
	if _,ok:=sampler(source,sink); ok {
        if signal_output(source) {
            if source%16==CLOCK {return .Clock}
            if source%16==EVENTS {return .Events}
            if source%16==REGISTERS {return .Registers}
            if source%16==NOTES {return .Notes}
            return .Audio
        }
		switch source {
		case IMAGE: return .Image
		case BENTO: return .Bento
		case MASK: return .Mask
		case MATERIAL: return .Material
		}
	}
	return .Invalid
}

count :: proc(layout: string) -> u32 {
	inputs,_:=split(layout,';')
	if inputs=="" { return 0 }
	n:=u32(1)
	for i in 0..<len(inputs) { if inputs[i]==',' { n+=1 } }
	return n
}

port :: proc(layout: string, index: u32) -> (source:u32, name:string) {
	rest,_:=split(layout,';')
	i:=u32(0)
	for rest!="" {
		entry,tail:=split(rest,',')
		rest=tail
		if i==index {
			tag,label:=split(entry,':')
			if label=="" { return }
			switch tag {
			case "audio": return AUDIO,label
			case "clock": return CLOCK,label
			case "events": return EVENTS,label
			case "registers": return REGISTERS,label
			case "notes": return NOTES,label
			case "image": return IMAGE,label
			case "bento": return BENTO,label
			case "mask": return MASK,label
			case "material": return MATERIAL,label
			case "probe": return TAP,label
			}
			return
		}
		i+=1
	}
	return
}

lookup :: proc(layout,name:string) -> (index:u32,ok:bool) {
	rest,_:=split(layout,';')
	for rest!="" {
		entry,tail:=split(rest,',')
		rest=tail
		_,label:=split(entry,':')
		if label==name && name!="" { return index,true }
		index+=1
	}
	return index,false
}

input :: proc(layout: string, index: u32) -> u32 {
	source,_:=port(layout,index)
	return key(source,index)
}

provides :: proc(flags,src:u32)->bool {
    if signal_output(src) {return flags&AUDIO_OUT!=0}
    return src!=0 && src==output(flags &~ AUDIO_OUT)
}

matches :: proc(flags: u32, layout:string, src,dst: u32, src_layout:string="") -> bool {
	index,valid := sampler(src,dst)
	if signal_output(src) {
        declared,_:=port(outputs(src_layout),src/16)
        if declared!=src%16 {return false}
    }
	return valid && provides(flags,src) && input(layout,index)==dst
}

accepts_probe :: proc(layout:string) -> bool {
    for i in u32(0)..<count(layout) {
        if kind,_:=port(layout,i);kind==TAP {return true}
    }
    return false
}

// The editable shader binding follows one target. Its rendered image can fan out.
exclusive :: proc(output_pin:u32)->bool {return output_pin==BENTO}
