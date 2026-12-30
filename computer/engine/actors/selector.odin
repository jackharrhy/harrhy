package actors

import "core:fmt"
import "core:math"
import "../archive"
import "../props"
import "../source"

// Only fit contacts for actual landings. The housing, display and keys all
// belong to the moving board, independently of the platform's mesh slot.
selector :: proc(b: ^props.Builder, slot: u32, center: Point, yaw: f64, stops: u16) {
	rot := Point{0,yaw*180/math.PI,0}
	n := source.rotate(props.Z,rot)
	x := source.rotate(props.X,rot)
	span := 1.38
	for floor in u16(1)..=9 {
		if stops & (1<<floor) == 0 { continue }
		offset := archive.contact_x(stops,floor)
		span = max(span,abs(offset)*2+0.46)
		// The CRT shows the selection. All contacts share one housing batch.
		pos := center + offset*x - props.Y*0.23
		props.block(b,slot,pos+n*0.065,{0.31,0.31,0.08},{0.94,0.54,0.16},rot)
		props.label(b,slot,pos+n*0.106,rot,{0.246,0.246},fmt.aprintf("%d",floor))
	}
	props.block(b,slot,center,{span,1.21,0.11},{0.15,0.18,0.19},rot)
	c := Cabinet{builder=b,origin=center,rotation=rot}
	rim(c,slot,{0,0.285,0.059},{0.92,0.46},0.026,0.016,{0.04,0.05,0.06})
	rim(c,slot,{0,0,0.053},{span-0.044,1.166},0.022,0.016,{0.42,0.44,0.45})
	fasteners(c,slot,{0,0,0.056},{span-0.106,1.104},0.019)
	screen := center + props.Y*0.285 + n*0.06
	p: [4]Point
	for uv,i in ([4][2]f64{{-1,-1},{1,-1},{1,1},{-1,1}}) {
		p[i] = screen + x*uv.x*0.46 + props.Y*uv.y*0.23
	}
	props.quad(props.batch(b,slot|(archive.DISPLAY<<16),props.BOARD_CRT),p,n,{1,1,1})
}
