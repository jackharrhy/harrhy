// Equal models share geometry and one stream of 48-byte instance records.
// Project the shared mesh once. Only the three sun probes vary per placement.
package world

import "core:fmt"
import "core:math"
import "core:slice"
import "core:strings"
import le "core:encoding/endian"
import "../../core/kv3"
import "../csg"
import "../irradiance"
import "../lighting"
import "../material"
import "../mesh"
import "../props"
import "../scatter"
import "../source"

GROUP :: 0x1000_0000
Model :: struct {
	lo, hi: f64,
	projected: bool,
}
Clearing :: [4]f64

clearing :: proc(d: kv3.Document) -> (Clearing,bool) {
	pad := source.number(d,"plant_clearance",0)
	if pad <= 0 { return {},false }
	a,lo := source.point(d,kv3.get(d,0,"min"))
	b,hi := source.point(d,kv3.get(d,0,"max"))
	return {a.x-pad,a.z-pad,b.x+pad,b.z+pad},lo && hi
}

// Compact after sampling so a new structure never rerolls the island.
@(private)
clear_sites :: proc(data: []byte, areas: []Clearing) -> []byte {
	if len(areas)==0 { return data }
	n := 0
	site: for row := data; len(row)>=48; row=row[48:] {
		x,z := read_f32(row),read_f32(row[8:])
		for a in areas {
			if x>=a[0] && z>=a[1] && x<=a[2] && z<=a[3] { continue site }
		}
		copy(data[n:n+48],row[:48])
		n+=48
	}
	return data[:n]
}

Instances :: struct {
	clearings: []Clearing,
	rows: [][]byte,
	models: []Model,
	ranges: [][4]int,
	canopy: scatter.Sites,
	parts: props.Builder,
	err: string,
}

@(private)
Prototype :: struct { style, coat, trunk: string, seed: i64, tint: mesh.Point }
@(private)
Range :: struct {
	batch: ^props.Batch,
	start, end: int,
	finish: material.Finish,
	needles: bool,
	uv: [4][2]f64,
}
@(private)
Assembly :: struct {
	builder: ^props.Builder,
	owner: u32,
	day: irradiance.View,
	ranges: [dynamic]Range,
}

@(private)
emit :: proc(m: ^Assembly, points: []mesh.Point, n: mesh.Point, f: material.Finish) {
	b := props.batch(m.builder,m.owner,f.tile)
	at := len(b.vertices)
	input := mesh.Face{points=points,normal=n,paint=f.tint,scale=-f.scale if f.tile != 0 else f.scale}
	props.lit_face(b,input,m.day)
	append(&m.ranges,Range{b,at,len(b.vertices),f,false,{}})
}

@(private)
read_f32 :: proc(data: []byte) -> f64 {
	bits,_ := le.get_u32(data,.Little)
	return f64(transmute(f32)bits)
}

