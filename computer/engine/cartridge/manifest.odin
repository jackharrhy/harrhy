package cartridge

import "core:fmt"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../project"
import "../fields"

SHADERS :: [?]string{
	"pulse.image.bento",
	"material.mesh.bento",
	"terrain.mesh.bento",
	"sky.mesh.bento",
	"cast.mesh.bento",
	"shadow_cast.mesh.bento",
	"prefilter.image.bento",
	"cloud.image.bento",
	"exchange.storage.bento",
	"receiver.mesh.bento",
	"visibility.storage.bento",
	"spill.storage.bento",
	"probe_bake.storage.bento",
	"stroke.storage.bento",
	"cull.storage.bento",
	"capture.mesh.bento",
	"projector.mesh.bento",
	"finish_cache.image.bento",
	"group_cull.storage.bento",
	"grouped.mesh.bento",
}

@(private)
template :: `// fbag format:cart version:1
{{
 id = "%s" title = "%s" category = "games" order = %d
 room_ids = "%s" primary_game = %d
 flags = "audio,keys,material:wall,material:floor,audio:monitors" default_w = 960 default_h = 600
 profile = "paint" uses = ["kv3","guest.arena",%s"host.files","host.audio","host.mesh.sampler","host.gpu.draw",%s"host.gpu.work","host.gpu.grid","host.gpu.depth","host.gpu.sampled_depth","host.gpu.pass","host.gpu.raster","host.gpu.program","host.gpu.formats","host.gpu.copy","host.gpu.arguments","host.gpu.mesh_target","host.gpu.samplers","host.gpu.view","host.gpu.state","host.gpu.layers","host.gpu.levels","host.gpu.indirect",%s%s"host.surface","host.input","host.display"]
 sources = [%s "config/profile.odin","config/edit_data.odin"]
 summary = "%s on Computer"
`

// Game files live in a disjoint namespace even on case-insensitive hosts.
register_program :: proc(b: ^Build, ids: ^map[string]bool, file: string) -> bool {
    stem,_,_ := strings.partition(file,".")
    name := strings.to_upper(stem)
    if name in ids^ { return false }
    ids^[name] = true
    fmt.sbprintf(&b.profile,"%s_PROGRAM :: %d\n",name,len(ids^))
    return true
}

