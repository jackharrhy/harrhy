// Walk the authored order once. All brush kinds add to the same output
// batches, ordered contact stream, actor graph and source attribution.
package compiler

import "core:fmt"
import "core:math"
import le "core:encoding/endian"
import la "core:math/linalg"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../actors"
import "../archive"
import "../cartridge"
import "../material"
import "../mesh"
import "../lighting"
import "../print"
import "../props"
import "../source"
import "../world"

@(private)
device :: proc(r: ^Resource) -> (bool,string) {
	if r.device == nil { return false,"" }
	d, board := r.device.rule, r.device.board
	if kv3.text(d,0,"panel_layout") != "" {
		if board.screen.x == 0 || board.profile != "" { return false,"device needs a local screen and bus" }
		return true,""
	}
	if kv3.text(d,0,"kind") != "board_wall" { return false,"" }
	switch kv3.text(d,0,"enclosure") {
	case "bare_pcb", "open_back":
		profile,jack := kv3.text(d,0,"portal_profile"),kv3.text(d,0,"portal_jack")
		if board.profile != "" {
			if profile != board.profile || jack != board.jack { return false,"panel does not match sealed circuit" }
			return true,""
		}
		if board.screen.x != 0 {
			if profile != "" || jack != "" { return false,"a local terminal cannot drive a register portal" }
			return true,""
		}
	case "closed_fascia": return board.profile == "" && board.screen.x == 0,""
	}
	return false,""
}

@(private)
add_actor :: proc(b: ^Build,r: ^Resource,src: ^Record) -> (owner: u32,err: string) {
	d := r.doc
	item := &b.index.items[b.at]
	slot := u32(len(b.actor_list)+2)
	input := actors.Input{finishes=materials(b),brush=d,slot=slot,external=item.external}
	switch src.kind {
	case "path":
		if item.guide || item.path == "" { return }
		input.path = item.path
	case "device":
		if kv3.flag(d,0,"exhibit") {
			if r.device == nil { return 0,"exhibit requires a board preset" }
			src.state = "exhibit"
		} else {
			if supported,msg := device(r); !supported { return 0,msg }
			b.panels[slot] = r.device.board
		}
		input.rule,input.board = r.device.rule,r.device.board
	case "ent": input.rule = b.defs[src.def]
	case "portal","trigger":
	case "print": input.display = world.contains(d,"tags","surface0",true)
	case: if kv3.get(d,0,"actuator") < 0 { return }
	}
	builder: props.Builder
	a: actors.Actor
	if src.kind == "ent" {
		faces: []byte
		a,faces,err = world.entity(&builder,input,r.children,materials(b),b.light,b.day)
		append(&b.contacts,..faces)
	} else {
		screen: [4]f64
		a,screen,err = actors.lower(&builder,input,b.light)
		if screen.w != 0 {
			if b.room.screen.w != 0 { return 0,"expected a single 16:10 screen" }
			b.room.screen = cast([4]f32)screen
		}
	}
	if err != "" { return }
	if src.state == "exhibit" {
		add_props(b,builder,exhibit=true)
		return 0,""
	}
	append(&b.contacts,..a.contacts[:])
	add_props(b,builder,src.kind == "ent")
	if a.kind != .None {
		owner = slot
		append(&b.actor_list,Role{a,src.first_face,0})
		src.state = "live"
	}
	return
}

