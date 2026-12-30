// Both .map and .vmf pass the same entity, property and brush views.
package valve

import "core:slice"
import "core:strings"
import "../../core/kv3"

Brush :: struct { sides: []Side }
Entity :: struct {
	props: []Property,
	brushes: []Brush,
}
Stats :: struct {
	boxes, convexes, spawns, lights, portals, entities, skipped: int,
	textures: []string,
}

@(private)
Destination :: struct { pos: Point, angle: f64 }
@(private)
Import :: struct {
	scale: f64,
	luxel: f64,
	dev: bool,
	next: i64,
	builder: kv3.Builder,
	stats: Stats,
	textures: map[string]bool,
	destinations: map[string]Destination,
}

@(private)
begin :: proc(b: ^Import, kind: string) -> int {
	dst := &b.builder
	root := kv3.begin(dst,"",.Object)
	kv3.put(dst,"id",.Int,{integer=b.next})
	b.next += 1
	kv3.put_text(dst,"kind",kind)
	return root
}

@(private)
put_number :: proc(dst: ^kv3.Builder,k: string,value: f64) {
	kv3.put(dst,k,.Float,{vector={rounded(value),0,0,0}})
}

@(private)
position :: proc(b: ^Import,props: []Property,z: f64) -> Point {
	v,ok,_,_ := vector(field(props,"origin"))
	return internal(v if ok else Point{0,0,z},b.scale)
}

