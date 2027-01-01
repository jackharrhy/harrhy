// The forward pass assigns one exact span per material. Contacts retain
// face order independently of the way vertices are grouped for drawing.
package world

import la "core:math/linalg"
import "core:slice"
import "../../core/kv3"
import "../csg"
import "../irradiance"
import "../lighting"
import "../material"
import "../mesh"
import "../props"
import "../solid"
import "../source"

Shading :: struct {
	jobs: []lighting.Job,
	colors: []lighting.Colors,
}
Section :: struct {
	tile: u32,
	chart: [2]int,
	frame: [4]mesh.Point, // sample origin, step U, step V, diffuse reflectance
	corners, normals: []mesh.Point,
	uncovered: []bool,
	vertices, indices, relays: []byte,
	samples: []lighting.Sample,
	has_uv: bool,
	u_axis, v_axis: [4]f64,
}
Surface :: struct {
	sections: []Section,
	contacts: []byte,
	shading: Shading,
	err: string,
}
@(private)
Allocation :: struct { tile: u32, vertices,indices: int }
@(private)
Polygon :: struct {
	diffuse: mesh.Point,
	face: mesh.Face,
	tint: mesh.Point,
	slot: int,
}
@(private)
Work :: struct {
	scene: ^lighting.Scene,
	cache: ^Shading,
	prior: []lighting.Colors,
	charts: bool,
}

@(private)
shade_jobs :: proc(handle: rawptr, first, end: int) {
	w := cast(^Work)handle
	if !w.charts {
		lighting.shade(w.scene,w.cache.jobs[first:end],w.prior,w.cache.colors[first:end])
		return
	}
	// Unswitched lightmaps use the spare lighting state for the moment.
	scene := irradiance.view(w.scene.off)
	for i in first..<end {
		job := &w.cache.jobs[i]
		if job.previous != 0 && !lighting.dirty(w.scene,&job.input) {
			w.cache.colors[i] = w.prior[job.previous-1]
			continue
		}
		dst,s := &w.cache.colors[i],job.input
		irradiance.illuminate(dst[0][8:],{s[0],s[1],s[2]},{s[3],s[4],s[5]},{s[6],s[7],s[8]},
		                      scene,u32(s[9]),dst[0][:8],emission=s[10],moment=dst[1][:4])
	}
}

SHADE_GRAIN :: 128

shade_surface :: proc(out: ^Surface, samples: []lighting.Sample, scene: ^lighting.Scene, prior: Shading,
                      dispatch: Dispatch) {
	if len(samples) == 0 { return }
	slots := make([]int,len(samples))
	jobs := make([]lighting.Job,len(samples))
	n := lighting.plan(samples,prior.jobs,jobs,slots)
	if n < 0 { out.err = "lighting sample index allocation failed"; return }
	out.shading = {jobs[:n],make([]lighting.Colors,n)}
	work := Work{scene,&out.shading,prior.colors,out.sections[0].chart.x != 0}
	parallel(dispatch,&work,n,SHADE_GRAIN,shade_jobs)
	at := 0
	for &s in out.sections {
		end := at+len(s.samples)
		if work.charts {
			for slot,i in slots[at:end] {
				result := &out.shading.colors[slot]
				copy(s.vertices[16*i:][:12],result[0][:])
				copy(s.vertices[16*i+12:][:4],result[1][:4])
			}
			at = end
			continue
		}
		if len(scene.on) > 0 { s.relays = make([]byte,12*len(s.samples)) }
		used := lighting.publish(s.vertices,s.relays,0,s.tile != 0,slots[at:end],out.shading.colors)
		s.relays = s.relays[:used]
		at = end
	}
}

@(private)
allocate_sections :: proc(out: ^Surface, plan: []Allocation, samples: []lighting.Sample) {
	out.sections = make([]Section,len(plan))
	at := 0
	for a,i in plan {
		out.sections[i] = {
			tile = a.tile, vertices = make([]byte,36*a.vertices), indices = make([]byte,4*a.indices),
			samples = samples[at:at+a.vertices],
		}
		at += a.vertices
	}
}