@(private)
emit :: proc(b: ^Build,r: ^Resource,src: ^Record) -> string {
	d := r.doc
	i := b.at
	item := &b.index.items[i]
	v := &b.space.plan.items[i]
	if v.shape.kind == .Cut {
		if len(v.shape.cells) == 0 { src.state = "empty cutter"; append(&b.skipped,src.state) }
		else { src.state = "cutter" }
		return ""
	}
	switch src.kind {
	case "ent":
		if item.volume { src.state = "volume omitted"; return "" }
		src.state = "static only" if kv3.get(d,0,"brushes") >= 0 else "unsupported"
	case "spawn": src.state = "spawn"
	case "light": src.state = "baked"
	case "portal":
		src.state = "portal"
		if item.external { src.state = "external portal"; append(&b.skipped,"program transition") }
	case "print": src.state = "sign"
	}
	owner,err := add_actor(b,r,src)
	if err != "" { return err }
	if src.state == "exhibit" { return "" }
	if owner != 0 && (src.kind == "device" || src.kind == "path" || src.kind == "trigger") { return "" }
	if src.kind == "path" && item.path != "" { src.state = "spline"; return "" }
	if fixed := b.fixed[i]; fixed != nil {
		add_surface(b,&fixed.value.geometry,v.shape.owner)
		return ""
	}
	switch src.kind {
	case "spawn","light","portal": return ""
	case "model":
		if r.model == nil { append(&b.skipped,"model asset"); return "" }
		mpos, has_pos := source.point(d,kv3.get(d,0,"pos"))
		mrot, has_rot := source.point(d,kv3.get(d,0,"rot"))
		msc := [3]f64{1,1,1}
		if s, ok_s := source.point(d,kv3.get(d,0,"scale")); ok_s { msc = s }
		// Report records are optional during live edits. Read the actual map ID.
		phase := byte((u64(source.integer(d,"id",0)) * 0x9e3779b97f4a7c15) >> 57)
		if source.flag(d,"solid",false) {
			if kv3.text(d,0,"collision") == "mesh" {
				placement := Model_Placement{mpos, mrot, msc, has_pos, has_rot, phase}
				if why := model_mesh_contacts(&b.contacts, r.model, placement); why != "" { return why }
			} else {
				model_contacts(&b.contacts, r.model, mpos, mrot, msc)
			}
		}
		image:=kv3.get(d,0,"image")
		bound:=false
		for sub, sub_idx in r.model.submeshes {
			if image>=0 && sub.material==kv3.text(d,image,"material") {
				if bound || len(sub.vertices)==0 || len(sub.indices)<3 {return "ambiguous or empty image material"}
				bound=true
				path:=binding_path(kv3.text(d,image,"source"))
				if path==nil {return "invalid image binding"}
				grp:=Model_Inst_Group{vertices=sub.vertices}
				verts:=placed_vertices(&grp,Model_Placement{mpos,mrot,msc,has_pos,has_rot,phase})
				defer delete(verts)
				key:=owner
				if key==0 {key=PROP_PAGE+2*u32(i)}
				q:=batch(b,{archive.INPUT_IMAGE,key})
				q.raw.image=path
				ids:=make([]byte,len(sub.indices)*4)
				defer delete(ids)
				lo,hi:=[3]f64{1e20,1e20,1e20},[3]f64{-1e20,-1e20,-1e20}
				for idx,j in sub.indices {
					if int(idx)>=len(verts)/36 {return "invalid image vertex"}
					le.put_u32(ids[j*4:],.Little,idx)
					for axis in 0..<3 {
						x:=f64(transmute(f32)le.unchecked_get_u32le(verts[int(idx)*36+4*axis:]))
						lo[axis],hi[axis]=min(lo[axis],x),max(hi[axis],x)
					}
				}
				extend(q,verts,ids,nil)
				if owner>=2 {
					a:=&b.actor_list[owner-2].actor
					a.lo,a.hi=lo-mesh.Point{0.002,0.002,0.002},hi+mesh.Point{0.002,0.002,0.002}
				}
				continue
			}
			m := material.resolve(materials(b),sub.material)
			if m.tile == 0 { append(&b.skipped,"model material"); continue }
			nv := len(sub.vertices)/36
			if nv == 0 || len(sub.indices) < 3 { continue }
			tex_key := archive.UV_FINISH | (m.slot << 16) | m.tile
			key := Model_Sub_Key{rawptr(r.model), u32(sub_idx), tex_key}
			grp, exists := b.model_groups[key]
			if !exists {
				grp = new(Model_Inst_Group)
				grp.tex = tex_key
				grp.wear = m.model_wear
				grp.vertices = sub.vertices
				grp.indices = sub.indices
				b.model_groups[key] = grp
				append(&b.model_group_order, key)
			}
			append(&grp.placements, Model_Placement{mpos, mrot, msc, has_pos, has_rot, phase})
		}
		if !bound && (image>=0 || owner>=2 && b.actor_list[owner-2].actor.kind==.Workspace) {return "missing model image material"}
		return ""
	case "decal":
		va := kv3.get(d,0,"verts")
		if va < 0 || d[va].kind != .Array { append(&b.skipped,"decal missing verts"); return "" }
		pts: [4][3]f64
		npts := 0
		for j := va+1; j < d[va].next && npts < 4; j = d[j].next {
			if p,ok := source.point(d,j); ok { pts[npts] = p; npts += 1 }
		}
		if npts < 4 { append(&b.skipped,"decal needs 4 verts"); return "" }
		n,ok_n := source.point(d,kv3.get(d,0,"normal"))
		if !ok_n || la.length2(n) < 1e-8 {
			n = la.cross(pts[1]-pts[0],pts[2]-pts[0])
		}
		n = la.normalize(n)
		order := 0
		if oi := kv3.get(d,0,"decal_order"); oi >= 0 && d[oi].kind == .Int {
			order = clamp(int(d[oi].value.integer),0,4095)
		}
		lift := 0.004 + 0.0008*f64(order)
		uvs := [4]f64{0,0,1,1}
		if ua := kv3.get(d,0,"uv_rect"); ua >= 0 && d[ua].kind == .Array {
			k := 0
			for j := ua+1; j < d[ua].next && k < 4; j = d[j].next {
				if v,ok := kv3.as_number(d,j); ok { uvs[k] = v }
				k += 1
			}
		}
		mat_name := kv3.text(d,0,"mat")
		m := material.resolve(materials(b),mat_name)
		if m.tile == 0 { append(&b.skipped,"decal material"); return "" }
		q := batch(b,{archive.UV_FINISH | (m.slot << 16) | m.tile,DECAL+u32(order)})
		// Source overlay order: 0=(u0,v0), 1=(u0,v1), 2=(u1,v1), 3=(u1,v0)
		q_uv := [4][2]f32{{f32(uvs[0]),f32(uvs[1])},{f32(uvs[0]),f32(uvs[3])},{f32(uvs[2]),f32(uvs[3])},{f32(uvs[2]),f32(uvs[1])}}
		// The finish shader lights the overlay per pixel. Keep the authored quad.
		base := u32(len(q.vertices)/36)
		for pt,corner in pts {
			p:=pt+n*lift
			v:=[9]f32{f32(p.x),f32(p.y),f32(p.z),f32(n.x),f32(n.y),f32(n.z),q_uv[corner].x,q_uv[corner].y,0}
			vb:=transmute([36]byte)v
			le.put_u32(vb[32:],.Little,0xffffffff)
			append(&q.vertices,..vb[:])
		}
		tris:=[6]u32{0,1,2,0,2,3}
		if la.dot(la.cross(pts[1]-pts[0],pts[2]-pts[0]),n)<0 { tris={0,2,1,0,3,2} }
		for idx in tris {
			buf: [4]byte
			le.put_u32(buf[:],.Little,base+idx)
			append(&q.indices,..buf[:])
		}
		return ""
	case "ent":
		if a := kv3.get(d,0,"brushes"); a >= 0 && d[a].kind == .Array {
			if owner == 0 { append(&b.skipped,"entity logic") }
			else { b.actor_list[owner-2].count = len(b.contacts)/48-src.first_face }
			return ""
		}
	case "print":
		if world.contains(d,"tags","surface0",true) { return "" }
		if len(r.poster) == 0 { return "missing print image" }
		slot := b.posters[i]
		builder: props.Builder
		if problem := print.mount(&builder,d,slot,b.light); problem != "" { return problem }
		add_props(b,builder)
		batch(b,{slot,0}).raw.image = r.poster
		return ""
	case "calabi_yau":
		builder: props.Builder
		m := material.resolve(materials(b),kv3.text(d,0,"mat"))
		contacts,fault := world.shell(&builder,d,m,b.light)
		if fault != "" { return fault }
		add_props(b,builder,true)
		append(&b.contacts,..contacts)
		return ""
	case "scatter":
		if b.placement >= len(b.groups.ranges) { return "missing scatter placement" }
		src.state,src.instanced,src.instances = "instanced",true,b.groups.ranges[b.placement]
		b.placement += 1
		return ""
	case "ribbon": return road(b,d,src)
	case "terrain": return field(b,d)
	}
	if v.shape.kind == .None {
		src.state = "unsupported"
		append(&b.skipped,src.kind)
		return ""
	}
	key := owner if owner != 0 else v.shape.owner
	if len(v.base) > 0 {
		key = EDIT+u32(len(b.edits))
		append(&b.edits,cartridge.Brush{v.base,b.space.finishes[i],v.smooth,v.bindings,0,src.first_face,0})
	}
	light := b.exposure.scene
	light.all = true
	// Editable solids still belong to the room when a live cutter owns their scope.
	s := world.surface(d,v.shape.cells,materials(b),&light,{},b.input.dispatch,b.next.enclosed && len(v.base) > 0)
	if s.err != "" { return s.err }
	add_surface(b,&s,key)
	n := len(b.contacts)/48-src.first_face
	if key&EDIT != 0 { b.edits[key-EDIT].count = n }
	if owner != 0 { b.actor_list[owner-2].count = n }
	return ""
}

