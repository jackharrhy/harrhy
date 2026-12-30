package ribbon

import le "core:encoding/endian"
import "core:math"
import la "core:math/linalg"
import "../mesh"

Point :: mesh.Point
UP :: Point{0,1,0}
Material :: enum int { Deck, Edge, Stripe, Curtain }

Probe :: struct {
	at: int,
	pos, normal: Point,
}

Block :: struct {
	origin, right, up, inward, lo, hi: Point,
	solid: bool,
}

// Emit bounded runs as we go. The owner resolves materials, samples
// lighting and assigns the final batch and palette slots.
Piece :: struct {
	material: Material,
	vertices, indices, contacts: int,
	field, projected_from: int,
	bytes: []byte,
	probes: []Probe,
	block: ^Block,
}

Sink :: struct {
	handle: rawptr,
	write: proc(handle: rawptr, piece: ^Piece) -> bool,
}

Section :: struct {
	p: [4]Point,
	dist: f64,
}

section :: proc(f: mesh.Frame, l,r,depth: f64) -> Section {
	a,b := f.pos+f.side*l, f.pos+f.side*r
	return {{a,b,b+f.up*(-depth),a+f.up*(-depth)}, f.dist}
}

put :: proc(dst: []byte, value: f64) {
	le.put_u32(dst, .Little, transmute(u32)f32(value))
}

unit :: proc(p: Point) -> Point {
	return p/max(math.sqrt(la.dot(p,p)),1e-7)
}

Error :: enum i32 { None, Path, Empty, Coordinate, Direction, Markings, Sink }

// The same sections drive triangle counts, physical query bounds and
// vertex lighting. The FE decoder expands at most 16 segments per run.
RUN :: 16
push :: proc(sink: Sink, spine: []mesh.Frame, mat: Material, l,r,depth: f64, solid,closed: bool) -> Error {
	flat := depth == 0
	edges := 1 if flat else 4
	sides := 2 if flat else 4
	for first := 0; first+1 < len(spine); first += RUN {
		last := min(first+RUN,len(spine)-1)
		start := !flat && !closed && first == 0
		end := !flat && !closed && last+1 == len(spine)
		n, caps := last-first, int(start)+int(end)
		flags := u32(solid)|u32(start)<<1|u32(end)<<2|u32(flat)<<3
		buf: [40+(RUN+1)*68]byte
		shades: [(RUN+1)*4]Probe
		le.put_u32(buf[:], .Little, u32(n))
		le.put_u32(buf[4:], .Little, flags)
		put(buf[8:],r-l)
		put(buf[12:],depth)
		at, count := 40, 0
		lo, hi := Point(math.inf_f64(1)), Point(math.inf_f64(-1))
		for f in spine[first:last+1] {
			s := section(f,l,r,depth)
			p := s.p
			for v in p[:sides] {
				for x,k in v {
					if !(abs(x) <= 1e10) { return .Coordinate }
					lo[k], hi[k] = min(lo[k],x), max(hi[k],x)
				}
				mesh.put_point(buf[at:],v)
				at += 12
			}
			put(buf[at:],s.dist)
			at += 4
			side := unit(p[1]-p[0])
			up := UP if flat else unit(p[0]-p[3])
			normals := [4]Point{up,side,-up,-side}
			for normal,j in normals[:edges] {
				mid := p[j]+(p[(j+1)%4]-p[j])*0.5
				shades[count] = {at,mid,normal}
				at += 4
				count += 1
			}
		}
		mesh.put_point(buf[16:],lo)
		mesh.put_point(buf[28:],hi)
		piece := Piece{
			material=mat, field=-1, vertices=(n+1)*2*edges+4*caps, indices=6*(n*edges+caps),
			contacts=2*(n*edges+caps) if solid else 0, bytes=buf[:at], probes=shades[:count],
		}
		if !sink.write(sink.handle,&piece) { return .Sink }
	}
	return .None
}

// A decorative strip may project across its width only when one field
// owns the whole footprint. Physical decks keep their rigid profile.
field_for :: proc(spine: []mesh.Frame, grids: []mesh.Grid, half: f64) -> int {
	lo, hi := cast([2]f32)(math.inf_f32(1)), cast([2]f32)(math.inf_f32(-1))
	for f in spine {
		ring := section(f,-half,half,0)
		for p in ring.p[:2] {
			for x,k in p.xz { lo[k], hi[k] = min(lo[k],f32(x)), max(hi[k],f32(x)) }
		}
	}
	field := -1
	for g,i in grids {
		if len(g.positions) < 4 { continue }
		a,b := g.positions[0].xz, g.positions[len(g.positions)-1].xz
		if lo.x>=b.x || hi.x<=a.x || lo.y>=b.y || hi.y<=a.y { continue }
		if field >= 0 || lo.x<a.x || lo.y<a.y || hi.x>b.x || hi.y>b.y { return -1 }
		field = i
	}
	return field
}

project :: proc(sink: Sink, spine: []mesh.Frame, field: int, grid: mesh.Grid, half,depth,lift: f64, closed: bool) -> Error {
	for first := 0; first+1<len(spine); first += RUN {
		last := min(first+RUN,len(spine)-1)
		buf: [24+(RUN+1)*20]byte
		le.put_u32(buf[:], .Little, u32(last-first))
		flags := u32(!closed && first==0)|u32(!closed && last+1==len(spine))<<1
		le.put_u32(buf[4:], .Little, flags)
		put(buf[8:],half*2)
		put(buf[12:],depth)
		put(buf[16:],lift)
		at := 24
		probe: [1]Probe
		for f,i in spine[first:last+1] {
			s := section(f,-half,half,depth)
			a,b := s.p[0],s.p[1]
			if i==0 { probe[0] = {20,a,UP} }
			for x in ([5]f64{a.x,a.z,b.x,b.z,s.dist}) {
				put(buf[at:],x)
				at += 4
			}
		}
		size,ok := mesh.drape(buf[:at],{grid=grid},{65536,196608,0})
		if !ok { return .Coordinate }
		piece := Piece{
			vertices=int(size.vertices), indices=int(size.indices),
			field=field, projected_from=(len(spine)-1)*8+4*int(!closed),
			bytes=buf[:at], probes=probe[:],
		}
		if !sink.write(sink.handle,&piece) { return .Sink }
	}
	return .None
}
