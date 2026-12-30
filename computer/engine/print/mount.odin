package print

import "core:math"
import le "core:encoding/endian"
import "../../core/kv3"
import "../irradiance"
import "../mesh"
import "../props"
import "../source"

// A two-sided hanging sheet reverses the normal and reading direction.
mount :: proc(b: ^props.Builder, d: kv3.Document, slot: u32, light: irradiance.View) -> string {
	origin,ok := source.position(d)
	if !ok { return "missing print position" }
	rot,_ := source.vector(d,"rot")
	size,valid := source.vector(d,"size")
	if !valid { return "missing print size" }
	w,h := max(size.x,0.15),max(size.y,0.15)
	two := source.flag(d,"double_sided",false)
	if two {
		center := origin+source.rotate({0,0,-0.008},rot)
		props.block(b,0,center,{w+0.03,h+0.03,0.012},{0.09,0.10,0.12},rot,light)
	}
	for x in ([2]f64{-0.42,0.42}) {
		at := origin+source.rotate({w*x,h*0.5-0.004,0.004},rot)
		props.block(b,0,at,{0.048,0.018,0.010},{0.14,0.15,0.17},rot,light)
	}
	dst := props.batch(b,0,slot)
	cols,rows := int(clamp(math.ceil(w),2,8)),int(clamp(math.ceil(h),2,8))
	at,offset := len(dst.vertices),len(dst.indices)
	resize(&dst.vertices,at+36*(cols+1)*(rows+1)*(1+int(two)))
	resize(&dst.indices,offset+24*cols*rows*(1+int(two)))
	for side in 0..=int(two) {
		dir: f64 = 1 if side == 0 else -1
		n := source.rotate({0,0,dir},rot)
		for y in 0..=rows {
			for x in 0..=cols {
				u,v := f64(x)/f64(cols),f64(y)/f64(rows)
				p := origin+source.rotate({(u-0.5)*w*dir,(v-0.5)*h,-0.016*f64(side)},rot)
				vertex := dst.vertices[at:at+36]
				mesh.put_point(vertex,p)
				sky: [4]byte
				irradiance.illuminate(vertex[32:],p,n,props.WHITE,light,0,nil,sky[:])
				ambient,_ := le.get_u32(sky[:],.Little)
				mesh.ground_normal(vertex[12:24],cast([3]f32)n,ambient)
				mesh.put_float(vertex[24:],f32(u))
				mesh.put_float(vertex[28:],f32(1-v))
				if x > 0 && y > 0 {
					i := u32(at/36)
					a := i-u32(cols)-2
					mesh.triangle(dst.indices[offset:],a,a+1,i)
					mesh.triangle(dst.indices[offset+12:],a,i,i-1)
					offset += 24
				}
				at += 36
			}
		}
	}
	return ""
}
