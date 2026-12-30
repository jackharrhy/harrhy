// Names belong to a catalog. Numeric keys are local to one pane's layout.
package pins

split :: proc(text:string,sep:u8) -> (string,string) {
	for i in 0..<len(text) {
		if text[i]==sep { return text[:i],text[i+1:] }
	}
	return text,""
}

TAP :: 1
PROBE :: 2
AUDIO :: 3
SPEAKER :: 4
IMAGE :: 5
MASK :: 10
MATERIAL :: 15

IMAGE_OUT :: 1 << 8
MASK_OUT :: 1 << 9
MATERIAL_OUT :: 1 << 18

Kind :: enum { Invalid, Probe, Audio, Image, Mask, Material }

output :: proc(flags: u32) -> u32 {
	switch flags & (IMAGE_OUT | MASK_OUT | MATERIAL_OUT) {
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
	case AUDIO, IMAGE, MASK, MATERIAL: return index*16+source+1
	}
	return 0
}

sampler :: proc(source, sink: u32) -> (u32, bool) {
	if sink==0 { return 0,false }
	index := (sink-1)/16
	return index, key(source,index)==sink
}

kind :: proc(source, sink: u32) -> Kind {
	if source==TAP && sink==PROBE { return .Probe }
	
	if _,ok:=sampler(source,sink); ok {
		switch source {
		case AUDIO: return .Audio
		case IMAGE: return .Image
		case MASK: return .Mask
		case MATERIAL: return .Material
		}
	}
	return .Invalid
}

count :: proc(layout: string) -> u32 {
	if layout=="" { return 0 }
	n:=u32(1)
	for i in 0..<len(layout) { if layout[i]==',' { n+=1 } }
	return n
}

port :: proc(layout: string, index: u32) -> (source:u32, name:string) {
	rest:=layout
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
	rest:=layout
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

matches :: proc(flags: u32, layout:string, src,dst: u32) -> bool {
	index,valid := sampler(src,dst)
	return valid && output(flags)==src && input(layout,index)==dst
}
