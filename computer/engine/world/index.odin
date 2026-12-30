// Facts shared by all projections of a single expanded world. Vector edits
// and inert box splices retain the paths, lamps and spawn packet intact.
package world

import "core:fmt"
import "core:strings"
import "../../core/kv3"
import "../actors"
import "../lighting"
import "../mesh"
import "../material"
import "../source"

Item :: struct {
	path: string,
	embedded: mesh.Track,
	materials: [3]string,
	// One-based indices into the compact terrain and road tables.
	field,road: u32,
	guide,volume,external: bool,
}

Input :: struct {
	game,defaults,world: kv3.Document,
	brushes: []kv3.Document,
	game_id: string,
	path_limit: int,
	preview: bool,
}

Index :: struct {
	items: []Item,
	paths: []Path,
	prints,cuts,fields: []int,
	roads: u32,
	markers: []byte,
	lights: []lighting.Light,
	sampling: lighting.Sampling,
	sky: lighting.Sky,
	sea: f32,
	fog: [2][4]f32,
	reflectors: [][7]f32,
	lens: lighting.Optics,
	presets: []lighting.Sky,
	mode: string,
	relay: int,
	on_energy: f64,
	grade,selected: u32,
	sun: [4]byte,
	sky_only,reusable,keep_roads,keep_models: bool,
}

contains :: proc(d: kv3.Document, key,value: string, folded := false) -> bool {
	a := kv3.get(d,0,key)
	if a < 0 || d[a].kind != .Array { return false }
	for i := a+1; i < d[a].next; i = d[i].next {
		s,ok := kv3.as_string(d,i)
		if ok && (s == value || folded && strings.equal_fold(s,value)) { return true }
	}
	return false
}

@(private)
grade :: proc(game, sky: kv3.Document) -> (u32,string) {
	lut := strings.to_lower(strings.trim_space(kv3.text(sky,0,"lut")))
	if source.flag(sky,"flat_cel",false) || lut == "" || lut == "off" || lut == "none" { return 0,"" }
	if a := kv3.get(game,0,"luts"); a >= 0 && game[a].kind == .Array {
		slot: u32
		for i := a+1; i < game[a].next && slot < 255; i = game[i].next {
			if key,ok := kv3.as_string(game,i); ok {
				slot += 1
				if key == lut { return slot,"" }
			}
		}
	}
	return 0,fmt.aprintf("undeclared colour table %s",lut)
}

@(private)
environment :: proc(out: ^Index, src: ^Input) -> string {
	local: kv3.Builder
	if i := kv3.get(src.world,0,"sky"); i >= 0 { kv3.put_tree(&local,"",src.world,i) }
	settings := lighting.settings(src.defaults,local.nodes[:])
	out.sea = f32(source.number(src.world,"sea_level",-1e20))
	out.sky = lighting.sky(settings)
	out.lens = lighting.optics(settings,&out.sky)
	out.sun = lighting.sun_color(&out.sky)
	out.mode = kv3.text(src.world,0,"default_mode")
	out.sky_only = contains(src.world,"tags","skybox",true)
	current := kv3.text(settings,0,"preset")
	out.presets = make([]lighting.Sky,len(lighting.PRESETS))
	for name,i in lighting.PRESETS {
		out.presets[i],_ = lighting.environment(name)
		if strings.equal_fold(name,current) { out.selected = u32(i) }
	}
	err: string
	out.grade,err = grade(src.game,settings)
	return err
}

index :: proc(src: ^Input, bindings: []material.Binding = nil) -> (out: Index, err: string) {
	out.relay = -1
	out.items = make([]Item,len(src.brushes))
	out.paths,err = paths(src.brushes,src.game,out.items,src.path_limit)
	if err != "" { return }
	err = environment(&out,src)
	if err != "" { return }
	out.reusable,out.keep_models,out.keep_roads = true,true,true
	spawns: [dynamic]kv3.Document
	cuts,prints,fields: [dynamic]int
	lights: [dynamic]lighting.Light
	road := false
	reflectors := make([dynamic][7]f32)
    for d,i in src.brushes {
        terrain := kv3.text(d,0,"kind")=="terrain"
        if (terrain || kv3.text(d,0,"kind") == "box") && kv3.text(d,0,"csg") != "sub" {
            lo,hi,ok := source.bounds(d)
            mat:=material.key(material.normalize(kv3.text(d,0,"mat")))
            material_id:f32
            for entry,j in bindings {
                if entry.key==mat || entry.picker!="" && entry.picker==mat { material_id=f32(j+1);break }
            }
            if ok && material_id > 0 {
                if terrain { material_id = -material_id }
                append(&reflectors,[7]f32{f32(lo.x),f32(lo.y),f32(lo.z),f32(hi.x),f32(hi.y),f32(hi.z),material_id})
            }
        }
		kind := kv3.text(d,0,"kind")
		if kv3.text(d,0,"csg") == "sub" { append(&cuts,i) }
		out.sampling += lighting.estimate(d)
		switch kind {
		case "spawn": append(&spawns,d)
		case "light":
			if light,ok := lighting.lamp(d); ok {
				if a := kv3.get(d,0,"actuator"); a >= 0 && kv3.text(d,a,"kind") == "light_relay" {
					light.energy = source.number(d,"off_energy",0,a)
					out.relay,out.on_energy = len(lights),source.number(d,"on_energy",1,a)
				}
				if kv3.text(d,0,"light_type") == "rectangle" {
                    if out.relay == len(lights) { return out,"rectangle light cannot use a single-slot relay" }
                    if !lighting.rectangle(&lights,d,light) { return out,"rectangle light needs positive emitter_width and emitter_depth" }
                } else if kv3.text(d,0,"light_type") == "tube" {
                    if !lighting.tube(&lights,d,light) { return out,"tube light needs positive emitter_length" }
                } else { append(&lights,light) }
			}
		case "print":
			if !contains(d,"tags","surface0",true) { append(&prints,i) }
			out.reusable &&= kv3.get(d,0,"print") < 0 && kv3.get(d,0,"frozen_plot") < 0
		case "ent": out.items[i].volume = contains(src.game,"volumes",kv3.text(d,0,"entity_def"))
		case "portal":
			target := kv3.text(d,0,"target_game")
			out.items[i].external = target != "" && target != src.game_id
		case "scatter": out.keep_models &&= kv3.get(d,0,"actuator") < 0
		case "terrain":
			append(&fields,i)
			out.items[i].field = u32(len(fields))
			out.keep_roads &&= !road
		case "ribbon":
			out.roads += 1
			out.items[i].road = out.roads
			out.items[i].materials = road_materials(d)
			road = true
			out.keep_roads &&= kv3.get(d,0,"actuator") < 0 && !source.flag(d,"portal_ends",false)
		case "path","convex":
		case: out.reusable &&= source.solid_kind(kind)
		}
	}
	if out.sky.sun.energy > 0 { append(&lights,out.sky.sun) }
    out.reflectors = reflectors[:]
	out.fields = fields[:]
	out.lights,out.cuts,out.prints = lights[:],cuts[:],prints[:]
	out.markers,err = actors.markers(spawns[:],src.preview,out.sky_only)
	return
}