@(private)
generic :: proc(b: ^Import,cls: string,e: Entity) {
	props := e.props
	name := strings.to_lower(cls)
	if strings.has_prefix(name,"logic_") || strings.has_prefix(name,"filter_") ||
	   strings.has_prefix(name,"ai_") || strings.has_prefix(name,"info_node") { return }
	dst := &b.builder
	switch name {
	case "worldspawn","func_group","func_detail","func_geo","func_brush","func_wall","func_illusionary","func_detail_illusionary":
		group := "" if name == "worldspawn" else cls
		block := !strings.has_suffix(name,"illusionary") && field(props,"solidity") != "1"
		items,_ := volumes(e.brushes,b.scale)
		emit_volumes(b,items,&b.next,block,group,{})
		return
	case "info_player_start","info_player_terrorist","info_player_counterterrorist",
	     "info_player_teamspawn","player_spawn","spawn_player":
		root := begin(b,"spawn")
		kv3.put_text(dst,"role","player")
		kv3.put_point(dst,"pos",position(b,props,32))
		put_number(dst,"yaw",yaw(heading(props)))
		kv3.finish(dst,root)
		b.stats.spawns += 1
		return
	case "light","light_omni","light_spot": emit_light(b,props,name=="light_spot"); return
	case "info_text": emit_notice(b,props); return
	case "info_overlay":
		mat_raw := field(props,"material")
		if mat_raw == "" { return }
		mat_name := texture(mat_raw)
		if ignored(mat_name) { return }
		origin, ok_o, _, _ := vector(field(props,"BasisOrigin",field(props,"origin")))
		if !ok_o { return }
		bu, ok_u, _, _ := vector(field(props,"BasisU"))
		bv, ok_v, _, _ := vector(field(props,"BasisV"))
		bn, ok_n, _, _ := vector(field(props,"BasisNormal"))
		root := begin(b,"decal")
		kv3.put_text(dst,"mat",bind(b,mat_name,false))
		kv3.put_point(dst,"pos",internal(origin,b.scale))
		if ok_n {
			nf := bn.yzx
			kv3.put_point(dst,"normal",{rounded(nf.x),rounded(nf.y),rounded(nf.z)})
		}
		if ok_u && ok_v {
			u_keys := [4]string{"uv0","uv1","uv2","uv3"}
			va := kv3.begin(dst,"verts",.Array)
			count := 0
			for uk in u_keys {
				uv, ok_uv, _, _ := vector(field(props,uk))
				if !ok_uv { continue }
				p := origin + bu*uv.x + bv*uv.y
				kv3.put_point(dst,"",internal(p,b.scale))
				count += 1
			}
			if count == 4 { kv3.finish(dst,va) } else { resize(&dst.nodes,va) }
		}
		su := number(field(props,"StartU"),0)
		sv := number(field(props,"StartV"),0)
		eu := number(field(props,"EndU"),1)
		ev := number(field(props,"EndV"),1)
		ua := kv3.begin(dst,"uv_rect",.Array)
		for v in ([4]f64{su,sv,eu,ev}) { put_number(dst,"",v) }
		kv3.finish(dst,ua)
		if ro := int(number(field(props,"RenderOrder"),0)); ro != 0 {
			kv3.put(dst,"decal_order",.Int,{integer=i64(ro)})
		}
		kv3.finish(dst,root)
		b.stats.entities += 1
		return
	case "prop_static","prop_dynamic","prop_dynamic_override","prop_physics","prop_physics_multiplayer":
		model_raw := field(props,"model")
		if model_raw == "" { return }
		physics := "static"
		if strings.has_prefix(name,"prop_dynamic") { physics = "kinematic" }
		else if strings.has_prefix(name,"prop_physics") { physics = "dynamic" }
		root := begin(b,"model")
		kv3.put_text(dst,"model",model_raw)
		kv3.put_point(dst,"pos",position(b,props,0))
		if rot,rok,_,_ := vector(field(props,"angles",field(props,"mangle"))); rok {
			kv3.put_point(dst,"rot",{rounded(-rot.x),yaw(rot.y),rounded(rot.z)})
		}
		sc := number(field(props,"modelscale"),1)
		if abs(sc - 1) > 1e-4 { kv3.put_point(dst,"scale",{rounded(sc),rounded(sc),rounded(sc)}) }
		if sk := int(number(field(props,"skin"),0)); sk != 0 {
			kv3.put(dst,"skin",.Int,{integer=i64(sk)})
		}
		kv3.put_text(dst,"physics",physics)
		solid := field(props,"solid","6") != "0"
		if !solid { kv3.put(dst,"solid",.Bool,{}) }
		kv3.finish(dst,root)
		b.stats.entities += 1
		return
	case "info_teleport_destination","light_environment","env_cubemap","env_sun","env_texturetoggle",
	     "sky_camera","game_player_equip","point_servercommand","water_lod_control","material_modify_control",
	     "info_target","env_sprite","keyframe_rope","move_rope","scripted_sequence","ambient_generic",
	     "func_viscluster","path_track","path_corner","info_lighting","env_soundscape","func_areaportal",
	     "math_counter","env_fog_controller","env_tonemap_controller","prop_detail","prop_ragdoll": return
	}
	items,bounds := volumes(e.brushes,b.scale)
	target := field(props,"target")
	dest,found := b.destinations[target]
	portal := name == "trigger_teleport" && found
	if bounds.valid && (portal || name == "trigger_once" || name == "trigger_multiple") {
		root := begin(b,"portal" if portal else "trigger")
		if portal {
			kv3.put_text(dst,"mat","trigger")
			kv3.put_text(dst,"label",target)
		} else { kv3.put_text(dst,"label",field(props,"targetname",field(props,"target",cls))) }
		kv3.put_point(dst,"min",bounds.lo)
		kv3.put_point(dst,"max",bounds.hi)
		if portal {
			kv3.put_point(dst,"dest_pos",dest.pos)
			put_number(dst,"dest_yaw",dest.angle)
			kv3.put(dst,"keep_velocity",.Bool,{})
			b.stats.portals += 1
		}
		kv3.finish(dst,root)
		return
	}
	origin_raw := field(props,"origin")
	if origin_raw == "" && name == "info_overlay" { origin_raw = field(props,"BasisOrigin") }
	q,ok,_,_ := vector(origin_raw)
	pos := internal(q,b.scale) if ok else (bounds.lo+bounds.hi)*0.5
	for &x in pos { x = rounded(x) }
	root := begin(b,"ent")
	kv3.put_text(dst,"entity_def",cls)
	kv3.put_point(dst,"pos",pos)
	if name == "info_overlay" {
		if n_vec,nok,_,_ := vector(field(props,"BasisNormal")); nok {
			n_fb := n_vec.yzx
			kv3.put_point(dst,"rot",{rounded(n_fb.x),rounded(n_fb.y),rounded(n_fb.z)})
		}
	} else if rot,rok,_,_ := vector(field(props,"angles",field(props,"mangle"))); rok {
		kv3.put_point(dst,"rot",{rounded(-rot.x),yaw(rot.y),rounded(rot.z)})
	} else if a := heading(props); abs(a)>1e-4 {
		kv3.put_point(dst,"rot",{0,rounded(a),0})
	}
	parameters(dst,props)
	if len(items) > 0 {
		trigger := strings.has_prefix(name,"trigger")
		kv3.put_text(dst,"physics","none" if trigger else "static")
		start := kv3.begin(dst,"brushes",.Array)
		local := i64(1)
		emit_volumes(b,items,&local,!trigger,"",pos)
		if local == 1 { resize(&dst.nodes,start) }
		else { kv3.finish(dst,start) }
	}
	kv3.finish(dst,root)
	b.stats.entities += 1
}