@(private)
connect :: proc(b: ^Build) -> string {
	nodes := make([]actors.Endpoint,len(b.actor_list))
	pins := make([][]string,len(nodes))
	for &role,i in b.actor_list {
		a := &role.actor
		nodes[i] = {id=a.id,kind=a.kind,terminal=a.terminal,output_offset=a.output_offset,path=a.path,flags=a.flags,yaw=a.rate}
		if a.kind == .Slide && a.flags != 0 {
			nodes[i].group,nodes[i].floor,nodes[i].travel = a.target,a.low,a.axis.y
			nodes[i].height = a.hi.y if a.flags == archive.LIFT_CAR else a.lo.y
		}
		if controller := b.panels[u32(i+2)]; controller != nil {
			leds: [dynamic]string
			for c in controller.chips { if c.kind == .Led { append(&leds,c.id) } }
			pins[i] = leds[:]
			for chip in controller.chips {
				if chip.kind == .Nic { nodes[i].jack = chip.id }
			}
		}
	}
	builder: props.Builder
	follows := make([]u32,len(nodes))
	err: string
	b.room.wires,err = actors.connect(&builder,nodes,b.input.wires,pins,follows)
	if err != "" { return err }
	add_props(b,builder)
	b.room.actors = make([]archive.Actor,len(nodes))
	for &role,i in b.actor_list {
		a := &role.actor
		if a.kind == .Panel && a.flags == 1 {
			a.flags |= b.index.selected<<8
			b.presets = true
		}
		path: [][4]f32
		if a.kind == .Path {
			if a.path not_in b.paths { return fmt.aprintf("missing path %s",a.path) }
			path = b.paths[a.path].points
		}
		b.room.actors[i] = {
			a.id,u32(a.kind),a.flags,u32(role.first),u32(role.count),
			{cast([3]f32)a.lo,cast([3]f32)a.hi,cast([3]f32)a.axis,{f32(a.rate),f32(a.low),f32(a.high)}},
			transmute([]byte)a.target,transmute([]byte)a.mode,transmute([]byte)a.role,path,follows[i],a.peripheral,
		}
	}
	return ""
}

