// Generated from schemas/fmap.fschema by tools/mapgen.
package mapdata

Light_Type :: enum u8 { Omni, Spot, Directional, Rectangle, Tube, }
Light_Type_Names := [?]string{ "omni", "spot", "directional", "rectangle", "tube", }
Light :: struct {
	color: [4]f64,
	energy: f64,
	range: f64,
	light_type: Light_Type,
	emitter_width: f64,
	emitter_depth: f64,
	emitter_length: f64,
	spot_angle: f64,
	attenuation: f64,
	shadows: bool,
}

Light_Field :: enum u8 {
	color,
	energy,
	range,
	light_type,
	emitter_width,
	emitter_depth,
	emitter_length,
	spot_angle,
	attenuation,
	shadows,
}

light_field :: proc(l: Light, field: Light_Field) -> (string, Atom) {
	switch field {
	case .color: return "color", l.color
	case .energy: return "energy", l.energy
	case .range: return "range", l.range
	case .light_type: return "light_type", Light_Type_Names[l.light_type]
	case .emitter_width: return "emitter_width", l.emitter_width
	case .emitter_depth: return "emitter_depth", l.emitter_depth
	case .emitter_length: return "emitter_length", l.emitter_length
	case .spot_angle: return "spot_angle", l.spot_angle
	case .attenuation: return "attenuation", l.attenuation
	case .shadows: return "shadows", l.shadows
	}
	unreachable()
}

read_light :: proc(src: $T, $get: proc(s: T, key: string) -> Atom) -> (Light, string) {
	l := Light{
		color = {1,1,1,1},
		energy = 1.5,
		light_type = .Omni,
		spot_angle = 30,
		attenuation = 1,
		shadows = false,
	}
	if a := get(src, "color"); a != nil {
		v, ok := a.([4]f64)
		if !ok { return {}, "invalid color" }
		for x in v { if !finite(x) { return {}, "invalid color" } }
		l.color = v
	}
	if a := get(src, "energy"); a != nil {
		v, ok := number(a)
		if !ok || !finite(v) { return {}, "invalid energy" }
		l.energy = v
	}
	if a := get(src, "range"); a != nil {
		v, ok := number(a)
		if !ok || !finite(v) || v < 0.001 { return {}, "invalid range" }
		l.range = v
	}
	if a := get(src, "light_type"); a != nil {
		v, ok := a.(string)
		if !ok { return {}, "invalid light_type" }
		switch v {
		case "omni": l.light_type = .Omni
		case "spot": l.light_type = .Spot
		case "directional": l.light_type = .Directional
		case "rectangle": l.light_type = .Rectangle
		case "tube": l.light_type = .Tube
		case: return {}, "unknown light_type"
		}
	}
	if a := get(src, "emitter_width"); a != nil {
		v, ok := number(a)
		if !ok || !finite(v) || v < 0 { return {}, "invalid emitter_width" }
		l.emitter_width = v
	}
	if a := get(src, "emitter_depth"); a != nil {
		v, ok := number(a)
		if !ok || !finite(v) || v < 0 { return {}, "invalid emitter_depth" }
		l.emitter_depth = v
	}
	if a := get(src, "emitter_length"); a != nil {
		v, ok := number(a)
		if !ok || !finite(v) || v < 0 { return {}, "invalid emitter_length" }
		l.emitter_length = v
	}
	if a := get(src, "spot_angle"); a != nil {
		v, ok := number(a)
		if !ok || !finite(v) || v < 1 || v > 179 { return {}, "invalid spot_angle" }
		l.spot_angle = v
	}
	if a := get(src, "attenuation"); a != nil {
		v, ok := number(a)
		if !ok || !finite(v) || v < 0.01 { return {}, "invalid attenuation" }
		l.attenuation = v
	}
	if a := get(src, "shadows"); a != nil {
		v, ok := a.(bool)
		if !ok { return {}, "invalid shadows" }
		l.shadows = v
	}
	err := validate_light(&l)
	return l, err
}