@(private)
emit_faces :: proc(out: ^Surface, faces: []Polygon, stamps: []f64, light: irradiance.View) {
	used := make([]mesh.Counts,len(out.sections))
	at := 0
	for &p in faces {
		s,n := &out.sections[p.slot],&used[p.slot]
		if len(stamps) != 0 { copy(stamps[12:15],p.tint[:]) }
		dst := mesh.Buffers{
			vertices = s.vertices[36*n.vertices:], indices = s.indices[4*n.indices:],
			contacts = out.contacts[at:], samples = s.samples[n.vertices:],
		}
		count := mesh.face(p.face,light,n.vertices,dst)
		n.vertices += count.vertices
		n.indices += count.indices
		if len(out.contacts) > 0 { at += int(count.faces)*48 }
	}
	out.contacts = out.contacts[:at]
}

surface :: proc(d: kv3.Document, cells: []f64, resolver: material.Resolver, scene: ^lighting.Scene,
                prior: Shading, dispatch: Dispatch, room_enclosed := false) -> (out: Surface) {
	if len(cells) == 0 { return }
	visible,normals := solid.skin(d,cells)
	emission := clamp(source.number(d,"emission",0),0,255)
	stamps: []f64
	if a := kv3.get(d,0,"vpaint"); a >= 0 && d[a].kind == .Array {
		stamps = make([]f64,15+7*d[a].count)
		stamps = stamps[:lighting.paint(d,stamps)]
	}
	light := irradiance.view(scene.off)
	bindings: material.Faces
	override := kv3.get(d,0,"faces") >= 0
	plan: [dynamic]Allocation
	faces: [dynamic]Polygon
	total,contacts := 0,0
	for rest := visible; len(rest) > 0; {
		for sides := csg.next(&rest)[7:]; len(sides) > 0; {
			f := csg.next(&sides)
			p := slice.reinterpret([]mesh.Point,f[5:])
			n := mesh.Point{f[1],f[2],f[3]}
			corners: []mesh.Point
			direction := n
			if len(normals) > 0 {
				corners,normals = normals[:len(p)],normals[len(p):]
				if override {
					sum: mesh.Point
					for v in corners { sum += v }
					if la.dot(sum,sum) > 1e-12 { direction = props.unit(sum) }
				}
			}
			paint,tint,coat := material.lookup(&bindings,resolver,d,direction)
			uv_ax := material.face_uv(&bindings,d,direction)
			slot := 0
			for slot < len(plan) && plan[slot].tile != paint.tile { slot += 1 }
			if slot == len(plan) { append(&plan,Allocation{tile=paint.tile}) }
			input := mesh.Face{points=p,normal=n,corners=corners,paint=paint.tint,slot=paint.slot,emission=emission,
			                   stamps=stamps,scale=-paint.scale if paint.tile != 0 else paint.scale,
			                   has_uv=uv_ax.has,u_axis=uv_ax.u,v_axis=uv_ax.v}
			contacts += max(0, len(p)-2)
			diffuse: mesh.Point
			for value,k in coat {
				diffuse[k] = (1-paint.metallic)*irradiance.linear(clamp(value,0,1))*irradiance.linear(clamp(paint.tint[k],0,1))
			}
			append(&faces,Polygon{diffuse,input,tint,slot})
		}
	}
	// A chart also carries the brush and the local plane used by the editor.
	// Room enclosure opts fixed walls into charts. Only the brush's own
	// interior point can justify dropping faces hidden from that point.
	eye,has_eye := source.vector(d,"interior")
	charted := room_enclosed || has_eye || kv3.get(d,0,"luxel") >= 0 || kv3.get(d,0,"finish_graphs") >= 0
	all_projected := len(faces) > 0
	for poly in faces {
		if poly.face.slot == 0 { all_projected = false; break }
	}
	if all_projected && charted &&
	   len(stamps)==0 && len(scene.on)==0 && source.flag(d,"solid",true) {
		step := source.number(d,"luxel",light.spacing)
		if !(step > 0) { out.err = "luxel spacing must be positive"; return }
		out.contacts = make([]byte,contacts*48)
		at := 0
		for poly in faces {
			at += mesh.collide(out.contacts[at:],poly.face.points,poly.face.normal)
		}
		out.contacts = out.contacts[:at]
		bake_charts(&out,faces[:],plan[:],eye,has_eye,solid.smooth_limit(d),step,scene,prior,dispatch)
		return
	}
	for &poly in faces {
		count := mesh.face(poly.face,light,0)
		plan[poly.slot].vertices += int(count.vertices)
		plan[poly.slot].indices += int(count.indices)
		total += int(count.vertices)
	}
	if source.flag(d,"solid",true) { out.contacts = make([]byte,contacts*48) }
	samples := make([]lighting.Sample,total)
	allocate_sections(&out,plan[:],samples)
	emit_faces(&out,faces[:],stamps,light)
	shade_surface(&out,samples,scene,prior,dispatch)
	return
}