// The previous model table is eligible only for a proven single brush
// move. Instancing is retained independently from the sunlight on its rows.
@(private)
models :: proc(b: ^Build) -> string {
	areas: [dynamic]world.Clearing
	for &r in b.resources {
		if area,ok := world.clearing(r.doc); ok { append(&areas,area) }
	}
	prior := b.old.groups
	reuse := b.input.preview && b.catalog == b.old.catalog && b.same_land && prior != nil && b.index.keep_models && slice.equal(areas[:],prior.value.clearings)
	g := &b.groups
	first := len(b.resolver.missing)
	if reuse {
		append(&b.resolver.missing,..b.old.model_missing)
		g.models,g.ranges,g.rows = prior.value.models,prior.value.ranges,prior.value.rows
		g.canopy = prior.value.canopy
		for key,mesh in b.old.meshes {
			if key.owner >= world.GROUP && key.owner < props.PORTAL_MESH {
				q := batch(b,key)
				q.restored = true
				q.retained_indices = len(mesh.value.input.indices)/4
			}
		}
	} else {
		regions: [dynamic]world.Compound
		for &r in b.resources {
			if kv3.text(r.doc,0,"kind") == "scatter" && kv3.text(r.doc,0,"csg") != "sub" {
				append(&regions,world.Compound{r.doc,r.children})
			}
		}
		g^ = world.instances(regions[:],b.land,b.index.paths,b.day,materials(b),b.input.limits.instances,b.input.limits.batch,areas[:])
		if g.err != "" { return g.err }
		add_props(b,g.parts,true)
	}
	// Shade into the candidate's own rows. The previous revision stays
	// immutable and no intermediate copy of the instance streams is needed.
	if reuse || (b.input.preview && b.index.keep_models && len(g.ranges) > 0) {
		page := create(world.Instances,b.permanent)
		b.next.groups = page
		missing := b.resolver.missing[first:]
		b.next.model_missing = make([]string,len(missing),b.durable)
		for raw,i in missing {
			b.next.model_missing[i] = strings.clone(raw,b.durable)
		}
		context.allocator = allocator(page)
		dst := &page.value
		dst.clearings = slice.clone(areas[:])
		dst.models,dst.ranges = slice.clone(g.models),slice.clone(g.ranges)
		for key,list in g.canopy {
			for site in list {
				bucket := dst.canopy[key]
				append(&bucket,site)
				dst.canopy[key] = bucket
			}
		}
		dst.rows = make([][]byte,len(g.rows))
		for row,i in g.rows { dst.rows[i] = slice.clone(row) }
		g.rows = dst.rows
	}
	delta := b.exposure.scene
	delta.lights = []lighting.Light{b.index.sky.sun}
	for model,i in g.models {
		world.shade_instances(model,g.rows[i],b.day,b.light,&delta if reuse else nil)
	}
	b.room.groups = g.rows
	return ""
}

