package lighting

import "core:math"
import "core:strings"
import "../../core/kv3"
import "../source"
import "../irradiance"

Point :: irradiance.Point
Light :: irradiance.Light
Bounds :: [2]Point

Fog :: struct {
	color: Point,
	density, start, end, max_opacity, height_falloff: f64,
}

Sky :: struct {
	bands: [4]Point,
	curve, energy: f64,
	disc, panorama: bool,
    rotation: f64,
	ambient: [3]Point,
	sun: Light,
	contact: bool,
    bounce, light_spacing: f64,
	fog: Fog,
}

number :: source.number
flag :: source.flag

color :: proc(d: kv3.Document, key: string, fallback: Point) -> Point {
	i := kv3.get(d, 0, key)
	c := fallback
	if i >= 0 && d[i].kind == .Color { copy(c[:], d[i].value.vector[:3]) }
	for &x in c {
		x = max(x, 0)/12.92 if x <= 0.04045 else math.pow((x+0.055)/1.055, 2.4)
	}
	return c
}

point :: proc(d: kv3.Document, key: string) -> (Point, bool) {
	return source.point(d, kv3.get(d, 0, key))
}

bounds :: proc(d: kv3.Document) -> (Point, Point, bool) {
	lo, a := point(d, "min")
	hi, b := point(d, "max")
	return lo, hi, a && b && lo.x < hi.x && lo.y < hi.y && lo.z < hi.z
}

lamp :: proc(d: kv3.Document) -> (Light, bool) {
	kind := kv3.text(d, 0, "light_type")
	spot := strings.equal_fold(kind, "spot")
	sun := strings.equal_fold(kind, "directional")
	l: Light
	if !sun {
		ok: bool
		l.pos, ok = point(d, "pos")
		if !ok {
			lo, hi, valid := bounds(d)
			if !valid { return {}, false }
			l.pos = lo+(hi-lo)*0.5
		}
		l.range = max(0.001, number(d, "range", 12 if spot else 18))
	}
	l.rgb = color(d, "color", {1,1,1})
	l.energy = number(d, "energy", 1.5)
	rot, _ := point(d, "rot")
	l.axis = source.rotate({0,0,1}, rot)
	l.cone = -2
	if spot { l.cone = math.cos(clamp(number(d, "spot_angle", 30), 1, 179)*(math.PI/180)) }
	l.decay = max(0.01, number(d, "attenuation", 1))
	l.shadows = flag(d, "shadows", false)
	return l, true
}

// Resolve the active background source without mutating either input.
settings :: proc(defaults, local: kv3.Document) -> kv3.Document {
	procedural := flag(local, "procedural", false)
	replace_shader := procedural || kv3.get(local, 0, "panorama") >= 0
	replace_color := replace_shader || kv3.get(local, 0, "shader") >= 0
	b: kv3.Builder
	root := kv3.begin(&b, "", .Object)
	inputs := [2]kv3.Document{defaults,local}
	for d, index in inputs {
		if len(d) == 0 || d[0].kind != .Object { continue }
		for i := 1; i < d[0].next; i = d[i].next {
			key := d[i].key
			if index == 0 {
				if (key == "background_color" && replace_color) || (key == "shader" && replace_shader) ||
				   (key == "panorama" && procedural) { continue }
			}
			kv3.put_tree(&b, key, d, i)
		}
	}
	kv3.finish(&b, root)
	return b.nodes[:]
}

Preset :: struct {
	yaw, pitch, energy: f64,
	sun: Point,
	ambient: f64,
	bands: [4]Point,
}

preset :: proc(name: string) -> Preset {
	s := strings.trim_space(name)
	switch {
	case strings.equal_fold(s, "coastal_clear"):
		return {36,34,1.38, {1,0.97,0.91}, 0.58,
		        {{0.14,0.36,0.72}, {0.76,0.85,0.93}, {0.44,0.48,0.46}, {0.20,0.22,0.21}}}
	case strings.equal_fold(s, "overcast"):
		return {48,46,0.96, {0.97,0.98,1}, 0.66,
		        {{0.40,0.48,0.58}, {0.76,0.80,0.84}, {0.36,0.38,0.40}, {0.16,0.17,0.18}}}
	case strings.equal_fold(s, "studio"):
		return {34,44,1.18, {1,0.99,0.97}, 0.58,
		        {{0.46,0.50,0.56}, {0.82,0.83,0.84}, {0.42,0.42,0.42}, {0.22,0.22,0.22}}}
	case strings.equal_fold(s, "dusk"):
		return {-52,11,0.74, {1,0.64,0.36}, 0.38,
		        {{0.06,0.11,0.26}, {0.76,0.38,0.22}, {0.26,0.18,0.16}, {0.08,0.07,0.09}}}
	}
	return {38,34,1.24, {1,0.96,0.85}, 0.54,
	        {{0.22,0.34,0.50}, {0.76,0.72,0.66}, {0.40,0.33,0.28}, {0.18,0.14,0.12}}}
}

