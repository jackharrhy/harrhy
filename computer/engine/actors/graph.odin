package actors

import "core:fmt"
import "core:math"
import le "core:encoding/endian"
import "core:strings"
import "../../core/kv3"
import "../panel"
import "../archive"
import "../props"
import "../mesh"
import "../source"

@(private)
tags :: proc(dst: ^[dynamic]byte, value: string) -> (bool,string) {
	if strings.contains(value,"\x00") { return false,"NUL in spawn role" }
	append(dst,..transmute([]byte)value)
	append(dst,0)
	return value == "player",""
}

// Record both the authored centre used by tags and the feet used by players.
markers :: proc(brushes: []kv3.Document, preview,sky: bool) -> ([]byte,string) {
	out: [dynamic]byte
	player := false
	for d in brushes {
		id := identifier(d,0,"id")
		if id == 0 { return nil,"missing spawn id" }
		p,ok := position(d)
		if !ok { return nil,"missing spawn position" }
		yaw := source.number(d,"yaw",180+source.number(d,"dir",0)*90)*(math.PI/180)
		foot := p.y
		if lo,hi,bounded := bounds(d); bounded {
			foot = 0 if lo.y < 0 && hi.y >= 0 else max(lo.y,p.y-0.5)
		}
		if sky { foot -= 2 }
		start := len(out)
		resize(&out,start+28)
		le.put_u32(out[start+4:],.Little,id)
		mesh.put_point(out[start+8:],p)
		mesh.put_float(out[start+20:],f32(yaw))
		mesh.put_float(out[start+24:],f32(foot))
		found,err := tags(&out,kv3.text(d,0,"role","player"))
		if err != "" { return nil,err }
		player ||= found
		if i := kv3.get(d,0,"tags"); i >= 0 && d[i].kind == .Array {
			for j := i+1; j < d[i].next; j = d[j].next {
				if tag,valid := kv3.as_string(d,j); valid {
					found,err = tags(&out,tag)
					if err != "" { return nil,err }
					player ||= found
				}
			}
		}
		le.put_u32(out[start:],.Little,u32(len(out)-start))
	}
	if !preview && !player { return nil,"no player spawn" }
	return out[:],""
}

Endpoint :: struct {
	id: u32,
	kind: Kind,
	terminal, output_offset: Point,
	path, jack, group: string,
	floor, height, travel, yaw: f64,
	flags: u32,
}

// Bind by the authored group and validate the complete set of stops.
// Order and brush IDs may change when the document is recompiled.
@(private)
check_lifts :: proc(graph: []Endpoint) -> string {
	for car,i in graph {
		if car.kind != .Slide || car.flags == 0 { continue }
		found := false
		ground,top := false,false
		for other,j in graph {
			if i == j || other.kind != .Slide || other.flags == 0 || other.group != car.group { continue }
			if other.flags == car.flags {
				if car.flags == archive.LIFT_CAR { return "duplicate car in lift group" }
				if other.floor == car.floor || other.height == car.height { return "duplicate lift stop" }
				continue
			}
			found = true
			if car.flags != archive.LIFT_CAR { continue }
			dy := other.height-car.height
			if dy < 0 || dy > car.travel { return "landing outside lift travel" }
			ground ||= dy == 0
			top ||= dy == car.travel
		}
		if !found { return "unpaired lift actuator" }
		if car.flags == archive.LIFT_CAR && !(ground && top) { return "missing lift endpoint" }
	}
	return ""
}