// Projected paths sample the first covering grid. Compare the ordered
// grids themselves, allowing unrelated brushes between them to change.
@(private)
same_grids :: proc(a, b: []Terrain) -> bool {
	if len(a) != len(b) { return false }
	for field,i in a { if field.grid != b[i].grid { return false } }
	return true
}

@(private="file")
euler_to_quat :: proc(angles: [3]f64) -> [4]f32 {
	// Exact match for source.rotate: R = R_y(y) * R_x(x) * R_z(z).
	r := angles * (math.PI / 360.0)
	sx, cx := math.sin(r.x), math.cos(r.x)
	sy, cy := math.sin(r.y), math.cos(r.y)
	sz, cz := math.sin(r.z), math.cos(r.z)
	// q = qy * qx * qz
	qx := cy*sx*cz + sy*cx*sz
	qy := sy*cx*cz - cy*sx*sz
	qz := cy*cx*sz - sy*sx*cz
	qw := cy*cx*cz + sy*sx*sz
	return {f32(qx), f32(qy), f32(qz), f32(qw)}
}

// Walkable interiors need the transformed faces, including openings. Reuse
// the same positions and normal orientation that the finish baker sees.
@(private)
model_mesh_contacts :: proc(dst: ^[dynamic]byte, model: ^Model_Mesh, placement: Model_Placement) -> string {
	for sub in model.submeshes {
		if len(sub.indices)%3 != 0 { return "incomplete model triangle" }
		group := Model_Inst_Group{vertices = sub.vertices}
		for i := 0; i < len(sub.indices); i += 3 {
			ids := sub.indices[i:i+3]
			for id in ids {
				if int(id) >= len(sub.vertices)/36 { return "invalid model vertex index" }
			}
			_, tri := model_triangle(&group, placement, ids, {})
			face: [3]mesh.Point
			for p, j in tri.p { face[j] = mesh.Point(p) }
			buf: [48]byte
			size := mesh.collide(buf[:], face[:], mesh.Point(tri.n))
			append(dst, ..buf[:size])
		}
	}
	return ""
}

