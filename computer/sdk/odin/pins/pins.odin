// Names belong to a catalog. Numeric keys are local to one pane's layout.
package pins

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

// Top-level template IDs preserve the original ordinal keys. Fold each
// level separately so swapping a parent ID with a child is not symmetric.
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
MASK :: 10
MATERIAL :: 15

AUDIO_OUT :: 1 << 19
AUDIO_SINK :: 1 << 20
IMAGE_OUT :: 1 << 8
MASK_OUT :: 1 << 9
MATERIAL_OUT :: 1 << 18

Kind :: enum { Invalid, Probe, Audio, Image, Bento, Mask, Material }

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
	case AUDIO, IMAGE, BENTO, MASK, MATERIAL: return index*16+source+1
	}
	return 0
}

audio_output :: proc(pin:u32) -> bool {return pin%16==AUDIO}
outputs :: proc(layout:string) -> string {
    _,out:=split(layout,';')
    if out=="" {return "audio:out"}
    return out
}
send :: proc(i:u32) -> u32 {return AUDIO+i*16}

sampler :: proc(source, sink: u32) -> (u32, bool) {
	if sink==0 { return 0,false }
	index := (sink-1)/16
	return index, key(AUDIO if audio_output(source) else source,index)==sink
}

kind :: proc(source, sink: u32) -> Kind {
	if source==TAP && sink==PROBE { return .Probe }
	
	if _,ok:=sampler(source,sink); ok {
        if audio_output(source) {return .Audio}
		switch source {
		case AUDIO: return .Audio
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
    if audio_output(src) {return flags&AUDIO_OUT!=0}
    return src!=0 && src==output(flags &~ AUDIO_OUT)
}

matches :: proc(flags: u32, layout:string, src,dst: u32, src_layout:string="") -> bool {
	index,valid := sampler(src,dst)
	if audio_output(src) && src/16>=count(outputs(src_layout)) {return false}
	return valid && provides(flags,src) && input(layout,index)==dst
}
