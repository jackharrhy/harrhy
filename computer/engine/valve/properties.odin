package valve

import "core:math"
import "core:slice"
import "core:strconv"
import "core:strings"
import "../../core/kv3"

Property :: struct { key, value: string }

@(private)
field :: proc(props: []Property,k: string, fallback := "") -> string {
	for p in props { if p.key == k { return p.value } }
	for p in props { if strings.equal_fold(p.key,k) { return p.value } }
	return fallback
}

@(private)
number :: proc(raw: string, fallback: f64) -> f64 {
	x,ok := strconv.parse_f64(strings.trim_space(raw))
	return x if ok && !math.is_nan(x) && !math.is_inf(x) else fallback
}

@(private)
number_field :: proc(props: []Property, k, alias: string, fallback: f64) -> f64 {
	return number(field(props,k),number(field(props,alias),fallback))
}

@(private)
flag :: proc(raw: string, fallback: bool) -> bool {
	switch strings.to_lower(strings.trim_space(raw)) {
	case "true","1": return true
	case "false","0": return false
	}
	return fallback
}

@(private)
vector :: proc(raw: string) -> (v: Point,ok: bool, extra: f64,has_extra: bool) {
	n := 0
	for s in strings.fields(raw) {
		x := number(s,math.inf_f64(1))
		if math.is_inf(x) { continue }
		if n == 3 { return v,true,x,true }
		v[n] = x
		n += 1
	}
	return v,n==3,0,false
}

@(private)
heading :: proc(props: []Property) -> f64 {
	v,ok,_,_ := vector(field(props,"angles"))
	return number(field(props,"angle"),v.y if ok else 0)
}

@(private)
orientation :: proc(props: []Property, fallback: Point) -> Point {
	v,ok,_,_ := vector(field(props,"angles",field(props,"mangle")))
	return {rounded(-v.x),yaw(v.y),rounded(v.z)} if ok else fallback
}

@(private)
parameters :: proc(b: ^kv3.Builder, props: []Property) {
	// File readers can return properties in arbitrary hash-table order.
	ordered := slice.clone(props)
	slice.sort_by(ordered,proc(a,b: Property)->bool { return a.key < b.key })
	at := -1
	for p in ordered {
		k := strings.to_lower(p.key)
		if strings.has_prefix(k,"_tb_") || strings.has_prefix(k,"hammerid") { continue }
		switch k {
		case "classname","origin","angle","angles","id": continue
		}
		if at < 0 { at = kv3.begin(b,"params",.Object) }
		raw := strings.trim_space(p.value)
		if strings.equal_fold(raw,"true") || strings.equal_fold(raw,"false") {
			kv3.put(b,p.key,.Bool,{integer=i64(flag(raw,false))})
		} else if v,ok := strconv.parse_i64(raw,10); ok {
			kv3.put(b,p.key,.Int,{integer=v})
		} else if x := number(raw,math.inf_f64(1)); !math.is_inf(x) {
			kv3.put(b,p.key,.Float,{vector={x,0,0,0}})
		} else { kv3.put_text(b,p.key,p.value) }
	}
	if at >= 0 { kv3.finish(b,at) }
}