// Solid props use a single local box. A drawer pull or a chair hinge
// should not snag the player or add detail triangles to the collision tree.
@(private)
model_contacts :: proc(dst: ^[dynamic]byte, model: ^Model_Mesh, pos,rot,scale: mesh.Point) {
	lo,hi: mesh.Point
	first := true
	for sub in model.submeshes {
		for at:=0; at+36<=len(sub.vertices); at+=36 {
			for k in 0..<3 {
				x,_ := le.get_f32(sub.vertices[at+4*k:],.Little)
				value := f64(x)*scale[k]
				if first || value < lo[k] { lo[k] = value }
				if first || value > hi[k] { hi[k] = value }
			}
			first = false
		}
	}
	if first || min(hi.x-lo.x,hi.y-lo.y,hi.z-lo.z) <= 0 { return }
	for axis in 0..<3 {
		for sign in ([2]f64{-1,1}) {
			n: mesh.Point
			n[axis] = sign
			face := props.box_face(lo,hi,n,axis)
			for &p in face { p = pos + source.rotate(p,rot) }
			buf: [2*48]byte
			size := mesh.collide(buf[:],face[:],source.rotate(n,rot))
			append(dst,..buf[:size])
		}
	}
}

placed_vertices :: proc(grp:^Model_Inst_Group,pl:Model_Placement)->[]byte {
	nv:=len(grp.vertices)/36
	white:=[4]byte{255,255,255,255}
	verts := make([]byte, len(grp.vertices))
	for vi in 0..<nv {
		vb: [36]byte
		copy(vb[:], grp.vertices[vi*36:][:36])
		v := transmute([9]f32)vb
		p := [3]f64{f64(v[0])*pl.scale.x, f64(v[1])*pl.scale.y, f64(v[2])*pl.scale.z}
		n := [3]f64{f64(v[3]), f64(v[4]), f64(v[5])}
		// Match the instanced Bento path for nonuniform scale.
		for scale,axis in pl.scale {
			if abs(scale) > 1e-6 { n[axis] /= scale }
		}
		if pl.has_rot {
			p = source.rotate(p, pl.rot)
			n = source.rotate(n, pl.rot)
		}
		if pl.has_pos { p += pl.pos }
		if nl := la.length2(n); nl > 1e-10 { n /= la.sqrt(nl) } else { n = {0,1,0} }
		out_v: [9]f32
		out_v[0],out_v[1],out_v[2] = f32(p.x),f32(p.y),f32(p.z)
		out_v[3],out_v[4],out_v[5] = f32(n.x),f32(n.y),f32(n.z)
		out_v[6],out_v[7] = v[6],v[7]
		out_b := transmute([36]byte)out_v
		copy(out_b[32:36], vb[32:36] if grp.wear else white[:])
		if grp.wear { out_b[35] |= pl.patina & 0x70 }
		copy(verts[36*vi:], out_b[:])
	}
	return verts
}

