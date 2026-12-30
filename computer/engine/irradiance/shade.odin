package irradiance

import le "core:encoding/endian"
import "core:math"
import "core:math/bits"
import la "core:math/linalg"

// Identical fractional powers on Wasm and native, including rounding.
@(private)
power :: proc(base, exponent: f64) -> f64 {
	if exponent == 1 { return base }
	e := min(64,exponent)
	whole := u32(e)
	e -= f64(whole)
	v,x := f64(1),base
	for whole != 0 {
		if whole&1 != 0 { v *= x }
		x *= x
		whole >>= 1
	}
	x = base
	for i := 0; i < 20 && e > 0; i += 1 {
		x = math.sqrt(x)
		e *= 2
		if e >= 1 { v *= x; e -= 1 }
	}
	return v
}

linear :: proc(c: f64) -> f64 {
	return c/12.92 if c <= 0.04045 else power((c+0.055)/1.055,2.4)
}

// Opaque RGBD carries the reciprocal peak intensity in alpha.
radiance :: proc(dst: []byte, rgb: Point) {
	dst[3] = byte(max(1,255/max(1,rgb.x,rgb.y,rgb.z)))
	for x,k in rgb {
		c := clamp(x*f64(dst[3])/255,0,1)
		s := 12.92*c if c <= 0.0031308 else 1.055*power(c,1/2.4)-0.055
		dst[k] = byte(min(255,s*255+0.5))
	}
}

ambient :: proc(scene: View, y: f64) -> Point {
	side := scene.ambient[0]
	pole := scene.ambient[1 if y > 0 else 2]
	return side+(pole-side)*abs(y)
}

share :: proc(direct, total: f64) -> byte {
	return byte(clamp(direct/total,0,1)*255+0.5) if total > 0 else 0
}

// Finishes keep direction and paint in the UV lanes. Ground keeps
// both UVs and returns the direct shares in its palette entry instead.
illuminate :: proc(dst: []byte, v,n,base: Point, scene: View, slot: u32 = 0,
                   uv: []byte = nil, ground: []byte = nil, emission: f64 = 0, moment: []byte = nil, indirect_only := false) {
	p := depenetrate(v+n*0.001,scene.nodes)
	factor,_ := visibility(p,n,scene.contact,scene.nodes)
	rgb := ambient(scene,n.y)*factor + Point{emission,emission,emission}
	incoming: Point
	luma :: Point{0.2126,0.7152,0.0722}
	direction: u32
	direct: Point
	sky_cos: f64
	for row in scene.lamps {
		l := light(row)
		if indirect_only && !l.vpl { continue }
		if l.range == 0 && l.cone == -3 && (slot > 0 || len(ground) > 0) {
			cosine := la.dot(n,l.axis)
			if len(ground) > 0 {
				direct = l.rgb*l.energy
				if cosine > 0 && (!l.shadows || !blocked(p,l.axis,1e30,scene.nodes)) {
					sky_cos = min(1,cosine)
				}
			} else {
				sum := abs(l.axis.x)+abs(l.axis.y)+abs(l.axis.z)
				if sum > 0 {
					direction |= u32(127.5+127*l.axis.x/sum) | (u32(127.5+127*l.axis.z/sum)<<8)
					if l.energy > 0 && cosine > 0 && (!l.shadows || !blocked(p,l.axis,1e30,scene.nodes)) {
						direction |= 1<<16
					}
				}
			}
			continue
		}
		if l.energy <= 0 { continue }
		d,dist,ok := ray(l,v)
		if !ok { continue }
		cosine := la.dot(d,n)
		if cosine <= 0 { continue }
		scale := strength(l,d,dist)
		if l.shadows {
			sd,sdist,sok := ray(l,p)
			reach := max(0.0,sdist-0.005)
			if sok && reach > 0 && blocked(p,sd,reach,scene.nodes) { continue }
		}
		energy := l.rgb*scale*cosine
		rgb += energy
		if len(moment) != 0 { incoming += d*la.dot(energy,luma) }
	}
	if len(moment) != 0 {
		// Keep the diffuse ambient contribution in the denominator so
		// opposing lights and shadowed surfaces have weak directionality.
		incoming /= max(1e-9,la.dot(rgb,luma))
		for x,k in incoming { moment[k] = byte(127.5+127.5*clamp(x,-1,1)+0.5) }
		moment[3] = 255
	}
	if slot > 0 {
		pack_finish(uv,base,slot,direction)
	} else {
		if len(ground) > 0 {
			rgb += direct
			for x,k in direct { ground[k] = share(x,rgb[k]) }
			ground[3] = byte(sky_cos*255+0.5)
		}
		for x,k in base { rgb[k] *= linear(x) }
	}
	radiance(dst,rgb)
}

