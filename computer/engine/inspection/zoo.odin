// Architectural checks on the same carved cells used for collision.
// Inspect structure before lettering, then check entrances against the
// finished geometry including generated brushes and engraved signs.
package inspection

import "core:fmt"
import "core:mem"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../material"
import "../source"
import "../solid"
import "../csg"
import "../world"

Resolved :: struct {
	children: []solid.Input,
	enclosure,err: string,
	destination: bool,
}
Site :: struct {
	brushes: []solid.Input,
	resolved: []Resolved,
	materials: []material.Entry,
	profile: kv3.Document,
	dev,strict: bool,
}
@(private)
Hull :: struct { radius,stand,duck,step: f64 }
@(private)
metrics :: proc(d: kv3.Document) -> Hull {
	i := kv3.get(d,0,"hull")
	step := i if i >= 0 else kv3.get(d,0,"movement")
	return {source.number(d,"radius",0.5,i),source.number(d,"stand_height",2.25,i),
	        source.number(d,"duck_height",1.125,i),source.number(d,"step_height",0.5625,step)}
}
@(private)
Finding :: struct { index: int, message: string }
@(private)
Zoo :: struct {
	site: ^Site,
	hull: Hull,
	index: map[string]material.Meta,
	issues: [dynamic]Issue,
	seen: map[Finding]bool,
}
@(private)
report :: proc(z: ^Zoo,idx: int,rule,field,msg: string,warn := false) {
	key := Finding{idx,msg}
	if z.seen[key] { return }
	z.seen[key] = true
	q := identity(z.site.brushes[idx].doc)
	q.field = fmt.aprintf("brushes[%d].%s",idx,field)
	q.message = fmt.aprintf("[%s] #%d %s",rule,q.id,msg)
	q.warning = warn && !z.site.strict
	append(&z.issues,q)
}

@(private)
lookup :: proc(z: ^Zoo,name: string) -> material.Meta {
	context.allocator = context.temp_allocator
	return z.index[material.key(material.normalize(name))]
}

@(private)
assets :: proc(z: ^Zoo,i: int,b: kv3.Document) {
	if kv3.text(b,0,"csg") == "sub" { return }
	for ref in material.references(b) {
		info := lookup(z,ref)
		if !info.valid { report(z,i,"ZOO006","mat",fmt.aprintf("cannot resolve material '%s' or its base",ref)) }
		else if !z.site.dev && info.dev { report(z,i,"ZOO006","mat",fmt.aprintf("dev material '%s' on public map",ref)) }
	}
	switch kv3.text(b,0,"kind") {
	case "device":
		raw := kv3.text(b,0,"device")
		switch z.site.resolved[i].enclosure {
		case "closed_fascia","open_back":
		case "bare_pcb":
			if !z.site.dev { report(z,i,"ZOO006","device",fmt.aprintf("bare_pcb device '%s' on public map",raw)) }
		case: report(z,i,"ZOO006","device",fmt.aprintf("cannot resolve device or enclosure '%s'",raw))
		}
	case "terrain","ribbon":
		if !source.flag(b,"solid",true) { return }
		for key in ([3]string{"mat","shoulder_mat","dash_mat"}) {
			name := kv3.text(b,0,key)
			m := lookup(z,name)
			if m.valid && !material.walkable(m) {
				report(z,i,"ZOO001",key,fmt.aprintf("ground surface needs a matte floor material ('%s')",name))
			}
		}
	}
}

@(private)
stairs :: proc(z: ^Zoo,i: int,b: kv3.Document) {
	a,c,valid := source.bounds(b)
	if !valid { return }
	axis,_ := solid.direction(b)
	size := (c-a)/f64(solid.steps(b))
	if size.y > min(0.28,z.hull.step)+EPS || size[axis] < 0.28-EPS {
		report(z,i,"ZOO005","steps",fmt.aprintf("stairs riser %.4f m, tread %.4f m (maximum rise 280 mm, minimum run 280 mm)",size.y,size[axis]))
	}
}

@(private)
wall :: proc(z: ^Zoo,p: Piece,f: Plane,name: string,meta: material.Meta) {
	d := z.site.brushes[p.at].doc
	lo,hi,ok := source.bounds(d)
	if !ok { return }
	size := hi-lo
	if world.contains(d,"tags","trim",true) && material.has(meta,"trim") &&
	   min(size.x,size.z) <= 0.30+EPS && max(size.x,size.z) <= z.hull.radius*2 { return }
	if !material.has(meta,"wall") {
		report(z,p.at,"ZOO002","mat",fmt.aprintf("structural wall needs wall role on '%s'",name))
	}
	low,_ := span(p.cell,f)
	if -low < 0.20-EPS {
		report(z,p.at,"ZOO002","min/max",fmt.aprintf("wall thickness %.3f m below 200 mm",-low),true)
	}
}