sky :: proc(d: kv3.Document) -> Sky {
	p := preset(kv3.text(d, 0, "preset"))
	yaw := number(d, "sun_yaw", p.yaw)
	pitch := clamp(number(d, "sun_pitch", p.pitch), 4, 89)
	s: Sky
	s.sun = Light{
		rgb = color(d, "sun_color", p.sun),
		energy = max(0, number(d, "sun_energy", p.energy)),
		axis = source.rotate({0,0,1}, {-pitch,yaw,0}),
		cone = -3, decay = 1, shadows = flag(d, "shadows", true),
	}
	s.curve = max(0.001, number(d, "sky_curve", 0.15))
	s.energy = max(0.05, number(d, "energy", 1))
	s.panorama = flag(d,"panorama",false)
    s.rotation = number(d,"panorama_yaw",0)
    s.contact = flag(d, "ssao", true)
    s.light_spacing = number(d, "light_spacing", 0.75)
    s.bounce = clamp(number(d, "bounce_reflectance", 0), 0, 1)
	fog_lin := color(d, "fog_color", {0.32, 0.43, 0.53})
	s.fog = Fog{
		color = fog_lin,
		density = max(0, number(d, "fog_density", 0)),
		start = max(0, number(d, "fog_start", 0)),
		end = max(0, number(d, "fog_end", 0)),
		max_opacity = clamp(number(d, "fog_max_opacity", 1), 0, 1),
		height_falloff = max(0, number(d, "fog_height_falloff", 0.009)),
	}
	names :: [?]string{"sky_top_color","sky_horizon_color","ground_horizon_color","ground_bottom_color"}
	for name, i in names { s.bands[i] = color(d,name,p.bands[i])*s.energy }
	// Diffuse light samples the sky even under a solid background.
	up := s.bands[1]+(s.bands[0]-s.bands[1])*0.67
	down := s.bands[2]+(s.bands[3]-s.bands[2])*0.67
	s.ambient = {up+(down-up)*0.5, up, down}
	if kv3.get(d,0,"ambient_color") >= 0 {
		for &c in s.ambient { c = color(d,"ambient_color",{0.55,0.63,0.78}) }
	}
	intensity := max(0, number(d,"ambient_energy",p.ambient))
	for &c in s.ambient { c *= intensity }
	if kv3.get(d,0,"background_color") >= 0 {
		for &c in s.bands { c = color(d,"background_color",{0.025,0.03,0.04}) }
	} else {
		s.disc = s.sun.energy > 0.001
	}
	return s
}

Optics :: [14]f32

optics :: proc(d: kv3.Document, env: ^Sky) -> Optics {
	out: Optics
	flat := flag(d, "flat_cel", false)
	tone := strings.trim_space(kv3.text(d, 0, "tonemap"))
	switch {
	case flat || strings.equal_fold(tone, "linear"): out[0] = 0
	case strings.equal_fold(tone, "filmic"): out[0] = 2
	case strings.equal_fold(tone, "aces"): out[0] = 3
	case: out[0] = 4
	}
	if !flat && flag(d,"photoadapt",true) { out[1] = 1 }
	photo :: [?]string{"photoadapt_min","photoadapt_max","photoadapt_rate","photoadapt_target","photoadapt_bright_pct","photoadapt_min_lum"}
	for key,i in photo {
		x, ok := kv3.as_number(d, kv3.get(d,0,key))
		out[i+2] = f32(clamp(x,0,1e6)) if ok else -1
	}
	// -1 inherits the live console setting. Flat shading fixes the override.
	effects :: [?]string{"ssil","ssao","glow"}
	for key,i in effects {
		j := kv3.get(d,0,key)
		out[8+i] = -1
		if flat {
			out[8+i] = 2 if key == "glow" && flag(d,key,false) else -2
		} else if j >= 0 && d[j].kind == .Bool {
			out[8+i] = f32(d[j].value.integer)
		}
	}
	if env.sun.shadows && env.sun.energy > 0 {
		for v,i in env.sun.axis { out[11+i] = f32(v) }
	}
	return out
}

// Integrate a rectangular diffuser with stratified, equal-area samples.
// The existing cosine cone uses receiver-to-lamp directions. Local -Y emits.
rectangle :: proc(dst: ^[dynamic]Light, d: kv3.Document, lamp_value: Light) -> bool {
	width := number(d,"emitter_width",0)
	depth := number(d,"emitter_depth",0)
	if !(width > 0 && depth > 0) { return false }
	rot,_ := point(d,"rot")
	sample := lamp_value
	sample.axis = source.rotate({0,1,0},rot)
	sample.cone = 0
	// Two rows across a strip, with the denser axis along the tubes.
	nx,nz := 8,2
	if depth > width { nx,nz = nz,nx }
	sample.energy /= f64(nx*nz)
	// Split a strip along its long axis. Wider diffusers also split across
	// the short axis. Keep each region contiguous for irradiance.emitter.
	sx,sz := nx/2,nz/2
	if width > 2*depth { sz = nz }
	if depth > 2*width { sx = nx }
	for z0 := 0; z0 < nz; z0 += sz {
		for x0 := 0; x0 < nx; x0 += sx {
			for j in z0..<z0+sz {
				for i in x0..<x0+sx {
					x := ((f64(i)+0.5)/f64(nx)-0.5)*width
					z := ((f64(j)+0.5)/f64(nz)-0.5)*depth
					sample.pos = lamp_value.pos + source.rotate({x,0,z},rot)
					sample.same_emitter = i != x0 || j != z0
					append(dst,sample)
				}
			}
		}
	}
	return true
}

// Native capsule/tube light evaluated in 1 ray via closest point on segment.
// Encodes half-length below -1.5 so shade.odin skips the spotlight cone test.
tube :: proc(dst: ^[dynamic]Light, d: kv3.Document, lamp_value: Light) -> bool {
	length := number(d, "emitter_length", 0)
	if !(length > 0) { return false }
	rot, _ := point(d, "rot")
	l := lamp_value
	l.axis = source.rotate({1, 0, 0}, rot)
	l.cone = -2.0 - length * 0.5
	append(dst, l)
	return true
}