// Authored references may point forward. Resolve them once in source
// order, after all actor slots and terminals have been assigned.
connect :: proc(b: ^props.Builder, graph: []Endpoint, d: kv3.Document, pins: [][]string, follows: []u32) -> ([]byte,string) {
	if err := check_lifts(graph); err != "" { return nil,err }
	slots: map[u32]int
	paths: map[string]int
	lamp := false
	for e,i in graph {
		if e.id in slots { return nil,fmt.aprintf("duplicate entity %d",e.id) }
		slots[e.id] = i
		#partial switch e.kind {
		case .Lamp:
			if lamp { return nil,"more than one independent switched light in room" }
			lamp = true
		case .Path:
			paths[e.path] = i
		}
	}
	for e,i in graph {
		if e.kind != .Follow { continue }
		j,ok := paths[e.path]
		if !ok { return nil,fmt.aprintf("missing path %s",e.path) }
		follows[i] = u32(j)
	}
	if len(d) == 0 || d[0].kind != .Array { return nil,"" }
	out: [dynamic]byte
	used: map[string]bool
	bound: map[int]bool
	for i := 1; i < d[0].next; i = d[i].next {
		from,to := identifier(d,i,"from_brush"),identifier(d,i,"to_brush")
		if from == 0 { return nil,"expected a positive from_brush" }
		if to == 0 { return nil,"expected a positive to_brush" }
		src,has_src := slots[from]
		dst,has_dst := slots[to]
		if !has_src && !has_dst { continue }
		if !has_src { return nil,fmt.aprintf("missing wire source %d",from) }
		if !has_dst { return nil,fmt.aprintf("missing wire target %d",to) }
		a,z := graph[src],graph[dst]
		name,port := kv3.text(d,i,"id"),kv3.text(d,i,"to_port")
		valid := z.kind == .Slide && z.flags == 0 && port == "open" || z.kind == .Lamp && port == "power"
		if name in used || a.kind != .Panel { return nil,fmt.aprintf("invalid connection %s",name) }
		used[name] = true
		pin := -1
		request := kv3.text(d,i,"from_port")
		switch kv3.text(d,i,"mode") {
		case "patch":
            inlet := source.number(d,"inlet",-1,i)
            tap := source.number(d,"tap",0,i)
            if archive.panel_flags(a.flags) & archive.STUDIO == 0 || z.kind != .Panel || archive.panel_flags(z.flags) & archive.STUDIO == 0 ||
               inlet < 0 || inlet > (4 if z.flags & archive.PANEL_SUM != 0 else 1) || tap < 0 || tap > 4 ||
               inlet != math.floor(inlet) || tap != math.floor(tap) { return nil,"invalid patch jack" }
            level := source.number(d,"level",-1,i)
            main := source.number(d,"master",-1,i)
            if level < -1 || level > 127 || main < -1 || main > 127 ||
               level != math.floor(level) || main != math.floor(main) { return nil,"invalid mixer level" }
            pin = archive.PATCH_BUS + int(inlet)*8 + int(tap) + (int(level)+1)*64 + (int(main)+1)*16384
		case "gpio":
			if valid && src < len(pins) {
				for label,k in pins[src] { if label == request { pin = k; break } }
			}
		case "bus":
			if request == "" || request != a.jack || a.flags & archive.PANEL_BUS == 0 { return nil,"missing panel jack" }
			if z.kind == .Slide && z.flags == archive.LIFT_CAR && port == "selector" && a.flags & archive.PANEL_SELECTOR != 0 {
				if src in bound || dst in bound { return nil,"duplicate lift circuit" }
				bound[src],bound[dst] = true,true
				pin = archive.LIFT_BUS
				stops: u16
				for gate in graph {
					if gate.kind == .Slide && gate.flags == archive.LIFT_GATE && gate.group == z.group {
						stops |= 1<<u16(gate.floor)
					}
				}
				selector(b,u32(src+2),a.terminal,a.yaw,stops)
			} else if z.kind == .Panel {
				if src == dst && a.flags & archive.PANEL_GANTRY != 0 {
					if port == "servo_bus" { pin = archive.SERVO_BUS }
					if port == "rail_bus" { pin = archive.RAIL_BUS }
				} else if port == z.jack && z.flags & archive.PANEL_BUS != 0 {
					pin = archive.PACKET_LINK
				}
			}
		}
		if pin < 0 { return nil,fmt.aprintf("invalid output on %s",name) }
		ok := len(name) > 0 && len(name) < 32
		for c in transmute([]byte)name { ok &&= panel.alphanumeric(c) || c == '_' || c == '-' }
		if !ok { return nil,fmt.aprintf("invalid room name %q",name) }
		start := len(out)
		owner := 0x8000_0000 | u32(start/44)
		resize(&out,start+44)
		for n,k in ([3]int{src,dst,pin}) { le.put_u32(out[start+4*k:],.Little,u32(n)) }
		copy(out[start+12:],name)
		if pin >= archive.PATCH_BUS { continue }
        // Internal drives have no external cable unless the map routes one.
        if (pin == archive.SERVO_BUS || pin == archive.RAIL_BUS) && kv3.get(d,i,"waypoints") < 0 { continue }
        if pin == archive.PACKET_LINK && archive.panel_flags(a.flags) & archive.STUDIO != 0 && archive.panel_flags(z.flags) & archive.STUDIO != 0 { continue }
        last := a.terminal
        if pin == archive.PACKET_LINK && kv3.text(d,i,"style") == "cord" {
            points := make([dynamic]Point)
            append(&points,last+a.output_offset)
            if pts := kv3.get(d,i,"waypoints"); pts >= 0 && d[pts].kind == .Array {
                for j := pts+1; j < d[pts].next; j = d[j].next {
                    if p,point_ok := source.point(d,j); point_ok { append(&points,p) }
                }
            }
            append(&points,z.terminal)
            props.cord(b,owner,points[:],kv3.text(d,i,"sleeve"))
            continue
        }
		if pts := kv3.get(d,i,"waypoints"); pts >= 0 && d[pts].kind == .Array {
			for j := pts+1; j < d[pts].next; j = d[j].next {
				if p,point_ok := source.point(d,j); point_ok {
					props.conduit(b,owner,last,p)
					last = p
				}
			}
		}
		if src == dst && last == z.terminal {
			bend := last+Point{-0.14,-0.42,0.08}
			props.conduit(b,owner,last,bend)
			last = bend
		}
		if src == dst { props.conduit(b,owner,last,z.terminal-Point{0,0.52,0.12}) }
		else { props.conduit(b,owner,last,z.terminal) }
	}
	return out[:],""
}