// An unchanged receiver has a one-to-one correspondence between the old
// samples and vertices. Return no storage when the visible bytes are equal.
update_receiver :: proc(e: ^Exposure, samples: []lighting.Sample, vertices: []byte, projected: bool) -> []byte {
	patches := make([]lighting.Patch,len(samples))
	n := lighting.diff(&e.scene,samples,e.before,e.after,e.compare,vertices,projected,patches)
	if n == 0 { return nil }
	next := slice.clone(vertices)
	for &p in patches[:n] {
		bytes := p.data[0 if projected else 8:]
		copy(next[p.end-len(bytes):p.end],bytes)
	}
	return next
}

// Convex CSG fragments on a plane share the same projection. A moving
// hole changes coverage, not the UV frame of the surrounding wall.
@(private)
Chart :: struct {
	diffuse: mesh.Point,
	face: mesh.Face,
	tile: u32,
	polygons: [dynamic][]mesh.Point,
	sources: [dynamic]mesh.Face,
}

@(private)
hidden :: proc(f: mesh.Face, eye: mesh.Point, faces: []Polygon) -> bool {
	if la.dot(eye-f.points[0],f.normal)>1e-6 { return false }
	// Only suppress supporting planes of the outside hull. Recesses
	// and jambs may be viewed from either side of the witness.
	for poly in faces {
		for p in poly.face.points {
			if la.dot(p-f.points[0],f.normal)>1e-6 { return false }
		}
	}
	return true
}

// Clipped corners and lightmap samples use the same triangle fan as the
// source face. Preserve intentional creases when charts share a plane.
chart_normal :: proc(f: mesh.Face, p: mesh.Point) -> mesh.Point {
    if len(f.corners)!=len(f.points) || len(f.points)<3 { return f.normal }
    d:=p-f.points[0]
    for k in 2..<len(f.points) {
        u,v:=f.points[k-1]-f.points[0],f.points[k]-f.points[0]
        den:=la.dot(la.cross(u,v),f.normal)
        if abs(den)<1e-15 { continue }
        a:=la.dot(la.cross(d,v),f.normal)/den
        b:=la.dot(la.cross(u,d),f.normal)/den
        if min(a,b,1-a-b)< -1e-6 { continue }
        blended:=f.corners[0]*(1-a-b)+f.corners[k-1]*a+f.corners[k]*b
        if la.dot(blended,blended)>1e-14 { return props.unit(blended) }
    }
    return f.normal
}

@(private)
project_chart :: proc(s: ^Section, c: ^Chart, step: f64) {
	n := c.face.normal
	axis := 0
	for x,k in n { if abs(x)<abs(n[axis]) { axis = k } }
	axes := props.Axes
	u := props.unit(la.cross(axes[axis],n))
	v := la.cross(n,u)
	a := c.face.points[0]
	lo,hi: [2]f64
	points,indices := 0,0
	for poly in c.polygons {
		for p in poly {
			q := [2]f64{la.dot(p-a,u),la.dot(p-a,v)}
			for x,k in q { lo[k],hi[k] = min(lo[k],x),max(hi[k],x) }
		}
		points += len(poly)
		indices += 3*(len(poly)-2)
	}
	origin := a+u*lo.x+v*lo.y
	size := hi-lo
	if size.y > size.x {
		origin += u*size.x
		u,v = v,-u
		size = size.yx
	}
	w,h := 1+irradiance.segments(size.x,step),1+irradiance.segments(size.y,step)
	s.chart,s.tile = {w,h},c.tile
	s.has_uv,s.u_axis,s.v_axis = c.face.has_uv,c.face.u_axis,c.face.v_axis
	// Texture reflectance is applied from the packed sheet at upload.
	s.frame = {origin,u*(size.x/f64(w-1)),v*(size.y/f64(h-1)),c.diffuse}
	s.corners = make([]mesh.Point,points)
	s.indices = make([]byte,4*indices)
	first,at := 0,0
	s.normals = make([]mesh.Point,points)
	for p,j in c.polygons {
		copy(s.corners[first:],p)
		for point,k in p { s.normals[first+k]=chart_normal(c.sources[j],point) }
		for i in 2..<len(p) {
			flip := la.dot(la.cross(p[i-1]-p[0],p[i]-p[0]),n)<0
			mesh.triangle(s.indices[at:],u32(first),u32(first+i-1),u32(first+i),flip)
			at += 12
		}
		first += len(p)
	}
}

