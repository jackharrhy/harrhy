// Clip a road in the source triangle's barycentric coordinates. UVs
// survive splits at cell boundaries and the last row of a closed path.
package mesh

import le "core:encoding/endian"
import la "core:math/linalg"
import "../csg"

DRAPE_HEADER :: 24
DRAPE_ROW :: 20

// The baker owns typed grid vertices. The cartridge has packed axes
// and unaligned height samples. Both describe the same lattice.
Field :: struct {
	grid: Grid,
	x, z, samples: []byte,
	stride: int,
}

@(private)
axis_value :: proc(g: Field, z: bool, i: int) -> f64 {
	if len(g.grid.positions) > 0 {
		if z { return f64(g.grid.positions[i*int(g.grid.cols)].z) }
		return f64(g.grid.positions[i].x)
	}
	a := g.z if z else g.x
	return number(a[4*i:])
}

@(private)
cell :: proc(g: Field, z: bool, n: int, p: f64) -> int {
	a,b := 0,n
	for b-a > 1 {
		m := (a+b)/2
		if axis_value(g,z,m) <= p { a = m } else { b = m }
	}
	return a
}

@(private)
Key :: struct {
	x,z,u,v: f32,
	face,id: u32,
}

@(private)
Projection :: struct {
	cache: [128]Key,
	vertices,indices: []byte,
	count,limit: Counts,
}

@(private)
Strip :: struct {
	x,z,u,v: Point,
	edges,section: u32,
	tint: []byte,
	depth,lift: f64,
}

@(private)
word :: proc(src: []byte) -> u32 {
	v,_ := le.get_u32(src,.Little)
	return v
}

// Cache collisions only lose reuse. A seam or a hard corner keeps both
// vertices. The count pass uses exactly the same keys as the upload.
@(private)
vertex :: proc(out: ^Projection, t: ^Strip, face: u32, w,height,n: Point, depth: f64, wall: bool = false) -> (u32,bool) {
	x,z := f32(la.dot(w,t.x)),f32(la.dot(w,t.z))
	u,v := f32(la.dot(w,t.u)+(depth*0.25 if wall else 0)),f32(la.dot(w,t.v))
	hash := transmute(u32)x*2654435761+transmute(u32)z*2246822519+face*3266489917
	k := &out.cache[hash>>25]
	if k.id != 0 && k.x == x && k.z == z && k.u == u && k.v == v && k.face == face { return k.id-1,true }
	id := out.count.vertices
	if id >= out.limit.vertices { return 0,false }
	out.count.vertices += 1
	k^ = {x,z,u,v,face,id+1}
	if len(out.vertices) > 0 {
		dst := out.vertices[36*id:][:36]
		put_float(dst,x)
		put_float(dst[4:],f32(la.dot(w,height)-depth))
		put_float(dst[8:],z)
		ground_normal(dst[12:24],([3]f32)(n),word(t.tint[4:]))
		put_float(dst[24:],u)
		put_float(dst[28:],v)
		copy(dst[32:],t.tint[:4])
	}
	return id,true
}

@(private)
index :: proc(out: ^Projection, a,b,c: u32) -> bool {
	if a == b || b == c || a == c { return true }
	if out.limit.indices-out.count.indices < 3 { return false }
	if len(out.indices) > 0 { triangle(out.indices[4*out.count.indices:],a,b,c) }
	out.count.indices += 3
	return true
}

@(private)
piece :: proc(out: ^Projection, t: ^Strip, u,v: Point, h: [4]f64, dx,dz: f64, upper: bool) -> bool {
	banks: [2][8]Point
	banks[0] = {0={1,0,0},1={0,1,0},2={0,0,1}}
	src := banks[0][:3]
	s,r := u,v
	if !upper { s,r = r,s }
	ignored: u32
	for n,i in ([3]Point{-s,r-1,s-r}) {
		dst := banks[1-i%2][:]
		count := csg.polygon(src,{n.x,n.y,n.z,0},dst,&ignored)
		if count < 0 { return false }
		if count < 3 { return true }
		src = dst[:count]
	}
	area: f64
	for w,i in src {
		q := src[(i+1)%len(src)]
		area += w.x*q.y-w.y*q.x
	}
	if abs(area) < 1e-12 { return true }
	height,normal: Point
	if len(out.vertices) > 0 {
		du := h[3]-h[2] if upper else h[1]-h[0]
		dv := h[2]-h[0] if upper else h[3]-h[1]
		normal = {-du/dx,1,-dv/dz}
		normal /= la.length(normal)
		height = (h[0]+t.lift)+du*u+dv*v
	}
	// Buried undersides can be omitted. Preserve the full edge depth.
	for j in 0..<(1 if t.lift < t.depth else 2) {
		id: [8]u32
		for w,i in src {
			id[i] = vertex(out,t,u32(j),w,height,normal,f64(j)*t.depth) or_return
			if i >= 2 && !index(out,id[0],id[i-1+j],id[i-j]) { return false }
		}
		normal = -normal
	}
	for w,i in src {
		q := src[(i+1)%len(src)]
		for edge in 0..<3 {
			if t.edges&(1<<uint(edge)) == 0 || w[edge] != 0 || q[edge] != 0 { continue }
			n := Point{la.dot(w,t.z)-la.dot(q,t.z),0,la.dot(q,t.x)-la.dot(w,t.x)}
			length := la.length(n)
			if length < 1e-9 { break }
			n /= length
			side := 2+6*t.section+2*u32(edge)
			id: [4]u32
			for j in 0..<4 {
				p := q if j&1 != 0 else w
				id[j] = vertex(out,t,side+u32(j/2),p,height,n,f64(j/2)*t.depth,true) or_return
			}
			if !index(out,id[0],id[3],id[1]) || !index(out,id[0],id[2],id[3]) { return false }
			break
		}
	}
	return true
}