@(private)
prototype :: proc(m: ^Assembly, src: Compound, key: Prototype, resolve: material.Resolver) -> (Model,string) {
	if key.style == "generator" {
		items,err := children(src)
		if err != "" { return {},err }
		for item in items {
			for cells := item.cells; len(cells) > 0; {
				for faces := csg.next(&cells)[7:]; len(faces) > 0; {
					f := csg.next(&faces)
					n := mesh.Point{f[1],f[2],f[3]}
					paint := child_finish(item.doc,n,resolve,key.coat,true)
					emit(m,slice.reinterpret([]mesh.Point,f[5:]),n,paint)
				}
			}
		}
	} else {
		finishes: [scatter.Material]material.Finish
		seen: [scatter.Material]bool
		faces := scatter.prototype(key.style,key.seed)
		for &f in faces {
			id := f.material
			if !seen[id] {
				name := key.trunk if id == .Bark else key.coat
				fallback := ""
				if name == "" {
					switch id {
					case .Stone: name = "concrete"
					case .Rock: name,fallback = "fb_edge_rock","concrete"
					case .Leaf,.Needles: name,fallback = "fb_edge_conifer","dev_green"
					case .Bark: name,fallback = "fb_edge_bark","brick"
					}
				}
				finishes[id] = material.painted(material.resolve(resolve,name,fallback),key.tint)
				seen[id] = true
			}
			emit(m,f.points[:f.count],f.normal,finishes[id])
			m.ranges[len(m.ranges)-1].needles = id == .Needles
			m.ranges[len(m.ranges)-1].uv = f.uv
		}
	}
	if len(m.ranges) == 0 { return {},"empty scatter prototype" }
	if (props.Key{0,m.owner}) in m.builder.batches { return {},"" }
	model := Model{math.inf_f64(1),math.inf_f64(-1),true}
	for r in m.ranges {
		v := r.batch.vertices[r.start:r.end]
		for i := 4; i < len(v); i += 36 {
			y := read_f32(v[i:])
			model.lo,model.hi = min(model.lo,y),max(model.hi,y)
		}
		mesh.projected(v,r.finish.scale,r.finish.tint,m.day)
		// Nonnegative X stores two exact 12-bit fields. Y remains the sun share.
		if r.uv != {} {
			if len(v) != 4*36 { return {},"local UV strip needs four vertices" }
			for uv,i in r.uv {
				u := u32(math.round(uv.x*4095))
				t := u32(math.round(uv.y*128))
				if t > 4095 { return {},"local UV strip too long" }
				mesh.put_float(v[i*36+24:],f32(u | (t<<12)))
			}
		}
		// Projected UV.x normally carries negative material frequency.
		// Needle cards reserve three corner codes, decoded before interpolation.
		if r.needles && len(v) == 3*36 {
			for i in 0..<3 { mesh.put_float(v[i*36+24:],-1024-f32(i)) }
			// Both passes cull back faces. Share the three vertices and
			// reverse the indices so the branch is visible from below.
			first := u32(r.start/36)
			back: [12]byte
			for i in 0..<3 { le.put_u32(back[4*i:],.Little,first+u32(2-i)) }
			append(&r.batch.indices,..back[:])
		}
	}
	return model,""
}

@(private)
rows :: proc(d: kv3.Document, land: []mesh.Grid, paths: []Path, remaining: int, rocks,trees: scatter.Sites) -> ([]byte,int,string) {
	reg,err := scatter.region(d)
	#partial switch err {
	case .Storage: return nil,0,"invalid scatter count"
	case .Size: return nil,0,"expected scatter size in X,Z"
	case .Width: return nil,0,"missing width"
	case .Depth: return nil,0,"missing depth"
	}
	if reg.count > remaining { return nil,0,"scatter exceeds remaining instance capacity" }
	names: [dynamic]string
	tracks: [dynamic]scatter.Track
	if a := kv3.get(d,0,"avoid_paths"); a >= 0 && d[a].kind == .Array {
		for i := a+1; i < d[a].next; i = d[i].next {
			id,ok := kv3.as_string(d,i)
			if !ok { id = kv3.text(d,i,"path_id") }
			points: scatter.Track
			for &p in paths { if p.key == id { points = p.track.points; break } }
			append(&names,id)
			append(&tracks,points)
		}
	}
	data := make([]byte,reg.count*48)
	n,status := scatter.place(d,reg,tracks[:],land,data,rocks,trees)
	if status == .Path { return nil,0,fmt.aprintf("missing scatter path %s",names[n]) }
	if status != .None { return nil,0,"could not allocate scatter rows" }
	if source.flag(d,"woodland",false) {
		// Keep each source's range intact for relighting and live edits.
		// Neighbouring Morton keys give tight bounds for groups of rows.
		slice.sort_by(slice.reinterpret([][48]byte,data[:48*n]),proc(a,b: [48]byte) -> bool {
			x,y := a,b
			return spatial_key(x[:]) < spatial_key(y[:])
		})
	}
	return data[:48*n],reg.count,""
}

