package material

import la "core:math/linalg"
import "../../core/kv3"
import "../source"

Point :: [3]f64
WHITE :: Point{1,1,1}

Resolver :: struct {
	handle: rawptr,
	get: proc(handle: rawptr, name, fallback: string) -> Finish,
}

resolve :: proc(r: Resolver, name: string, fallback := "") -> Finish {
	if name == "" || r.get == nil { return {tint=WHITE,scale=0.5} }
	return r.get(r.handle,name,fallback)
}

painted :: proc(f: Finish, tint: Point, brush := false) -> Finish {
	out := f
	out.tint = tint if brush && f.slot != 0 else f.tint*tint
	return out
}

tint :: proc(d: kv3.Document, fallback := WHITE, at := 0) -> Point {
	if i := kv3.get(d,at,"color"); i >= 0 && d[i].kind == .Color { return d[i].value.vector.xyz }
	return fallback
}

// Match the authored axes before applying overrides. A tiny difference
// between near-diagonal components keeps the X, Y, Z tie order.
FACES :: [6]string{"+x","+y","+z","-x","-y","-z"}
side :: proc(d: kv3.Document, n: Point) -> int {
	rot,_ := source.vector(d,"rot")
	axis := 0
	local: Point
	for &v,i in local {
		e: Point
		e[i] = 1
		v = la.dot(n,source.rotate(e,rot))
		if abs(v) > abs(local[axis])+1e-5 { axis = i }
	}
	return axis if local[axis] >= 0 else axis+3
}

face_material :: proc(d: kv3.Document, key: string) -> (string,int) {
	i := kv3.get(d,kv3.get(d,0,"faces"),key)
	if name,ok := kv3.as_string(d,i); ok { return name,i }
	if name,ok := kv3.as_string(d,kv3.get(d,i,"mat")); ok { return name,i }
	return kv3.text(d,0,"mat","concrete"),i
}

UV_Axes :: struct {
	has: bool,
	u, v: [4]f64,
}

face_axes :: proc(d: kv3.Document, at: int) -> UV_Axes {
	if at < 0 { return {} }
	ui := kv3.get(d, at, "u_axis")
	vi := kv3.get(d, at, "v_axis")
	if ui < 0 || vi < 0 || d[ui].kind != .Array || d[vi].kind != .Array || d[ui].count != 4 || d[vi].count != 4 {
		return {}
	}
	out := UV_Axes{has = true}
	idx := 0
	for c := ui + 1; c < d[ui].next && idx < 4; c = d[c].next {
		v, ok := kv3.as_number(d, c)
		if !ok { return {} }
		out.u[idx] = v
		idx += 1
	}
	if idx != 4 { return {} }
	idx = 0
	for c := vi + 1; c < d[vi].next && idx < 4; c = d[c].next {
		v, ok := kv3.as_number(d, c)
		if !ok { return {} }
		out.v[idx] = v
		idx += 1
	}
	if idx != 4 { return {} }
	return out
}

Faces :: struct {
	bound: [6]bool,
	base, finish: [6]Finish,
	uv: [6]UV_Axes,
}

lookup :: proc(cache: ^Faces, resolver: Resolver, d: kv3.Document, n: Point) -> (Finish,Point,Point) {
	k := side(d,n)
	if !cache.bound[k] {
		keys := FACES
		name,i := face_material(d,keys[k])
		f := resolve(resolver,name)
		cache.base[k] = f
		cache.finish[k] = painted(f,tint(d,tint(d),i),true)
		cache.uv[k] = face_axes(d, i)
		cache.bound[k] = true
	}
	return cache.finish[k],painted(cache.base[k],WHITE,true).tint,cache.base[k].tint
}

face_uv :: proc(cache: ^Faces, d: kv3.Document, n: Point) -> UV_Axes {
	k := side(d, n)
	return cache.uv[k]
}