// Shader IDs are one-based and follow source order.
manifest :: proc(b: ^Build, p: ^Project, game: project.Manifest) -> string {
	extra: Text
	blend,fragment,storage := "","","\"host.gpu.storage\","
	if flag := kv3.get(p.game,0,"blend"); flag >= 0 {
		if p.game[flag].kind != .Bool { return "blend must be boolean" }
		if p.game[flag].value.integer != 0 { blend = "\"host.mesh.blend\"," }
	}
	seen: map[string]bool
	gameplay, has_lua := false, false
	destinations: map[string]bool
	shader_ids: map[string]bool
	shader_paths: map[string]string
	for group in ([2]string{"sources","headers"}) {
		for file in list(p.game,group) {
			stem,_,ext := strings.partition(file,".")
			stage := ext
			switch ext {
			case "mesh.bento","image.bento","storage.bento":
				stage,_,_ = strings.partition(ext,".")
				ext = "bento"
			}
			valid_path := len(stem) > 0
			for part in strings.split(stem,"/",context.temp_allocator) {
				if !valid_name(part) { valid_path = false; break }
			}
			if !valid_path { return fmt.aprintf("invalid game source %s",file) }
			key := strings.to_lower(file)
			if key in seen { return fmt.aprintf("duplicate game source %s",file) }
			seen[key] = true
			prefix := "game_"
			switch ext {
			case "odin": gameplay = true
			case "lua": has_lua=true; prefix=""
			case "bento":
				
				if stage == "storage" { storage = "\"host.gpu.storage\"," }
				if stage == "bento" { fragment = "\"host.gpu.fragment\"," }
			case "c","h": prefix = "game/"
			case: return fmt.aprintf("unsupported game source %s",file)
			}
			flat, _ := strings.replace_all(file,"/","_")
			dest := fmt.aprintf("%s%s",prefix,flat)
			if ext == "odin" { dest = file }
			if ext == "bento" && !register_program(b,&shader_ids,flat) { return fmt.aprintf("duplicate shader %s",file) }
			if ext == "bento" { shader_paths[file] = dest }
            if dest in destinations { return fmt.aprintf("duplicate flattened source %s",dest) }
            destinations[dest] = true
            write(b,dest,load(b,.Game,fmt.aprintf("program/%s",file)).data)
			if b.err != "" { return b.err }
			fmt.sbprintf(&extra," \"%s\"",dest)
		}
	}
	if !gameplay { return "game.kv3 needs an Odin gameplay source" }

	for f in SHADERS {
		if f not_in shader_paths { shader_paths[f] = f }
        if !register_program(b,&shader_ids,f) { return fmt.aprintf("duplicate shader %s",f) }
		fmt.sbprintf(&extra," \"%s\"",f)
		data := load(b,.Shared,f).data
        if f=="grouped.mesh.bento" || f=="shadow_cast.mesh.bento" || f=="capture.mesh.bento" || f=="projector.mesh.bento" {
            group := load(b,.Shared,"group_mesh.bento").data
            data = transmute([]byte)strings.concatenate({string(group),"\n",string(data)})
        }
        normals :: #load("../../core/shaders/normals.bento",string)
        if f == "finish_cache.image.bento" {
            data = transmute([]byte)fields.bake_source(string(data))
        }
        if f == "terrain.mesh.bento" {
            data = transmute([]byte)strings.concatenate({normals,"\n",string(data)})
        }
        if f == "receiver.mesh.bento" || f == "material.mesh.bento" {
            surface :: #load("../../core/shaders/surface.bento",string)
            lighting :: #load("../../core/shaders/lighting.bento",string)
            finish :: #load("../../core/shaders/finish.bento",string)
            coat :: #load("../../core/shaders/coat.bento",string)
            common := load(b,.Shared,"fog.bento").data
            stock := fields.receiver_stock() if f == "receiver.mesh.bento" else strings.concatenate({finish,"\n",coat})
            data = transmute([]byte)strings.concatenate({string(common),"\n",surface,"\n",normals,"\n",lighting,"\n",stock,"\n",string(data)})
        }
        if f == "shadow_cast.mesh.bento" || f == "capture.mesh.bento" {
            common :: #load("../../core/shaders/surface.bento",string)
            data = transmute([]byte)strings.concatenate({common,"\n",string(data)})
        }
        if f == "visibility.storage.bento" || f == "spill.storage.bento" || f == "probe_bake.storage.bento" {
            bvh := load(b,.Shared,"bvh.bento").data
            data = transmute([]byte)strings.concatenate({string(bvh),"\n",string(data)})
        }
        if f == "terrain.mesh.bento" || f == "sky.mesh.bento" {
            common := load(b,.Shared,"atmosphere.bento").data
            data = transmute([]byte)strings.concatenate({string(common),"\n",string(data)})
        }
        if f == "terrain.mesh.bento" || f == "cast.mesh.bento" || f == "shadow_cast.mesh.bento" || f == "capture.mesh.bento" || f == "projector.mesh.bento" {
            foliage := load(b,.Shared,"foliage.bento").data
            data = transmute([]byte)strings.concatenate({string(foliage),"\n",string(data)})
        }
        write(b,f,data)
		if b.err != "" { return b.err }
	}
	fmt.sbprintf(&b.profile,"layer_images := [5]u32{{%d,%d,%d,%d,%d}}\n",p.layers[0],p.layers[1],p.layers[2],p.layers[3],p.layers[4])
	ids := make([]string,len(p.rooms))
	solver,vector := "",""
	if menu := kv3.text(p.game,0,"menu"); menu != "" {
		if !valid_name(menu) { return "invalid menu name" }
		vector = "\"vector\","
	}
	for &r,i in p.rooms {
		ids[i] = r.id
		if r.mills > 0 || kv3.flag(p.game,0,"physics") { solver = "\"guest.box3d\"," }
	}
	fmt.sbprintf(&b.profile,"HAS_PHYSICS :: %t\n",len(solver) > 0)
	fmt.sbprintf(&b.manifest,template,p.id,game.name,u32(game.order),strings.join(ids," "),u8(game.primary),
	             strings.concatenate({solver,vector,"\"guest.lua\"," if has_lua else ""}),blend,fragment,storage,strings.to_string(extra),game.name)
	hints := list(p.game,"gpu_warmup")
	if len(hints)>0 {
		strings.write_string(&b.manifest," gpu_warmup = [")
		for name in hints {
			file,found := shader_paths[name]
			if !found { return fmt.aprintf("unknown gpu_warmup shader %s",name) }
			fmt.sbprintf(&b.manifest," \"%s\"",file)
		}
		strings.write_string(&b.manifest," ]\n")
	}
	strings.write_string(&b.manifest," files = [\n")
	if menu := kv3.text(p.game,0,"menu"); menu != "" {
		layout := load(b,.Game,fmt.aprintf("data/ui/%s.fui",menu)).data
		if b.err != "" { return b.err }
		asset(b,"menu.fui",layout)
		fmt.sbprintf(&b.profile,"MENU_BYTES :: %d\n",len(layout))
	}
	return ""
}