@(private)
headroom :: proc(z: ^Zoo,p: Piece,floors: []Polygon,all: []Piece) {
	a,b := p.bounds[0],p.bounds[1]
	h := z.hull
	for &other in all {
		c,d := other.bounds[0],other.bounds[1]
		if d.y <= a.y+h.duck || c.y >= b.y+h.stand+0.35 ||
		   b.x <= c.x+EPS || a.x >= d.x-EPS || b.z <= c.z+EPS || a.z >= d.z-EPS ||
		   world.contains(z.site.brushes[other.at].doc,"tags","crouch_gate",true) { continue }
		for faces := other.cell[7:]; len(faces) > 0; {
			g,q := unpack(&faces)
			if g.y >= -EPS { continue }
			planes := footprint(q)
			for floor in floors {
				under := floor
				for plane in planes { under = clip(under,plane) }
				if !solid.area(under) { continue }
				lo,hi := sides(under,g)
				lo,hi = -lo/g.y,-hi/g.y
				if hi > h.duck+EPS && lo < h.stand+0.35-EPS {
					id := source.integer(z.site.brushes[p.at].doc,"id",0)
					report(z,other.at,"ZOO005","tags",fmt.aprintf("low headroom above #%d (%.3f..%.3f m), raise or mark crouch_gate",id,lo,hi))
				}
			}
		}
	}
}

@(private)
structure :: proc(z: ^Zoo,pieces: []Piece,i: int) {
	p := pieces[i]
	d := z.site.brushes[p.at].doc
	box := kv3.text(d,0,"kind") == "box"
	if box {
		for &other in pieces[:i] {
			b := z.site.brushes[other.at].doc
			if p.at != other.at && kv3.text(b,0,"kind") == "box" && conflicts(p.cell,other.cell) {
				report(z,p.at,"ZOO003","min/max",fmt.aprintf("overlaps or fights coplanarly with solid box #%d",source.integer(b,"id",0)),true)
			}
		}
	}
	for faces := p.cell[7:]; len(faces) > 0; {
		f,poly := unpack(&faces)
		vertical := box && abs(f.y) < EPS && p.bounds[1].y-p.bounds[0].y >= 2-EPS
		if !vertical && f.y < 0.70-EPS { continue }
		visible := exposed(pieces,i,f,poly)
		if len(visible) == 0 { continue }
		keys := material.FACES
		name,_ := material.face_material(d,keys[material.side(d,f.xyz)])
		meta := lookup(z,name)
		if vertical { wall(z,p,f,name,meta); continue }
		if !material.walkable(meta) {
			report(z,p.at,"ZOO001","mat",fmt.aprintf("walkable face needs floor role, metallic <= 0.15, roughness >= 0.55 ('%s', %s, %s)",name,number(meta.metallic),number(meta.roughness)))
		}
		headroom(z,p,visible,pieces)
	}
}

@(private)
parts :: proc(z: ^Zoo,src: []solid.Input, parent: int, architecture: bool, pieces: ^[dynamic]Piece) {
	idx: int
	input := src
	if architecture {
		input = slice.clone(src)
		for &b in input { if kv3.text(b.doc,0,"kind") == "text" { b.glyph = nil } }
	}
	plan := solid.solve(input,nil,-1,false,false,&idx)
	if plan.err != "" {
		if parent < 0 { report(z,idx,"CSG","csg",plan.err) }
		else { report(z,parent,"CSG","generator",plan.err) }
		return
	}
	for &item,i in plan.items {
		if item.shape.kind == .Cut || item.shape.owner == 0 || len(item.shape.cells) == 0 { continue }
		// A surf course is traversable gameplay geometry, not a building
		// ceiling. Still include the actual swept hulls for portal clearance.
		if architecture && kv3.text(src[i].doc,0,"kind") == "surf_curve" { continue }
		if architecture && kv3.text(src[i].doc,0,"kind") == "stairs" { stairs(z,i,src[i].doc) }
		for cells := item.shape.cells; len(cells) > 0; {
			cell := csg.next(&cells)
			append(pieces,Piece{i if parent < 0 else parent,cell,solid.cell_bounds(cell)})
		}
	}
}

zoo :: proc(site: ^Site) -> []Issue {
	assert(len(site.brushes) == len(site.resolved))
	scratch: mem.Dynamic_Arena
	mem.dynamic_arena_init(&scratch)
	defer mem.dynamic_arena_destroy(&scratch)
	context.temp_allocator = mem.dynamic_arena_allocator(&scratch)
	z := Zoo{site=site,hull=metrics(site.profile)}
	info := make([]material.Meta,len(site.materials))
	material.inspect(site.materials,info)
	for &entry,i in site.materials {
		if entry.picker { z.index[entry.key[strings.last_index(entry.key,"/")+1:]] = info[i] }
	}
	for &entry,i in site.materials { z.index[entry.key] = info[i] }
	portals: [dynamic]int
	rebuild := false
	for &b,i in site.brushes {
		kind := kv3.text(b.doc,0,"kind")
		rebuild = rebuild || kind == "text" || kind == "surf_curve"
		if kind == "portal" && !strings.equal_fold(kv3.text(b.doc,0,"mat"),"trigger") { append(&portals,i) }
		if kind == "text" && site.resolved[i].err != "" { report(&z,i,"CSG","csg",site.resolved[i].err) }
		assets(&z,i,b.doc)
	}
	pieces: [dynamic]Piece
	parts(&z,site.brushes,-1,true,&pieces)
	for _,i in pieces {
		structure(&z,pieces[:],i)
		free_all(context.temp_allocator)
	}
	if len(portals) == 0 { return z.issues[:] }
	if rebuild { clear(&pieces); parts(&z,site.brushes,-1,false,&pieces) }
	for &r,i in site.resolved {
		if kv3.text(site.brushes[i].doc,0,"kind") != "gen" { continue }
		if r.err != "" { report(&z,i,"CSG","generator",r.err); continue }
		parts(&z,r.children,i,false,&pieces)
	}
	for i in portals {
		entrance(&z,i,pieces[:])
		free_all(context.temp_allocator)
	}
	return z.issues[:]
}
