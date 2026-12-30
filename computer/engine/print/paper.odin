package print

import "core:math"
import "core:strings"
import "../../core/kv3"
import "../source"

import "../archive"

BASE :: archive.PRINT_SURFACE
WIDTH :: 512
ROW :: 4*WIDTH

Sheet :: struct {
	style: [4]byte,
	mm: [2]u16,
	width,height: u32,
	paper,accent: byte,
}

sheet :: proc(brush, info: kv3.Document) -> (s: Sheet, err: string) {
	p,ok := source.point(brush,kv3.get(brush,0,"size"))
	if !ok { return {},"missing print size" }
	if !(p.x > 0 && p.y > 0) { return {},"invalid print size" }
	notice := len(info) == 0
	d := brush if notice else info
	switch kv3.text(d,0,"paper") {
	case "vellum": s.paper = 1
	case "fanfold": s.paper = 2
	case "anodized_al","aluminum": s.paper = 3
	case "pcb_dark": s.paper = 4
	case "clear": s.paper = 5
	}
	medium: byte
	switch kv3.text(d,0,"medium") {
	case "": medium = byte(notice)
	case "dot_matrix": medium = 1
	case "etched","etched_plate": medium = 2
	}
	size := [2]f64{210,297}
	if notice {
		a := clamp(max(p.x,0.2)/max(p.y,0.2),0.45,3.2)
		size = {240*a,240} if a < 1 else [2]f64{280,280/a}
		switch kv3.text(d,0,"accent") {
		case "","teal": s.accent = 1
		case "blue": s.accent = 2
		case "crimson": s.accent = 3
		case "muted": s.accent = 4
		case "orange": s.accent = 5
		}
		if strings.trim_space(kv3.text(d,0,"label")) == "" && strings.trim_space(kv3.text(d,0,"text")) == "" {
			return {},"empty print"
		}
	} else if i := kv3.get(d,0,"sheet_mm"); i >= 0 && d[i].kind == .Vec2 {
		size = d[i].value.vector.xy
	}
	for x,i in size {
		if !(x >= 0.1 && x <= 6553.5) { return {},"invalid sheet_mm" }
		s.mm[i] = u16(math.round(x*10))
	}
	aspect := clamp(size.x/size.y,0.35,3.2)
	edge: f64 = 2048 if max(p.x,p.y) >= 4 else 1280 if notice else 1024
	s.width = u32(max(256,math.round(edge*min(1,aspect))))
	s.height = u32(max(256,math.round(edge/max(1,aspect))))
	flags := byte(s.paper == 4) | byte(source.flag(d,"fold_creases",false))<<1 | byte(source.flag(d,"tractor_holes",false))<<2
	fade := source.number(d,"ink_fade",0 if medium == 2 else 0.05)
	s.style = {0,medium,flags,byte(math.round(255*clamp(fade,0,1)))}
	return
}
