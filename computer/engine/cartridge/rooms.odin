package cartridge

import "core:fmt"
import "core:strings"
import le "core:encoding/endian"
import "../lighting"
import "../archive"
import "../material"

@(private)
sky_table :: proc(out: ^Text) {
	strings.write_string(out,"skies := [?]Sky{\n")
	for preset in lighting.PRESETS {
		env,lens := lighting.environment(preset)
		rgba := lighting.sun_color(&env)
		sun,_ := le.get_u32(rgba[:],.Little)
		fmt.sbprintf(out,"    {{%d, {{",sun)
		for v,i in lens[11:] {
			if i > 0 { strings.write_string(out,", ") }
			literal(out,v)
		}
		strings.write_string(out,"}},\n")
	}
	strings.write_string(out,"}\n")
}

room_asset :: proc(room: Room) -> ([]byte,string) {
	packed := make([]byte,len(room.image))
	n,ok := archive.pack(packed,room.image,room.contacts)
	if !ok { return nil,fmt.aprintf("cannot pack room %s",room.id) }
	return packed[:n] if n != 0 else room.image,""
}

// The runtime reuses its working storage between rooms. Derive its
// high-water marks from the actual baked data and editable documents.
rooms :: proc(b: ^Build, p: ^Project) -> ([]byte,string) {
	out := &b.profile
	sky_table(out)
    acoustic_table(out,p.materials)
    strings.write_string(out,"room_echo := [ROOM_COUNT][][7]f32{\n")
    for r in p.rooms {
        strings.write_string(out,"{")
        for surface in r.reflectors {
            strings.write_string(out,"{")
            for x in surface { literal(out,x); strings.write_byte(out,',') }
            strings.write_string(out,"},")
        }
        strings.write_string(out,"},\n")
    }
    strings.write_string(out,"}\n")
	strings.write_string(out,"room_sea := [ROOM_COUNT]f32{")
	for r in p.rooms { literal(out,r.sea); strings.write_byte(out,',') }
	strings.write_string(out,"}\n")
	strings.write_string(out,"room_fog := [ROOM_COUNT][2][4]f32{\n")
	for r in p.rooms {
		strings.write_string(out,"    {{")
		for x in r.fog[0] { literal(out,x); strings.write_byte(out,',') }
		strings.write_string(out,"},{")
		for x in r.fog[1] { literal(out,x); strings.write_byte(out,',') }
		strings.write_string(out,"}},\n")
	}
	strings.write_string(out,"}\n")
	fmt.sbprintf(out,"room_optics := [ROOM_COUNT][%d]f32{{\n",len(lighting.Optics))
	index := make([dynamic]byte,0,len(p.rooms)*32)
	bytes,tree,traces := 0,0,0
	faces := 1
	editable,source,arena := 0,0,0
	seen: map[string]bool
	for &room in p.rooms {
		key := strings.to_lower(room.id)
		if key in seen || !name(&index,room.id) { return nil,fmt.aprintf("invalid or duplicate room %s",room.id) }
		seen[key] = true
		strings.write_string(out,"    {")
		for v in room.optics {
			literal(out,v)
			strings.write_byte(out,',')
		}
		strings.write_string(out,"},\n")
		bytes = max(bytes,len(room.image))
		tree = max(tree,room.tree)
		faces = max(faces,room.faces)
		traces = max(traces,room.traces)
		payload,issue := room_asset(room)
		if issue != "" { return nil,issue }
		asset(b,fmt.aprintf("%s.fbr",room.id),payload)
		if len(room.document.brushes) > 0 {
			editable = max(editable,room.faces)
			arena = max(arena,room.tree)
			// A translated box replaces two vec3 tokens of up to 96 bytes.
			source = max(source,len(room.source)+192*len(room.document.cuts))
			asset(b,fmt.aprintf("%s.fmap",room.id),room.source)
		}
	}
	l := p.limits
	fmt.sbprintf(out,"}}\nTREE_BYTES :: %d\n",max(tree+(1<<20),8<<20))
	fmt.sbprintf(out,"FRAME_INSTANCES :: %d\nCOMMAND_LIMIT :: %d\nPCM_LIMIT :: %d\n",l.instances,l.commands,l.pcm)
	fmt.sbprintf(out,"ROOM_TILES :: %d\nROOM_TRACES :: %d\nROOM_SUNS :: %d\nROOM_LAYERS :: %t\n",len(p.images)+1,traces,len(lighting.PRESETS),p.has_layers)
	fmt.sbprintf(out,"ROOM_FACES :: %d\nCUT_BASE_FACES :: %d\nMATERIAL_COUNT :: %d\n",
	             faces,editable,len(p.picker))
	fmt.sbprintf(out,"ROOM_BYTES :: %d\nRESPONSE_BYTES :: %d\nUPLOAD_BYTES :: %d\n",bytes,l.response,l.upload)
	fmt.sbprintf(out,"CUT_SOURCE_BYTES :: %d\nCUT_TREE_BYTES :: %d\n",source,arena)
	data,err := edits(p.rooms)
	if err != "" { return nil,err }
	write(b,"config/edit_data.odin",transmute([]byte)data)
	return index[:],""
}

acoustic_table :: proc(out:^Text, bindings:[]material.Binding) {
    strings.write_string(out,"stride_response := [?][2]f32{{1,1},")
    for b in bindings {
        strings.write_byte(out,'{')
        literal(out,b.finish.stride[0])
        strings.write_byte(out,',')
        literal(out,b.finish.stride[1])
        strings.write_string(out,"},")
    }
    strings.write_string(out,"}\n")
    strings.write_string(out,"acoustic_palette := [?][7]f32{")
    for i in 0..=len(bindings) {
        row:=material.DEFAULT_RESPONSE
        if i>0 { row=bindings[i-1].acoustic }
        strings.write_byte(out,'{')
        for x in row { literal(out,x); strings.write_byte(out,',') }
        strings.write_string(out,"},")
    }
    strings.write_string(out,"}\nacoustic_keys := [][2]string{")
    for b in bindings { fmt.sbprintf(out,"{{%q,%q},",b.key,b.picker) }
    strings.write_string(out,"}\n")
}
