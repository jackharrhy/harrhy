package panel

import "../source"
import "../props"

@(private)
bezel :: proc(m: ^Mount) {
	rw,rh,rail := m.w+0.075,m.h+0.075,0.036
	sw := 0.84*rw
	sh := sw*f64(m.board.screen.y)/f64(m.board.screen.x)
	for side in ([2]f64{-1,1}) {
		block(m,SHELL,{0,side*(rh-rail)*0.5,0.088},{rw,rail,rail},STEEL)
		block(m,SHELL,{side*(rw-rail)*0.5,0,0.088},{rail,rh-2*rail,rail},STEEL)
		for x in ([2]f64{-0.30,0.30}) {
			block(m,SHELL,{x,side*(m.h*0.5+0.064),0.063},{0.068,0.044,0.056},STEEL)
		}
	}
	block(m,SHELL,{0,0.02,0.102},{sw+0.14,sh+0.13,0.018},EPOXY)
	for c in m.board.chips {
		if c.kind != .Dac { continue }
		gy := -rh*0.21-0.22
		for i in -3..=3 {
			block(m,SHELL,{rw*0.28+f64(i)*0.029,gy-0.033,0.112},{0.011,0.028,0.003},STEEL)
		}
		break
	}
	lens: [4]Point
	for uv,i in ([4][2]f64{{-0.5,-0.5},{0.5,-0.5},{0.5,0.5},{-0.5,0.5}}) {
		lens[i] = at(m,{uv.x*sw,0.02+uv.y*sh,0.1125})
	}
	dst := props.batch(m.b,m.owner|SHELL,props.BOARD_CRT)
	props.quad(dst,lens,source.rotate(props.Z,m.rot),{1,1,1})
}

pcb :: proc(m: ^Mount, jack: string) -> (Bounds,string) {
	w,h,z := m.w,m.h,m.z
	screen := m.board.screen.x != 0
	center := w*0.56 if screen else 0
	span := w*2.34 if screen else w+0.16
	block(m,0,{center,0,-0.062},{span,h+0.20,0.022},EPOXY)
	block(m,0,{},{w,h,2*z},rgb(m.board.mask))
	sides := [2]f64{-1,1}
	for side in sides {
		block(m,0,{side*(w/2-0.006),0,z},{0.012,h,0.003},STEEL)
		block(m,0,{0,side*(h/2-0.006),z},{w-0.024,0.012,0.003},STEEL)
	}
	for x in sides {
		for y in sides {
			block(m,0,{x*(w/2-0.04),y*(h/2-0.04),-0.022},{0.038,0.038,0.07},BRASS)
		}
	}
	tray := -h/2-0.145
	block(m,0,{center,tray,-0.018},{span,0.072,0.088},EPOXY)
	legend(m,0,{0,tray,0.028},{w-0.06,0.055},m.board.name)
	if screen {
		legend(m,0,{w*1.12,tray,0.028},{w-0.06,0.055},"FB-CRT   /   TAB   SLIDE SHELL")
		for side in sides {
			y := side*(h*0.5+0.064)
			block(m,0,{center,y,0.012},{span-0.08,0.022,0.022},STEEL)
			for end in sides {
				x := center+end*(span*0.5-0.04)
				block(m,0,{x,y,-0.02},{0.045,0.052,0.085},STEEL)
				block(m,0,{x,y,0.024},{0.014,0.014,0.006},BRASS)
			}
		}
	}
	legend(m,0,{0,h/2-0.037,z+0.002},{w-0.23,0.055},m.board.id)
	index := 0
	for group in ([2][]Trace{m.board.wires,m.board.links}) {
		for wire in group {
			index += 1
			if err := trace(m,wire,index,screen); err != "" { return {},err }
		}
	}
	if err := chips(m,jack); err != "" { return {},err }
	if screen {
		service(m)
		bezel(m)
	}
	p := at(m,{center,0,0})
	d := extent(m,{span,h+0.20,0.146})*0.5
	return {p-d,p+d,at(m,{0,h/2,0})},""
}