// Dilation takes radiance from the nearest valid point. Uncovered
// samples do not act as emitters in the indirect pass.
@(private)
receiver :: proc(c: ^Chart, p: mesh.Point) -> (mesh.Point,mesh.Point,bool) {
	closest:=0
	best := c.polygons[0][0]
	distance := la.dot(best-p,best-p)
	for poly,j in c.polygons {
		positive,negative := false,false
		a := poly[len(poly)-1]
		for b in poly {
			edge := b-a
			side := la.dot(la.cross(edge,p-a),c.face.normal)
			positive ||= side > 1e-9
			negative ||= side < -1e-9
			q := a+edge*clamp(la.dot(p-a,edge)/max(1e-24,la.dot(edge,edge)),0,1)
			d := la.dot(q-p,q-p)
			if d<distance { best,distance,closest = q,d,j }
			a = b
		}
		if !(positive && negative) { return p,chart_normal(c.sources[j],p),true }
	}
	return best,chart_normal(c.sources[closest],best),false
}

// Boolean subtraction emits several closed convex cells. Opposite
// coplanar caps between neighbours may overlap only partially. Keep
// those caps in collision, but never turn them into radiosity emitters.
@(private)
exposed :: proc(f: mesh.Face, faces: []Polygon) -> [][]mesh.Point {
	parts := make([][]mesh.Point,1); parts[0] = f.points
	for other in faces {
		g := other.face
		if la.dot(f.normal,g.normal)> -1+1e-12 ||
		   abs(la.dot(g.points[0]-f.points[0],f.normal))>csg.EPS { continue }
		center: mesh.Point
		for p in g.points { center += p }
		center /= f64(len(g.points))
		outside: [dynamic][]mesh.Point
		for part in parts {
			remainder := part
			a := g.points[len(g.points)-1]
			for b in g.points {
				axis := la.cross(b-a,g.normal)
				if la.dot(axis,axis)<1e-20 { a = b; continue }
				n := props.unit(axis)
				if la.dot(n,center-a)>0 { n = -n }
				plane := csg.Plane{n.x,n.y,n.z,la.dot(n,a)}
				sides: u32
				inside := make([]mesh.Point,len(remainder)+1)
				count := csg.polygon(remainder,plane,inside,&sides)
				if sides&2!=0 {
					piece := make([]mesh.Point,len(remainder)+1)
					back: u32
					nv := csg.polygon(remainder,-plane,piece,&back)
					if nv>=3 { append(&outside,piece[:nv]) }
				}
				if count<3 || sides&1==0 { break }
				remainder = inside[:count]
				a = b
			}
		}
		parts = outside[:]
		if len(parts)==0 { break }
	}
	return parts
}

// Closed subtraction cells include internal caps. Only faces left after
// clipping share a shading normal. Use the same skin for light and geometry.
@(private)
smooth_charts :: proc(charts: []Chart, limit: f64) {
	if limit > 1 || len(charts)<2 { return }
	words := 7
	for c in charts { for p in c.polygons { words += 5+3*len(p) } }
	data := make([]f64,words)
	defer delete(data)
	data[0] = f64(words)
	at := 7
	for c in charts {
		for p in c.polygons {
			data[at] = f64(5+3*len(p))
			for x,k in c.face.normal { data[at+1+k]=x }
			at += 5
			at += copy(data[at:],slice.reinterpret([]f64,p))
		}
	}
	work := make([]f64,3*words)
	count := csg.smooth(data,limit,work)
	assert(count>=0)
	normals := slice.reinterpret([]mesh.Point,work[:count])
	for &c in charts {
		for p,i in c.polygons {
			c.sources[i].points = p
			c.sources[i].corners = normals[:len(p)]
			normals = normals[len(p):]
		}
	}
}