read :: proc(entities: []Entity, title: string, scale: f64, dev: bool, vmf: bool) -> (kv3.Document,Stats) {
	b := Import{scale=scale,luxel=0.25 if vmf else 0,dev=dev,next=1}
	for e in entities {
		if !strings.equal_fold(field(e.props,"classname"),"info_teleport_destination") { continue }
		if name := field(e.props,"targetname"); name != "" {
			if pos,ok,_,_ := vector(field(e.props,"origin")); ok {
				b.destinations[name] = {internal(pos,scale),yaw(heading(e.props))}
			}
		}
	}
	dst := &b.builder
	root := kv3.begin(dst,"",.Object)
	world := kv3.begin(dst,"world",.Object)
	kv3.put_text(dst,"display_name",title)
	for e in entities {
		if !strings.equal_fold(field(e.props,"classname"),"env_fog_controller") { continue }
		if !flag(field(e.props,"fogenable"),false) { continue }
		fog_end := number(field(e.props,"fogend"),0) / units(scale)
		fog_start := max(0, number(field(e.props,"fogstart"),0) / units(scale))
		if fog_end > 1 {
			sky := kv3.begin(dst,"sky",.Object)
			put_number(dst,"fog_start",fog_start)
			put_number(dst,"fog_end",fog_end)
			put_number(dst,"fog_density",clamp(2.5/fog_end,0.0005,0.08))
			put_number(dst,"fog_max_opacity",clamp(number(field(e.props,"fogmaxdensity"),1),0,1))
			if fc,ok,_,_ := vector(field(e.props,"fogcolor")); ok {
				if max(fc.x,fc.y,fc.z) > 1 { fc /= 255 }
				kv3.put(dst,"fog_color",.Color,{vector={rounded(fc.x),rounded(fc.y),rounded(fc.z),1}})
			}
			kv3.finish(dst,sky)
		}
		break
	}
	kv3.finish(dst,world)
	at := kv3.begin(dst,"brushes",.Array)
	for e,i in entities {
		cls := field(e.props,"classname","" if vmf else "worldspawn")
		if vmf && i == 0 { cls = "worldspawn" }
		if cls != "" { generic(&b,cls,e) }
	}
	kv3.finish(dst,at)
	kv3.finish(dst,root)
	names := make([dynamic]string,0,len(b.textures))
	for name in b.textures { append(&names,name) }
	slice.sort(names[:])
	b.stats.textures = names[:]
	return dst.nodes[:],b.stats
}
