// Resolve guides and motion rails together. One distance table serves
// every follower even when the rail comes last in source order.
package world

import "core:fmt"
import "../../core/kv3"
import "../mesh"
import "../source"

Path :: struct { key: string, track: mesh.Track }

@(private)
path_key :: proc(d: kv3.Document) -> string {
	for attr in ([2]string{"path_id","label"}) {
		if i := kv3.get(d,0,attr); i >= 0 {
			if s,ok := kv3.as_string(d,i); ok { return s }
			break
		}
	}
	i := kv3.get(d,0,"id")
	if i >= 0 && d[i].kind == .Int { return fmt.aprintf("%d",d[i].value.integer) }
	return fmt.aprintf("%.0f",source.number(d,"id",0))
}

sample :: proc(d: kv3.Document, limit: int) -> (mesh.Track,string) {
	a := kv3.get(d,0,"pts")
	if a < 0 || d[a].kind != .Array || d[a].count < 2 { return {},"need at least two points" }
	closed,smooth := source.flag(d,"closed",false),source.flag(d,"smooth",true)
	count := mesh.sample_count(d[a].count,closed,smooth)
	if count <= 0 || count > limit { return {},"samples exceed the room transfer" }
	points := make([][3]f32,d[a].count)
	j := a+1
	for &p in points {
		v,ok := source.point(d,j)
		if !ok { return {},"invalid point" }
		p = cast([3]f32)v
		j = d[j].next
	}
	track,ok := mesh.sample_path(points,closed,smooth,make([][4]f32,count))
	if !ok { return {},"invalid path length" }
	return track,""
}

@(private)
paths :: proc(brushes: []kv3.Document, game: kv3.Document, items: []Item, limit: int) -> ([]Path,string) {
	follow: map[string]bool
	if a := kv3.get(game,0,"entities"); a >= 0 && game[a].kind == .Array {
		for j := a+1; j < game[a].next; j = game[j].next {
			if kv3.text(game,j,"behavior") == "follow" { follow[kv3.text(game,j,"def")] = true }
		}
	}
	needs: map[string]bool
	for d,i in brushes {
		switch kv3.text(d,0,"kind") {
		case "ent":
			if kv3.text(d,0,"entity_def") in follow {
				params := max(0,kv3.get(d,0,"params"))
				if key := kv3.text(d,params,"path_id"); key != "" { needs[key] = true }
			}
		case "ribbon":
			key := kv3.text(d,0,"path_id")
			if key == "" {
				track,err := sample(d,limit)
				if err != "" { return nil,err }
				items[i].embedded = track
			} else if key not_in needs { needs[key] = false }
		}
		for group in ([2]string{"flatten_paths","avoid_paths"}) {
			a := kv3.get(d,0,group)
			if a < 0 || d[a].kind != .Array { continue }
			for j := a+1; j < d[a].next; j = d[j].next {
				key,ok := kv3.as_string(d,j)
				if !ok { key = kv3.text(d,j,"path_id") }
				if key != "" && key not_in needs { needs[key] = false }
			}
		}
	}
	if len(needs) == 0 { return nil,"" }
	out := make([dynamic]Path,0,len(needs))
	found: map[string]bool
	for d,i in brushes {
		if kv3.text(d,0,"kind") != "path" { continue }
		key := path_key(d)
		driven,ok := needs[key]
		if !ok { continue }
		if key in found { return nil,fmt.aprintf("duplicate path %s",key) }
		track,err := sample(d,limit)
		if err != "" { return nil,fmt.aprintf("path %s: %s",key,err) }
		append(&out,Path{key,track})
		items[i].path,items[i].guide = key,!driven
		found[key] = true
	}
	missing := ""
	for key in needs {
		if key not_in found && (missing == "" || key < missing) { missing = key }
	}
	if missing != "" { return nil,fmt.aprintf("missing path %s",missing) }
	return out[:],""
}
