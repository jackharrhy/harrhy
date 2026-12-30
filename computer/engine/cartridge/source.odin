// Generate Odin from checked identifiers and numeric literals. Never
// splice arbitrary KV3 expressions or strings into a cartridge program.
package cartridge

import "core:fmt"
import "core:math"
import "core:strconv"
import "core:strings"
import "../../core/kv3"

Text :: strings.Builder

valid_name :: proc(s: string) -> bool {
	if len(s) == 0 || len(s) >= 32 { return false }
	for c in transmute([]byte)s {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

list :: proc(d: kv3.Document, key: string) -> []string {
	a := kv3.get(d,0,key)
	if a < 0 || d[a].kind != .Array { return nil }
	out := make([dynamic]string,0,d[a].count)
	for i := a+1; i < d[a].next; i = d[i].next {
		if s,ok := kv3.as_string(d,i); ok { append(&out,s) }
	}
	return out[:]
}

// Preserve the shortest round-tripping spelling in the embedded source.
// A decimal point distinguishes integral floats from untyped integers.
literal :: proc(out: ^Text, x: $T) where T == f32 || T == f64 {
	buf: [64]byte
	f := f64(x)
	if x != 0 && (abs(f) < 1e-4 || abs(f) >= 1e16) {
		s := strconv.write_float(buf[:],f,'e',-1,8*size_of(T),{})
		mantissa,_,exp := strings.partition(s,"e")
		strings.write_string(out,mantissa)
		strings.write_byte(out,'e')
		if exp[0] == '-' { strings.write_byte(out,'-') }
		strings.write_string(out,strings.trim_left(exp,"+-0"))
		return
	}
	when T == f64 {
		strings.write_string(out,kv3.decimal_text(buf[:],f,true))
	} else {
		prec := 1 if f == math.trunc(f) else -1
		strings.write_string(out,strconv.write_float(buf[:],f,'f',prec,32,{}))
	}
}

constant :: proc(out: ^Text, key: string, value: f32) {
	fmt.sbprintf(out,"%s :: f32(",key)
	literal(out,value)
	strings.write_string(out,")\n")
}

@(private)
move_value :: proc(out: ^Text, key: string, value: f64) -> string {
	if !(value > 0 && value <= 10000) { return fmt.aprintf("invalid player %s",key) }
	fmt.sbprintf(out,"MOVE_%s :: f32(",key)
	literal(out,value)
	strings.write_string(out,")\n")
	return ""
}

number :: proc(doc: kv3.Document, at: int, field: string, fallback := f64(0)) -> f64 {
	v,ok := kv3.as_number(doc,kv3.get(doc,at,field))
	return v if ok else fallback
}

movement :: proc(out: ^Text, doc: kv3.Document) -> string {
	h,m := kv3.get(doc,0,"hull"),kv3.get(doc,0,"movement")
	if h < 0 { return "missing hull" }
	if m < 0 { return "missing movement" }
	for pair in ([2][2]string{{"THROW","throw_impulse"},{"POUND","ground_pound_acceleration"}}) {
		if kv3.get(doc,m,pair.y) >= 0 {
			if err := move_value(out,pair.x,number(doc,m,pair.y)); err != "" { return err }
		}
	}
	speed := number(doc,m,"max_ground_speed",number(doc,m,"walk_speed"))
	crouch := number(doc,m,"crouch_speed_mult",number(doc,m,"crouch_speed")/speed)
	floor := number(doc,m,"floor_normal",0.7)
	if floor > 1 { return "floor_normal must be in (0,1]" }
	Field :: struct { key: string, value: f64 }
	values := [?]Field{
		{"FLOOR_NORMAL",floor},
		{"STAND",number(doc,h,"stand_height")},{"DUCK",number(doc,h,"duck_height")},
		{"EYE",number(doc,h,"eye_height")},{"RADIUS",number(doc,h,"radius")},{"STEP",number(doc,h,"step_height")},
		{"SPEED",speed},{"CROUCH",crouch},{"GRAVITY",number(doc,m,"gravity")},
		{"JUMP",number(doc,m,"jump_speed")},{"FRICTION",number(doc,m,"ground_friction")},
		{"STOP",number(doc,m,"stop_speed")},
		{"GROUND_ACCEL",number(doc,m,"ground_accelerate",number(doc,m,"ground_acceleration"))},
		{"AIR_ACCEL",number(doc,m,"air_accelerate",number(doc,m,"air_acceleration"))},
		{"WISH_CAP",number(doc,m,"air_max_wish_speed",number(doc,m,"air_wish_cap"))},
	}
	for field in values {
		if err := move_value(out,field.key,field.value); err != "" { return err }
	}
	return ""
}