@(private)
project :: proc(out: ^Projection, t: ^Strip, g: Field, nx,nz: int) -> bool {
	area := (t.z.y-t.z.x)*(t.x.z-t.x.x)-(t.x.y-t.x.x)*(t.z.z-t.z.x)
	if abs(area) < 1e-10 { return true }
	if area < 0 {
		// A tight turn can invert one triangle of a section.
		for attr in ([4]^Point{&t.x,&t.z,&t.u,&t.v}) { attr.y,attr.z = attr.z,attr.y }
		t.edges = (t.edges&1)|((t.edges&2)<<1)|((t.edges&4)>>1)
	}
	lx,hx := min(t.x.x,t.x.y,t.x.z),max(t.x.x,t.x.y,t.x.z)
	lz,hz := min(t.z.x,t.z.y,t.z.z),max(t.z.x,t.z.y,t.z.z)
	if lx < axis_value(g,false,0) || hx > axis_value(g,false,nx) ||
	   lz < axis_value(g,true,0) || hz > axis_value(g,true,nz) { return false }
	x0,x1 := cell(g,false,nx,lx),cell(g,false,nx,hx)
	z0,z1 := cell(g,true,nz,lz),cell(g,true,nz,hz)
	for z in z0..=z1 {
		b := axis_value(g,true,z)
		dz := axis_value(g,true,z+1)-b
		for x in x0..=x1 {
			a := axis_value(g,false,x)
			dx := axis_value(g,false,x+1)-a
			u,v := (t.x-a)/dx,(t.z-b)/dz
			h: [4]f64
			if len(out.vertices) > 0 {
				at := z*(nx+1)+x
				for d,i in ([4]int{0,1,nx+1,nx+2}) { h[i] = number(g.samples[g.stride*(at+d):]) }
			}
			if !piece(out,t,u,v,h,dx,dz,false) || !piece(out,t,u,v,h,dx,dz,true) { return false }
		}
	}
	return true
}

drape :: proc(src: []byte, field: Field, limit: Counts, palette: []byte = nil, body: []byte = nil) -> (Counts,bool) {
	nx,nz := len(field.x)/4-1,len(field.z)/4-1
	if len(field.grid.positions) > 0 {
		nx,nz = int(field.grid.cols)-1,int(field.grid.rows)-1
		if (nx+1)*(nz+1) != len(field.grid.positions) { return {},false }
	}
	if len(src) == 0 || nx < 1 || nz < 1 || nx > 1024 || nz > 1024 { return {},false }
	out := Projection{limit=limit}
	if len(body) > 0 {
		if len(palette) < 4 || field.stride < 4 || len(field.samples)/field.stride < (nx+1)*(nz+1) ||
		   u64(limit.vertices)*36+u64(limit.indices)*4 > u64(len(body)) { return {},false }
		out.vertices,out.indices = body[:36*limit.vertices],body[36*limit.vertices:]
	}
	corners := [2][3]int{{3,1,2},{3,0,1}}
	for p := src; len(p) > 0; {
		if len(p) < DRAPE_HEADER { return {},false }
		count,flags,width := int(word(p)),word(p[4:]),number(p[8:])
		t := Strip{depth=number(p[12:]),lift=number(p[16:])}
		if count < 1 || count > 16 || count >= (len(p)-DRAPE_HEADER)/DRAPE_ROW || flags > 3 ||
		   !(width > 0 && width <= 1e10 && t.depth > 0 && t.depth <= 1e10 && abs(t.lift) <= 1e10) { return {},false }
		if len(palette) > 0 {
			id := word(p[20:])
			if len(palette) < 4 || id >= word(palette) || id >= u32((len(palette)-4)/8) { return {},false }
			t.tint = palette[4+8*id:][:8]
		}
		for &k in out.cache { k.id = 0 }
		p = p[DRAPE_HEADER:]
		for i in 0..<count {
			for tri,j in corners {
				t.section = u32(2*i+j)
				if j == 1 {
					t.edges = 4 | u32(i == 0 && flags&1 != 0)
				} else {
					t.edges = 1 | (u32(i+1 == count && flags&2 != 0)<<1)
				}
				for c,k in tri {
					row := p[DRAPE_ROW*(i+int(c >= 2)):]
					right := c == 1 || c == 2
					t.x[k],t.z[k] = number(row[8*int(right):]),number(row[8*int(right)+4:])
					t.u[k],t.v[k] = width*0.25 if right else 0,number(row[16:])*0.25
					if !(abs(t.x[k]) <= 1e10 && abs(t.z[k]) <= 1e10 && t.v[k] >= 0 && t.v[k] <= 1e10) { return {},false }
				}
				if !project(&out,&t,field,nx,nz) { return {},false }
			}
		}
		p = p[DRAPE_ROW*(count+1):]
	}
	return out.count,true
}