sample :: proc(dst: ^[12]byte, s: Sample, scene: View) {
	illuminate(dst[8:],{s[0],s[1],s[2]},{s[3],s[4],s[5]},{s[6],s[7],s[8]},scene,u32(s[9]),dst[:8],emission=s[10])
}

@(private)
strength :: proc(l: Light, d: Point, dist: f64) -> f64 {
	scale := l.energy
	if l.range != 0 {
		angle := f64(1)
		if l.cone >= -1 {
			c := la.dot(d,l.axis)
			if c <= l.cone { return 0 }
			if l.cone == 0 {
				angle = c
			} else {
				t := clamp((c-l.cone)/max(1e-4,1-l.cone),0,1)
				angle = t*t*(3-2*t)
			}
		}
		nd := dist/l.range
		nd *= nd
		nd = 1-nd*nd
		// Soften near-field singularity with a small physical source radius.
		r0 := min(0.12, 0.05*l.range)
		scale = l.energy*angle*nd*nd/power(math.sqrt(dist*dist+r0*r0),l.decay)
	}
	return scale
}

// Preserve the strongest visible source for the directional BRDF. A
// Lambertian receiver averaged over all normals collects 1/4 of each
// remaining source. Keep that diffuse energy separate from the key.
Probe :: struct { axis, key, fill: Point, sky: f64 }

probe :: proc(scene: View, p: Point, indirect_only := false) -> Probe {
	result := Probe{axis={0,1,0}}
	// Sample the upper hemisphere independently of the direct solar ray.
	_,mask := visibility(p,{0,1,0},1e30,scene.nodes)
	result.sky = 1-f64(bits.count_ones(mask))/8
	peak: f64
	for row in scene.lamps {
		l := light(row)
		if indirect_only && !l.vpl { continue }
		if l.energy <= 0 { continue }
		d,dist,ok := ray(l,p)
		if !ok { continue }
		scale := strength(l,d,dist)
		if scale <= 0 || (l.shadows && blocked(p,d,dist,scene.nodes)) { continue }
		rgb := l.rgb*scale
		value := la.dot(rgb,Point{0.2126,0.7152,0.0722})
		if value > peak {
			result.fill += result.key*0.25
			result.axis,result.key,peak = d,rgb,value
		} else {
			result.fill += rgb*0.25
		}
	}
	return result
}

repaint :: proc(uv:[]byte,base:Point,slot:u32) {
    bits,_:=le.get_u32(uv,.Little)
    direction:=u32(-transmute(f32)bits-1)&0x1ffff
    pack_finish(uv,base,slot,direction)
}

pack_finish :: proc(uv:[]byte,base:Point,slot,sky:u32) {
	direction:=sky
	paint: u32
	for x,k in base { paint |= u32(clamp(x,0,1)*255+0.5)<<uint(8*k) }
	direction |= (slot-1)<<17
	le.put_u32(uv,.Little,transmute(u32)(-f32(direction+1)))
	le.put_u32(uv[4:],.Little,transmute(u32)(-f32(paint+1)))
}
