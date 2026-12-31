// Generated from schemas/fmap.fschema by tools/mapgen.
package mapdata

Patch :: struct {
	id: string,
	from_brush: i64,
	to_brush: i64,
	inlet: i64,
	tap: i64,
	level: i64,
	master: i64,
}

Patch_Field :: enum u8 {
	id,
	from_brush,
	to_brush,
	inlet,
	tap,
	level,
	master,
}

patch_field :: proc(l: Patch, field: Patch_Field) -> (string, Atom) {
	switch field {
	case .id: return "id", l.id
	case .from_brush: return "from_brush", l.from_brush
	case .to_brush: return "to_brush", l.to_brush
	case .inlet: return "inlet", l.inlet
	case .tap: return "tap", l.tap
	case .level: return "level", l.level
	case .master: return "master", l.master
	}
	unreachable()
}

read_patch :: proc(src: $T, $get: proc(s: T, key: string) -> Atom) -> (Patch, string) {
	l := Patch{
		tap = 0,
		level = -1,
		master = -1,
	}
	if a := get(src, "id"); a != nil {
		v, ok := a.(string)
		if !ok { return {}, "invalid id" }
		l.id = v
	} else { return {}, "missing id" }
	if a := get(src, "from_brush"); a != nil {
		v, ok := a.(i64)
		if !ok { return {}, "invalid from_brush" }
		l.from_brush = v
	} else { return {}, "missing from_brush" }
	if a := get(src, "to_brush"); a != nil {
		v, ok := a.(i64)
		if !ok { return {}, "invalid to_brush" }
		l.to_brush = v
	} else { return {}, "missing to_brush" }
	if a := get(src, "inlet"); a != nil {
		v, ok := a.(i64)
		if !ok || v < 0 || v > 4 { return {}, "invalid inlet" }
		l.inlet = v
	} else { return {}, "missing inlet" }
	if a := get(src, "tap"); a != nil {
		v, ok := a.(i64)
		if !ok || v < 0 || v > 4 { return {}, "invalid tap" }
		l.tap = v
	}
	if a := get(src, "level"); a != nil {
		v, ok := a.(i64)
		if !ok || v < -1 || v > 127 { return {}, "invalid level" }
		l.level = v
	}
	if a := get(src, "master"); a != nil {
		v, ok := a.(i64)
		if !ok || v < -1 || v > 127 { return {}, "invalid master" }
		l.master = v
	}
	err := validate_patch(&l)
	return l, err
}
