package panel

import "core:fmt"
import la "core:math/linalg"
import "../source"
import "../mesh"
import "../props"

// UV carries the shell's slide weight and a one-based board contact.
// Service pads use -1 for the weight so they stay pickable when open.
@(private)
copper :: proc(m: ^Mount, p: [4]Point, normal,color: Point, weight: [4]f32, pad: int) {
	v := props.quad(props.batch(m.b,m.owner|COPPER),p,normal,color)
	for u,i in weight {
		mesh.put_float(v[36*i+24:],u)
		mesh.put_float(v[36*i+28:],f32(pad))
	}
}

@(private)
trace :: proc(m: ^Mount, wire: Trace, pad: int, sliding: bool) -> string {
	a,end: [2]f64
	started,finished := false,false
	for c in m.board.chips {
		if c.id == wire.from { a,started = mm(m,c.pos),true }
		if c.id == wire.to { end,finished = mm(m,c.pos),true }
	}
	if !started || !finished { return "missing trace endpoint" }
	side := f64(1) if wire.layer == "top" else -1
	z := side*(m.z+0.0006)
	n := source.rotate({0,0,side},m.rot)
	for i in 0..=len(wire.points) {
		b := end if i == len(wire.points) else mm(m,wire.points[i])
		p,q := at(m,{a.x,a.y,z}),at(m,{b.x,b.y,z})
		a = b
		line := q-p
		if la.dot(line,line) <= 1e-9 { continue }
		t := props.unit(la.cross(line,n))*0.004
		quad := [4]Point{p-t,p+t,q+t,q-t}
		if sliding { copper(m,quad,n,BRASS,{},pad) }
		else { props.quad(props.batch(m.b,m.owner),quad,n,BRASS) }
	}
	return ""
}

@(private)
bend :: proc(m: ^Mount, a,b: [2]f64, z,width,t,y: f64) -> Point {
	return at(m,{
		a.x+t*(b.x+m.w*1.12-a.x),
		a.y+t*t*(3-2*t)*(b.y-a.y)+y*width,
		z+0.011+(0.087-z-0.011)*t+0.019*(4*t*(1-t)),
	})
}

@(private)
flex :: proc(m: ^Mount, chip: Chip, pad: int, z,sy,width: f64) {
	w,h := m.w,m.h
	a := mm(m,chip.pos)
	a.x += f64(chip.size.x)*m.scale*0.51
	b := [2]f64{-w*0.49,h*sy}
	block(m,0,{a.x,a.y,z+0.009},{0.022,width+0.014,0.026},STEEL)
	block(m,SHELL,{b.x,b.y,0.077},{0.067,width+0.018,0.035},EPOXY)
	normal := source.rotate(props.Z,m.rot)
	edge := [6]f64{-0.5,-0.42,-0.32,0.32,0.42,0.50}
	base,shine := Point{0.60,0.23,0.03},Point{1,0.76,0.24}
	colors := [5]Point{base,shine,{0.94,0.47,0.08},shine,base}
	for i in 0..<6 {
		t,u := f64(i)/6,f64(i+1)/6
		for color,j in colors {
			p := [4]Point{
				bend(m,a,b,z,width,t,edge[j]),bend(m,a,b,z,width,u,edge[j]),
				bend(m,a,b,z,width,u,edge[j+1]),bend(m,a,b,z,width,t,edge[j+1]),
			}
			copper(m,p,normal,color,{f32(t),f32(u),f32(u),f32(t)},pad)
		}
	}
}

// Wires precede links in the board socket. Pad 65535 repairs the circuit.
service :: proc(m: ^Mount) {
	wires := len(m.board.wires)
	count := wires+len(m.board.links)
	if count == 0 { return }
	pitch := (m.w-0.16)/f64(count+1)
	y,z := -0.5*m.h+0.045,m.z+0.015
	n := source.rotate(props.Z,m.rot)
	for i in 0..=count {
		x := (f64(i)-f64(count)*0.5)*pitch
		pad,tag,color := 65535,"FIX",Point{0.20,0.90,0.78}
		buf: [32]byte
		if i < wires {
			pad,tag,color = i+1,fmt.bprintf(buf[:],"%02d",i+1),BRASS
		} else if i < count {
			pad,tag,color = i+1,fmt.bprintf(buf[:],"L%d",i+1-wires),{0.31,0.67,0.95}
		}
		d := 0.46*pitch
		p := [4]Point{
			at(m,{x-d,y-0.034,z}),at(m,{x+d,y-0.034,z}),
			at(m,{x+d,y+0.034,z}),at(m,{x-d,y+0.034,z}),
		}
		copper(m,p,n,color,{-1,-1,-1,-1},pad)
		legend(m,0,{x,y+0.005,z+0.001},{0.8*pitch,0.043},tag)
	}
	for chip in m.board.chips {
		sy,width: f64
		#partial switch chip.kind {
		case .Crt: sy,width = 0.20,0.072
		case .Keyboard: sy,width = -0.20,0.044
		case .Dac: sy,width = -0.35,0.036
		case: continue
		}
		for link,i in m.board.links {
			if chip.id == link.from || chip.id == link.to {
				flex(m,chip,wires+1+i,z,sy,width)
				break
			}
		}
	}
}