instances :: proc(regions: []Compound, land: []mesh.Grid, paths: []Path, day: irradiance.View,
                  resolve: material.Resolver, total_limit,batch_limit: int, areas: []Clearing = nil) -> (out: Instances) {
	out.ranges = make([][4]int,len(regions))
	keys := make(map[Prototype]int)
	streams: [SLOTS][dynamic]byte
	out.models = make([]Model,SLOTS)
	// Solve dependencies independently of map order. Publish in authored
	// order below so mesh IDs and editing ranges stay stable.
	rocks,trees: scatter.Sites
	placed := make([][]byte,len(regions))
	total := 0
	for pass in 0..<3 {
		for &region,i in regions {
			d := region.doc
			style := strings.to_lower(kv3.text(d,0,"style"))
			rock := style == "boulder" || style == "outcrop"
			tree := style == "fir" || style == "wind_fir" || style == "birch"
			if pass != (0 if rock else 1 if tree else 2) { continue }
			data,requested,err := rows(d,land,paths,min(batch_limit,total_limit-total),rocks,trees)
			if err != "" { out.err = err; return }
			data = clear_sites(data,areas)
			total += len(data)/48
			placed[i],out.ranges[i].w = data,requested
			if !rock && !tree { continue }
			radius := f64(6)
			if rock {
				radius = 0
				for &face in scatter.prototype(style,source.integer(d,"seed",42)) {
					for p in face.points[:face.count] { radius = max(radius,math.hypot(p.x,p.z)) }
				}
			}
			for row := data; len(row)>=48; row=row[48:] {
				index := &rocks if rock else &trees
				scatter.plant(index,{read_f32(row),read_f32(row[8:])},radius*read_f32(row[28:]))
			}
		}
	}
	out.canopy = trees
	total = 0
	for &region,i in regions {
		d := region.doc
		data := placed[i]
		if len(data) == 0 { continue }
		key := Prototype{strings.to_lower(kv3.text(d,0,"style")),kv3.text(d,0,"mat"),kv3.text(d,0,"trunk_mat"),0,material.tint(d)}
		if kv3.text(d,0,"generator") != "" {
			id := kv3.get(d,0,"id")
			if id < 0 || d[id].kind != .Int { out.err = "missing generator ID"; return }
			key.style,key.seed = "generator",d[id].value.integer
		} else if key.style != "spruce" && key.style != "pillar" && key.style != "" {
			key.seed = source.integer(d,"seed",42)
		}
		slot,found := keys[key]
		if !found {
			slot = len(keys)
			if slot >= SLOTS { out.err = "scatter needs more prototypes than available room meshes"; return }
			m := Assembly{builder=&out.parts,owner=GROUP+u32(slot),day=day}
			out.models[slot],out.err = prototype(&m,region,key,resolve)
			if out.err != "" { return }
			keys[key] = slot
		}
		start,count := len(streams[slot])/48,len(data)/48
		total += count
		if total > total_limit { out.err = "scatter exceeds the requested frame instances"; return }
		if start+count > batch_limit { out.err = "instance batch exceeds the FE draw layout"; return }
		append(&streams[slot],..data)
		out.ranges[i] = {slot,start,count,out.ranges[i].w}
	}
	out.models = out.models[:len(keys)]
	out.rows = make([][]byte,len(keys))
	for &stream,i in out.rows { stream = streams[i][:] }
	return
}

shade_instances :: proc(model: Model, data: []byte, day,scene: irradiance.View, changes: ^lighting.Scene) {
	if !model.projected { return }
	if changes == nil || changes.all { mesh.sun_rows(data,model.lo,model.hi,day,scene); return }
	for row := data; len(row) >= 48; row = row[48:] {
		x,y,z,scale := read_f32(row),read_f32(row[4:]),read_f32(row[8:]),read_f32(row[32:])
		a,b := y+scale*model.lo,y+scale*model.hi
		if affected(changes,{{x,min(a,b),z},{x,max(a,b),z}}) {
			mesh.sun_rows(row[:48],model.lo,model.hi,day,scene)
		}
	}
}

spatial_key :: proc(row: []byte) -> u32 {
	spread :: proc(x: f64) -> u32 {
		v := u32(clamp(x+32768,0,65535))
		v = (v | v<<8)&0x00ff00ff
		v = (v | v<<4)&0x0f0f0f0f
		v = (v | v<<2)&0x33333333
		return (v | v<<1)&0x55555555
	}
	return spread(read_f32(row)) | (spread(read_f32(row[8:]))<<1)
}
