package mesh

import le "core:encoding/endian"
import "../irradiance"

@(private)
number :: proc(src: []byte) -> f64 {
	bits,_ := le.get_u32(src,.Little)
	return f64(transmute(f32)bits)
}

// Repeated rigid models rotate under a world sun. The ambient component
// is yaw invariant, so only the direct share travels with each channel.
projected :: proc(vertices: []byte, scale: f64, base: Point, daylight: irradiance.View) {
	if len(daylight.lamps) != 1 { return }
	sun := irradiance.light(daylight.lamps[0])
	direct := sun.rgb*sun.energy
	for dst := vertices; len(dst) >= 36; dst = dst[36:] {
		total := direct+irradiance.ambient(daylight,number(dst[16:]))
		share: u32
		rgb: Point
		for x,k in total {
			rgb[k] = irradiance.linear(base[k])*x
			share |= u32(irradiance.share(direct[k],x))<<uint(k*8)
		}
		put_float(dst[24:],f32(-scale))
		put_float(dst[28:],f32(share))
		irradiance.radiance(dst[32:],rgb)
	}
}

sun_rows :: proc(rows: []byte, lo,hi: f64, daylight,scene: irradiance.View) {
	if len(daylight.lamps) != 1 { return }
	sun := irradiance.light(daylight.lamps[0])
	axis: [3]byte
	for x,k in sun.axis { axis[k] = byte(127.5+127*clamp(x,-1,1)) }
	for row := rows; len(row) >= 48; row = row[48:] {
		lit := 3
		if sun.shadows && sun.energy > 0 && len(scene.nodes) > 0 {
			for i in 0..<3 {
				y := number(row[4:])+number(row[32:])*(lo+(hi-lo)*((f64(i)+0.5)/3))
				if irradiance.blocked({number(row),y,number(row[8:])},sun.axis,1e30,scene.nodes) { lit -= 1 }
			}
		}
		copy(row[40:43],axis[:])
		row[43] = byte(lit*85)
	}
}

// Preserve texture coordinates and shade a precoloured static mesh in place.
relight :: proc(vertices: []byte, scene: irradiance.View) {
	for v := vertices; len(v) >= 36; v = v[36:] {
		pos := Point{number(v),number(v[4:]),number(v[8:])}
		n := Point{number(v[12:]),number(v[16:]),number(v[20:])}
		paint := Point{f64(v[32]),f64(v[33]),f64(v[34])}/255
		irradiance.illuminate(v[32:36],pos,n,paint,scene)
	}
}