@(private)
bake_charts :: proc(out: ^Surface, faces: []Polygon, plan: []Allocation, eye: mesh.Point, enclosed: bool,
                    limit,step: f64, scene: ^lighting.Scene, prior: Shading, dispatch: Dispatch) {
	charts: [dynamic]Chart
	for poly in faces {
		f,tile := poly.face,plan[poly.slot].tile
		if enclosed && hidden(f,eye,faces) { continue }
		parts := exposed(f,faces)
		if len(parts)==0 { continue }
		j := 0
		for j<len(charts) {
			c := &charts[j]
			if c.tile==tile && c.face.slot==f.slot && c.face.paint==f.paint &&
			   c.face.has_uv==f.has_uv && (!f.has_uv || (c.face.u_axis==f.u_axis && c.face.v_axis==f.v_axis)) &&
			   la.dot(c.face.normal,f.normal)>1-1e-12 &&
			   abs(la.dot(c.face.points[0]-f.points[0],f.normal))<1e-7 { break }
			j += 1
		}
		if j==len(charts) { append(&charts,Chart{face=f,tile=tile,diffuse=poly.diffuse}) }
		append(&charts[j].polygons,..parts)
		for _ in parts { append(&charts[j].sources,f) }
	}
	smooth_charts(charts[:],limit)
	out.sections = make([]Section,len(charts))
	total := 0
	for &s,i in out.sections {
		project_chart(&s,&charts[i],step)
		total += s.chart.x*s.chart.y
	}
	samples := make([]lighting.Sample,total)
	at := 0
	for &s,j in out.sections {
		c := &charts[j]
		paint := c.face.paint
		w,h := s.chart.x,s.chart.y
		s.samples = samples[at:at+w*h]
		s.vertices = make([]byte,16*w*h)
		s.uncovered = make([]bool,w*h)
		for &sample,i in s.samples {
			p,n,inside := receiver(c,s.frame[0]+s.frame[1]*f64(i%w)+s.frame[2]*f64(i/w))
			s.uncovered[i] = !inside
			sample = {p.x,p.y,p.z,n.x,n.y,n.z,paint.x,paint.y,paint.z,f64(c.face.slot),c.face.emission}
		}
		at += w*h
	}
	shade_surface(out,samples,scene,prior,dispatch)
}

// Projected materials store their binding beside irradiance. The incoming
// light and directional moment are independent of the receiving finish.
repaint_charts :: proc(old:Surface,d:kv3.Document,resolver:material.Resolver) -> (Surface,bool) {
    if len(old.sections)==0 || old.sections[0].chart.x==0 { return {},false }
    cache:material.Faces
    paint,_,coat:=material.lookup(&cache,resolver,d,{0,1,0})
    if paint.slot==0 { return {},false }
    data:=old
    data.sections=slice.clone(old.sections)
    for &s in data.sections {
        s.tile=paint.tile
        for value,k in coat {
            s.frame[3][k]=(1-paint.metallic)*irradiance.linear(clamp(value,0,1))*irradiance.linear(clamp(paint.tint[k],0,1))
        }
        s.vertices=slice.clone(s.vertices)
        for i:=0; i<len(s.vertices); i+=16 { irradiance.repaint(s.vertices[i:],paint.tint,paint.slot) }
    }
    data.shading.jobs=slice.clone(old.shading.jobs)
    data.shading.colors=slice.clone(old.shading.colors)
    for &job,i in data.shading.jobs {
        for value,k in paint.tint { job.input[6+k]=value }
        job.input[9]=f64(paint.slot)
        irradiance.repaint(data.shading.colors[i][0][:],paint.tint,paint.slot)
    }
    return data,true
}