// Emit collected static models with zero CPU vertex lighting: repeated models share one
// local-space mesh via GPU INSTANCE_GROUP, with wear UVs in the colour lane.
@(private="file")
flush_model_instances :: proc(b: ^Build) -> string {
	if len(b.model_group_order) == 0 { return "" }
	extra_groups: [dynamic][]byte
	append(&extra_groups, ..b.room.groups)
	white := [4]byte{255, 255, 255, 255}
	groups, err := model_finishes(b)
	if err != "" { return err }
	for grp in groups {
		nv := len(grp.vertices) / 36
		if nv == 0 || len(grp.indices) < 3 { continue }
		if len(grp.placements) >= 2 && nv <= world.VERTICES && len(grp.indices) <= world.INDICES {
			// Hardware GPU instancing: one shared local-space prototype + 48B per placement.
			group_idx := u32(len(extra_groups))
			rows := make([]byte, 48 * len(grp.placements))
			for pl, pi in grp.placements {
				dst := rows[48 * pi:]
				pos := [3]f32{f32(pl.pos.x), f32(pl.pos.y), f32(pl.pos.z)} if pl.has_pos else [3]f32{}
				rot := euler_to_quat(pl.rot) if pl.has_rot else [4]f32{0, 0, 0, 1}
				scl := [3]f32{f32(pl.scale.x), f32(pl.scale.y), f32(pl.scale.z)}
				for k in 0..<3 { le.put_f32(dst[4*k:], .Little, pos[k]) }
				for k in 0..<4 { le.put_f32(dst[12+4*k:], .Little, rot[k]) }
				for k in 0..<3 { le.put_f32(dst[28+4*k:], .Little, scl[k]) }
				le.put_u32(dst[40:], .Little, 0xffffffff)
				if grp.wear { dst[43] = pl.patina }
				le.put_u32(dst[44:], .Little, 0)
			}
			append(&extra_groups, rows)
			verts := make([]byte, len(grp.vertices))
			copy(verts, grp.vertices)
			if !grp.wear {
				for vi in 0..<nv { copy(verts[36*vi+32:36*vi+36], white[:]) }
			}
			idx_bytes := make([]byte, 4 * len(grp.indices))
			for idx, ii in grp.indices { le.put_u32(idx_bytes[4*ii:], .Little, idx) }
			q := batch(b, {grp.tex, archive.INSTANCE_GROUP + group_idx})
			extend(q, verts, idx_bytes, nil)
		} else {
			for pl in grp.placements {
				verts:=placed_vertices(grp,pl)
				defer delete(verts)
				if issue := append_model(b, grp.tex, verts, grp.indices); issue != "" { return issue }
			}
		}
	}
	b.room.groups = extra_groups[:]
	return ""
}

objects :: proc(b: ^Build) -> string {
	b.same_land = b.old.env.sky == b.index.sky && same_grids(b.next.fields,b.old.fields)
	b.posters = make([]u32,len(b.resources))
	images := make(map[string]u32)
	for i in b.index.prints {
		key := string(b.resources[i].poster)
		if key not_in images { images[key] = print.BASE+u32(len(images)) }
		b.posters[i] = images[key]
	}
	if err := models(b); err != "" { return err }
	if b.input.report { b.sources = make([]Record,len(b.resources)) }
	for &r,i in b.resources {
		b.at = i
		src := start(b,r.doc)
		if err := emit(b,&r,&src); err != "" { return err }
		if b.input.report { b.sources[i] = src }
	}
	if err := flush_model_instances(b); err != "" { return err }
	if b.saw_road { b.next.road_end = slice.clone(b.palette,b.durable) }
	return connect(b)
}
