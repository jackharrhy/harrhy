package panel

import "../archive"

import "core:fmt"
import "core:math"
import la "core:math/linalg"
import "../source"
import "../props"

// Adjacent bends share a ring, including the turn out of the socket.
@(private)
cable :: proc(dst: ^props.Batch, path: []Point, right: Point) {
	last: [12]Point
	for p,i in path {
		axis := props.unit(path[min(i+1,len(path)-1)]-path[max(i-1,0)])
		up := props.unit(la.cross(axis,right))
		ring: [12]Point
		for &v,j in ring {
			t := 2*math.PI*f64(j)/12
			v = p+up*(math.sin(t)*0.015)+right*(math.cos(t)*0.015)
		}
		if i > 0 {
			for a,j in last {
				k := (j+1)%12
				n := props.unit((a-path[i-1])+(ring[k]-p))
				props.quad(dst,{a,last[k],ring[k],ring[j]},n,{0.115,0.13,0.17})
			}
		}
		last = ring
	}
}

@(private)
cap_button :: proc(m: ^Mount, part: u32, center: Point, radius: f64, paint: Point) {
	dst := props.batch(m.b,m.owner|part)
	n := source.rotate(props.Z,m.rot)
	o := at(m,center)
	rim: [17]Point
	ring: [16]Point
	for &v,i in rim {
		t := 2*math.PI*f64(i)/16
		v = source.rotate({math.cos(t),math.sin(t),0},m.rot)
		if i < 16 { ring[i] = o+n*0.021+v*(radius*0.86) }
	}
	props.face(dst,ring[:],n,paint)
	for a,i in ring {
		normal := props.unit(rim[i]+rim[i+1]+n*0.9)
		p := [4]Point{o+rim[i]*radius,o+rim[i+1]*radius,ring[(i+1)%16],a}
		props.face(dst,p[:],normal,paint)
	}
}

@(private)
socket :: proc(m: ^Mount, p: Point, w,h: f64, c: Chip, plugged: bool) {
	block(m,0,p+Point{0,0,0.019},{w,h,0.038},STEEL)
	block(m,66<<16 if plugged else 0,p+Point{0,0,0.039},{w*0.75,h*0.6,0.004},EPOXY)
	legend(m,0,p+Point{0,-h*0.68,0.003},{w,0.039},c.label)
	if !plugged { return }
	CORD :: archive.CABLE<<16
	block(m,CORD,p+Point{0,0,0.066},{0.068,0.052,0.052},{0.98,0.26,0.04})
	path: [5]Point
	for uv,i in ([5][2]f64{{0,0.083},{0.06,0.17},{0.24,0.19},{0.5,0.19},{60,0.19}}) {
		path[i] = at(m,p+Point{0,uv.x,uv.y})
	}
	cable(props.batch(m.b,m.owner|CORD),path[:],source.rotate(props.X,m.rot))
	legend(m,CORD,p+Point{0,0.385,0.218},{0.34,0.067},"SKY REG 4000")
}

@(private)
button :: proc(m: ^Mount, part: u32, p: Point, w,h: f64, c: Chip) {
	block(m,part,p+Point{0,0,0.01},{w*0.92,h*0.92,0.02},EPOXY)
	for side in ([2]f64{-1,1}) {
		block(m,part,p+Point{0,side*h*0.46,0.015},{w*0.96,0.006,0.014},STEEL)
		block(m,part,p+Point{side*w*0.46,0,0.015},{0.006,h*0.90,0.014},STEEL)
	}
	cap_button(m,part,p+Point{0,0,0.02},w*0.36,rgb(c.color))
	height := f64(0.084) if w >= 0.13 else 0.042
	legend(m,0,p+Point{0,-h/2-0.61*height,0.003},{w*1.48,height},c.label)
}

chips :: proc(m: ^Mount, jack: string) -> string {
	key,led := u32(0),u32(0)
	for c in m.board.chips {
		xy := mm(m,c.pos)
		w,h := f64(c.size.x)*m.scale,f64(c.size.y)*m.scale
		p := Point{xy.x,xy.y,m.z}
		#partial switch c.kind {
		case .Button:
			if key == 32 { return "panel has more than 32 contacts" }
			button(m,(33+key)<<16,p,w,h,c)
			key += 1
		case .Led:
			led += 1
			if led > 32 { return "panel has more than 32 indicators" }
			block(m,0,p+Point{0,0,0.005},{w*1.22,h*0.85,0.01},STEEL)
			block(m,led<<16,p+Point{0,0,0.016},{w*0.86,h*0.8,0.016},rgb(c.color)*2.4)
		case .Switch:
			PART :: archive.POWER_KEY<<16
			block(m,PART,p+Point{0,0,0.013},{w,h,0.026},EPOXY)
			cap_button(m,PART,p+Point{0,0,0.026},w*0.24,STEEL)
			block(m,PART,p+Point{0,0.012,0.059},{0.014,0.034,0.037},{0.82,0.84,0.89})
			legend(m,0,p+Point{0,-h*0.72,0.003},{w*1.5,0.043},c.label)
		case .Nic:
			socket(m,p,w,h,c,c.id == jack)
		case .Passive, .Power_Reg:
			block(m,0,p+Point{0,0,0.006},{w,h,0.012},EPOXY)
			for side in ([2]f64{-0.43,0.43}) {
				block(m,0,p+Point{side*w,0,0.006},{0.14*w,h,0.014},STEEL)
			}
		case .Clock,.Cpu,.Keyboard,.Crt,.Dac,.Rom,.Sram,.Custom,.Pad:
			pins := c.kind != .Clock
			if pins {
				for i in 0..<16 {
					t := 0.9*(f64(i)/15-0.5)
					for side in ([2]f64{-0.52,0.52}) {
						block(m,0,p+Point{t*w,side*h,0.008},{0.008,0.022,0.016},BRASS)
						block(m,0,p+Point{side*w,t*h,0.008},{0.022,0.008,0.016},BRASS)
					}
				}
			}
			block(m,0,p+Point{0,0,0.015},{w,h,0.03},EPOXY if pins else STEEL)
			legend(m,0,p+Point{0,0,0.032},{w*0.91,h*0.22},c.label)
		case:
			return fmt.aprintf("unsupported package %s",c.package_name)
		}
	}
	return ""
}