finish :: proc(b: ^Build, p: ^Project) -> string {
	rooms := p.rooms
	controllers: map[string]bool
	for &room in rooms {
		if room.controller == "" { continue }
		names := strings.split(room.controller,",")
		for id in names {
			if len(names) == 1 || id not_in controllers { controllers[id] = room.named }
		}
	}
	// Authorize presets. A room opens only the sockets it actually drives.
	strings.write_string(&b.manifest," ]\n")
	if len(controllers) != 0 {
		presets := make([dynamic]string,0,len(controllers))
		anonymous := 0
		for id,named in controllers {
			if !named { anonymous += 1 }
			if !valid_name(id) { return "invalid board preset" }
			append(&presets,id)
		}
		if anonymous > 1 { return "ambiguous keypad grant" }
		slice.sort(presets[:])
		fmt.sbprintf(&b.manifest," board_socket = \"%s:*\"\n",strings.join(presets[:],","))
	}
	strings.write_string(&b.manifest,"}\n")
	write(b,"main.c",load(b,.Shared,"main.c").data)
	write(b,"cart.kv3",transmute([]byte)strings.to_string(b.manifest))
	return b.err
}

// Source directories have no meaningful order. The start map is slot
// zero and all other slots are stable across file systems.
order_rooms :: proc(input: []Room, first: string) -> []Room {
	rooms := slice.clone(input)
	slice.sort_by(rooms, proc(a,b: Room) -> bool { return a.id < b.id })
	for room,i in rooms {
		if room.id != first { continue }
		for j := i; j > 0; j -= 1 { rooms[j] = rooms[j-1] }
		rooms[0] = room
		break
	}
	return rooms
}

start :: proc(b: ^Build, p: ^Project, count: int) -> string {
	game := project.read(p.game,true)
	p.rooms = order_rooms(p.rooms,game.default_map)
	if !valid_name(p.id) || len(p.rooms) == 0 || p.rooms[0].id != game.default_map {
		return "expected game and start room"
	}
	if len(game.name) == 0 || len(game.name) > 48 { return "invalid game title" }
	for c in transmute([]byte)game.name {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' ||
		     c == ' ' || c == '_' || c == '-' || c == '.') { return "invalid game title" }
	}
	if game.order < 0 || game.order > f64(max(u32)) { return "invalid game order" }
	if len(p.images)+1 > int(max(u16)) || len(p.picker) == 0 {
		return fmt.aprintf("room assets exceed profile or empty: %d images, %d materials, %d sounds",len(p.images)+1,len(p.picker),count)
	}
	out := &b.profile
	strings.write_string(out,`package config

import layout "engine:layout"

Grade :: layout.Grade
Sky :: layout.Sky
Cue :: layout.Cue
Recording :: layout.Recording

`)
    if p.stitch!="" {
        strings.write_string(out,p.stitch)
    } else {
        strings.write_string(out,`STITCH_PROJECT :: ""
stitch_apps := [0]struct {key,flags:u32, layout,name:string}{}
stitch_nodes := [0]struct {id,app:u32, terminal:string}{}
stitch_links := [0][4]u32{}
`)
    }
    // A project may extend the shared entity slot with its own payload.
	has_payload := false
	for file in list(p.game,"sources") {
		if file == "config/payload.odin" { has_payload = true; break }
	}
	if !has_payload { strings.write_string(out,"Game_Thing :: struct {}\n\n") }
	player := document(b,game.player_profile)
	if b.err != "" { return b.err }
	if err := movement(out,player); err != "" { return err }
	fmt.sbprintf(out,"GAME_TITLE :: \"%s\"\n",game.name)
	l := p.limits
	fmt.sbprintf(out,"ROOM_COUNT :: %d\nTILE_SIDE :: %d\n",len(p.rooms),l.sheets.side)
	// Display labels are map data. Keep IDs stable for saves, links and commands.
	strings.write_string(out,"ROOM_LABEL := [ROOM_COUNT]string{")
	for &room in p.rooms {
		doc, issue := kv3.parse(string(room.source))
		if issue.line != 0 { return issue.message }
		title := room.id
		if world := kv3.get(doc,0,"world"); world >= 0 {
			if label := kv3.text(doc,world,"display_name"); label != "" { title = label }
		}
		// Byte escapes keep quotes and backslashes out of the generated syntax.
		strings.write_byte(out,'"')
		for c in transmute([]byte)title { fmt.sbprintf(out,"\\x%02x",c) }
		strings.write_string(out,"\",")
	}
	strings.write_string(out,"}\n")
	// Keep named fixtures available to editors, portals and replay tools.
	fixtures := list(p.game,"fixtures")
	strings.write_string(out,"ROOM_FIXTURE := [ROOM_COUNT]bool{")
	for &room in p.rooms {
		fixture := false
		for name in fixtures { if name == room.id { fixture = true; break } }
		fmt.sbprintf(out,"%t,",fixture)
	}
	strings.write_string(out,"}\n")
	fmt.sbprintf(out,"PRINT_WIDTH :: %d\n",l.print_width)
	return manifest(b,p,game)
}
