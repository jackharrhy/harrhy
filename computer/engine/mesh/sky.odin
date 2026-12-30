package mesh

import "core:math"
import la "core:math/linalg"
import "../irradiance"

SIDES :: 24
ROWS :: 12
DOME_VERTICES :: ROWS*SIDES+1
DOME_INDICES :: (2*ROWS-1)*SIDES*3

// Sky and ground keep separate horizon rings. A sun cap sits just
// inside the dome and uses a tighter radial grid near its centre.
sky :: proc(bands: [4]Point, curve: f64, axis: Point, sun: ^Point, vertices, indices: []byte) {
	e := 0.6/max(0.001,curve)
	dome(vertices,indices,0,{0,1,0},bands[0],bands[1],e,nil)
	dome(vertices,indices,1,{0,-1,0},bands[3],bands[2],30,nil)
	if sun != nil { dome(vertices,indices,2,axis,bands[0],bands[1],e,sun) }
}

@(private)
dome :: proc(vertices,indices: []byte, id: int, axis,pole,rim: Point, exponent: f64, sun: ^Point) {
	degrees := [ROWS]f64{8,6,5,4.25,3.75,3.25,2.75,2.25,1.8,1.4,1.1,0.85}
	rad := f64(3.141592653589793)/180
	u := Point{1,0,0}
	if sun != nil {
		length := math.sqrt(axis.x*axis.x+axis.z*axis.z)
		if length > 0 { u.x,u.z = axis.z/length,-axis.x/length }
	}
	v := la.cross(axis,u)
	ring: [SIDES]Point
	for &r,i in ring {
		angle := 360*rad*f64(i)/SIDES
		r = math.cos(angle)*u+math.sin(angle)*v
	}
	last,weight: f64
	at := id*DOME_INDICES*4
	for j in 0..=ROWS {
		h: f64
		if sun != nil {
			h = 1 if j == ROWS else math.cos(degrees[j]*rad)
			d := (h-math.cos(18*rad))/(math.cos(0.85*rad)-math.cos(18*rad))
			weight = math.pow(min(1,d),1.6/math.pow(f64(0.09),1.4))
		} else if j < 10 {
			h = 1-math.pow(1-0.1*f64(j),2/exponent)
			last = math.asin(h)
		} else {
			h = math.sin(last+(90*rad-last)*f64(j-9)/3)
		}
		radius := math.sqrt(max(0,1-h*h))
		a := u32(id*DOME_VERTICES+j*SIDES)
		b := a+SIDES
		for r,i in ring {
			ray := h*axis+radius*r
			if sun != nil && ray.y < 0 { ray.y = 0 }
			rgb := pole+math.pow(max(0,1-abs(ray.y)),exponent)*(rim-pole)
			if sun != nil { rgb += (sun^-rgb)*weight }
			dst := vertices[36*(a+u32(i)):][:36]
			put_point(dst,ray*(1550 if sun != nil else 1730))
			put_point(dst[12:],-ray)
			put_float(dst[24:],0)
			put_float(dst[28:],0)
			irradiance.radiance(dst[32:],rgb)
			if j == ROWS { break }
			next := u32((i+1)%SIDES)
			triangle(indices[at:],a+u32(i),b if j+1 == ROWS else b+u32(i),a+next)
			at += 12
			if j+1 < ROWS {
				triangle(indices[at:],a+next,b+u32(i),b+next)
				at += 12
			}
		}
	}
}

// Duplicate the seam for a wrapped equirectangular environment. Camera
// translation is cancelled by the same instance transform as the sun dome.
panorama :: proc(yaw,ev: f64) -> ([]byte,[]byte) {
    nx :: 96
    ny :: 48
    v := make([]byte,(nx+1)*(ny+1)*36)
    ix := make([]byte,nx*ny*24)
    for j in 0..=ny {
        t := f64(j)/ny
        angle := (0.5-t)*math.PI
        for i in 0..=nx {
            u := f64(i)/nx
            a := u*math.TAU+yaw*math.PI/180
            d := Point{math.cos(angle)*math.sin(a),math.sin(angle),-math.cos(angle)*math.cos(a)}
            k := u32(j*(nx+1)+i)
            p := v[36*k:][:36]
            put_point(p,d*1600)
            put_point(p[12:],-d)
            put_float(p[24:],f32(u))
            put_float(p[28:],f32(t))
            irradiance.radiance(p[32:],{ev,ev,ev})
            if i == nx || j == ny { continue }
            q := ix[(j*nx+i)*24:]
            triangle(q,k,k+nx+1,k+1)
            triangle(q[12:],k+1,k+nx+1,k+nx+2)
        }
    }
    return v,ix
}
