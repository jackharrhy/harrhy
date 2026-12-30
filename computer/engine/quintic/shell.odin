// Thickened patches of z1^n + z2^n = 1. Position and fit them in the caller.
package quintic

import "core:c/libc"
import "core:math"
import la "core:math/linalg"

Point :: [3]f64

Shell :: struct {
	order, segments: int,
	vertices, indices: int,
}

layout :: proc(order, segments: i32) -> Shell {
	n, s := int(clamp(order,2,6)), int(clamp(segments,3,14))
	return {n, s, 2*n*n*(s+1)*(s+1), n*n*(s*s*4+s*8)*3}
}

polar :: proc(r, theta: f64) -> complex128 {
	return complex(r*math.cos(theta), r*math.sin(theta))
}

power :: proc(z: complex128, exponent: f64) -> complex128 {
	r := libc.hypot(real(z),imag(z))
	if r < 1e-12 { return 0 }
	return polar(math.pow(r,exponent), libc.atan2(imag(z),real(z))*exponent)
}

quad :: proc(indices: []i32, cursor: ^int, a,b,c,d: int) {
	copy(indices[cursor^:], []i32{i32(a),i32(b),i32(c),i32(a),i32(c),i32(d)})
	cursor^ += 6
}

build :: proc(order, segments: i32, angle, thickness: f32, verts: []Point, indices: []i32) -> bool {
	shell := layout(order,segments)
	if len(verts) != shell.vertices || len(indices) != shell.indices { return false }
	n, s := shell.order, shell.segments
	grid := s+1
	count := grid*grid
	half := f64(clamp(thickness,0.01,0.25))*0.5
	alpha := f64(angle)*(math.PI/180)
	ca, sa := math.cos(alpha), math.sin(alpha)
	exponent := 2/f64(n)

	// Roots are independent of the sheet. Reuse them for all n² rotations.
	roots: [15*15][2]complex128
	for i in 0..<grid {
		lo, hi := f64(0.025), f64(math.PI/2-0.025)
		u := lo+(hi-lo)*f64(i)/f64(s)
		su, cu := math.sin(u), math.cos(u)
		for j in 0..<grid {
			v := -1+2*f64(j)/f64(s)
			sh, ch := libc.sinh(v), libc.cosh(v)
			roots[i*grid+j] = {power(complex(cu*ch,-su*sh),exponent), power(complex(su*ch,cu*sh),exponent)}
		}
	}
	points: [15*15]Point
	cursor := 0
	for sheet in 0..<n*n {
		r1 := polar(1,2*math.PI*f64(sheet/n)/f64(n))
		r2 := polar(1,2*math.PI*f64(sheet%n)/f64(n))
		base := 2*sheet*count
		for k in 0..<count {
			a,b := r1*roots[k][0],r2*roots[k][1]
			points[k] = {real(a),real(b),ca*imag(a)+sa*imag(b)}
		}
		for k in 0..<count {
			i,j := k/grid,k%grid
			u := points[min(i+1,s)*grid+j]-points[max(i-1,0)*grid+j]
			v := points[i*grid+min(j+1,s)]-points[i*grid+max(j-1,0)]
			normal := la.cross(u,v)
			size := la.length(normal)
			offset := (size > 1e-9 ? normal/size : Point{0,1,0})*half
			verts[base+k], verts[base+k+count] = points[k]+offset, points[k]-offset
			if i < s && j < s {
				t, b := base+k, base+k+count
				quad(indices,&cursor,t,t+grid,t+grid+1,t+1)
				copy(indices[cursor:], []i32{i32(b),i32(b+grid+1),i32(b+grid),i32(b),i32(b+1),i32(b+grid+1)})
				cursor += 6
			}
		}
		for i in 0..<s {
			a, b := base+i*grid, base+i*grid+s
			quad(indices,&cursor,a,a+count,a+count+grid,a+grid)
			quad(indices,&cursor,b,b+grid,b+grid+count,b+count)
		}
		for j in 0..<s {
			a, b := base+j, base+j+s*grid
			quad(indices,&cursor,a,a+1,a+1+count,a+count)
			quad(indices,&cursor,b,b+count,b+count+1,b+1)
		}
	}
	return cursor == len(indices)
}
