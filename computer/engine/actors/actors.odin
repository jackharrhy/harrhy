// Resolve a source object to a runtime actor and its owned geometry.
// A missing rule means the object may still have static children.
package actors

import "core:math"
import "../../core/kv3"
import "../props"
import "../material"
import "../archive"
import "../panel"
import "../irradiance"
import "../source"

Point :: props.Point
Kind :: enum u32 { None, Travel, Warp, Pull, Glass, Slide, Lamp, Panel, Path, Follow, Current, Workspace }

Actor :: struct {
	id: u32,
	kind: Kind,
	flags: u32,
	lo,hi,axis: Point,
	rate,low,high: f64,
	terminal, output_offset: Point,
	target,mode,role,path: string,
	peripheral: archive.Peripheral,
	contacts: [dynamic]byte,
}

Input :: struct {
	brush,rule: kv3.Document,
	finishes: material.Resolver,
	board: ^panel.Board,
	points: []Point,
	path: string,
	slot: u32,
	external,display: bool,
}

identifier :: source.identifier
vector :: source.vector
bounds :: source.bounds
position :: source.position

@(private)
flag :: proc(d: kv3.Document, i: int, key: string, fallback := false) -> bool {
	j := kv3.get(d,i,key)
	return d[j].value.integer != 0 if j >= 0 && d[j].kind == .Bool else fallback
}

@(private)
brush_actor :: proc(out: ^Actor, b: ^props.Builder, src: Input) -> string {
	d,rule := src.brush,src.rule
	behavior := kv3.text(rule,0,"behavior")
	params := max(0,kv3.get(d,0,"params"))
	follow := behavior == "follow"
	path := kv3.text(d,params,"path_id")
	if len(rule) == 0 || (follow && path == "") { return "" }
	origin: Point
	if !follow {
		ok: bool
		origin,ok = position(d)
		if !ok { return "missing actor origin" }
	}
	rot,_ := vector(d,"rot")
	if len(src.points) == 0 { return "empty interactive brush" }
	for p,i in src.points {
		v := origin+source.rotate(p,rot)
		if i == 0 { out.lo,out.hi = v,v }
		for x,k in v {
			out.lo[k],out.hi[k] = min(out.lo[k],x),max(out.hi[k],x)
		}
	}
	ext := out.hi-out.lo
	for length in ext {
		if length <= 0 { return "empty interactive brush" }
	}
	short := 0 if ext.x < ext.z else 2
	out.axis[short] = 1
	switch behavior {
	case "follow":
		out.kind,out.path = .Follow,path
		out.flags = u32(flag(d,params,"reverse")) |
		            u32(flag(d,params,"ping_pong"))<<1 |
		            u32(flag(d,params,"face_path",true))<<2 |
		            u32(flag(d,params,"snap_terrain"))<<3
		out.axis = {source.number(d,"offset",0,params),source.number(d,"lane_offset",0,params),
		            source.number(d,"y_offset",0,params)}
		out.rate = source.number(d,"speed",12,params)
		out.low = source.number(d,"hide_margin",0,params)
		if !(out.rate >= 0 && out.rate <= 120) { return "invalid follower speed" }
		switch kv3.text(d,0,"physics") {
		case "","none","kinematic":
		case: return "a follower needs none or kinematic physics"
		}
	case "pull":
		out.kind = .Pull
		out.rate = 1/max(0.05,source.number(d,"m_pull_time",source.number(rule,"seconds",0.5),params))
		out.low = source.number(d,"m_burst_speed",source.number(rule,"impact",14),params)
		out.high = source.number(rule,"relax",2)
		if source.number(d,"m_handle_on_back",0,params) != 0 { out.axis[short] = -1 }
		props.door(b,src.slot,out.lo,out.hi,out.axis,short)
	case "glass":
		out.kind = .Glass
		out.low = source.number(d,"m_break_speed",source.number(rule,"impact",4),params)
		props.glass(b,src.slot,out.lo,out.hi,short)
	case: return "unknown interactive behavior"
	}
	return ""
}

@(private)
actuator :: proc(out: ^Actor, b: ^props.Builder, d: kv3.Document, slot: u32) -> string {
	spec := kv3.get(d,0,"actuator")
	if spec < 0 { return "" }
	ok: bool
	out.terminal,ok = vector(d,"terminal_pos",spec)
	if !ok { out.terminal,ok = position(d) }
	if !ok { return "missing actuator position" }
	switch kv3.text(d,spec,"kind") {
	case "workspace":
		size, sized := vector(d,"size")
		model:=kv3.text(d,0,"kind")=="model"
		if !model && (kv3.text(d,0,"kind") != "print" || !sized || min(size.x,size.y,size.z) <= 0) {
			return "a workspace needs a screen or a model image material"
		}
		rot,_ := vector(d,"rot")
		out.kind,out.target = .Workspace,kv3.text(d,spec,"canvas")
		if len(out.target) == 0 || len(out.target) > 31 { return "invalid canvas name" }
		for c in out.target {
			if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-') { return "invalid canvas name" }
		}
		if model {
			// The model compiler supplies bounds from the bound material triangles.
			out.high=source.number(d,"layout_height",800,spec)
			if !(out.high>=64 && out.high<=16384) {return "invalid workspace height"}
			return ""
		}
		half := Point{}
		for i in 0..<3 {
			edge := Point{}
			edge[i] = size[i]*0.5
			for x,k in source.rotate(edge,rot) { half[k] += abs(x) }
		}
		out.lo,out.hi = out.terminal-half,out.terminal+half
        out.high = source.number(d,"layout_height",size.y*200,spec)
        // The viewport protocol takes logical dimensions. Pixel density is local.
        if !(out.high>=64 && out.high<=16384 && out.high*size.x/size.y>=64 && out.high*size.x/size.y<=16384) {
            return "workstation layout outside the viewport protocol"
        }
		image:=props.batch(b,slot,archive.INPUT_IMAGE)
		image.input="mnt/display/main"
		if spec_image:=kv3.get(d,0,"image"); spec_image>=0 {
			image.input=kv3.text(d,spec_image,"source")
			if !archive.valid_image_binding(image.input) {return "invalid workspace image source"}
		}
		props.plaque(image,out.terminal+source.rotate(Point{0,0,size.z/2+0.004},rot),rot,size.x,size.y,{1,1,1})
		return ""
	case "lift_car", "lift_gate", "door_slide":
		out.kind = .Slide
		out.lo,out.hi,ok = bounds(d)
		if !ok { return "missing door bounds" }
		out.axis,ok = vector(d,"axis",spec)
		if !ok { return "missing travel axis" }
		out.rate = max(0.1,source.number(d,"speed",1.8,spec))
		if kv3.text(d,spec,"kind") == "door_slide" {
			out.low = source.number(d,"approach_distance",0,spec)
			if out.low < 0 { return "negative door approach distance" }
            // Signed horizontal axis in the slide record. Zero preserves two-sided sensing.
            switch kv3.text(d,spec,"approach_side") {
            case "", "both":
            case "+x": out.high = 1
            case "-x": out.high = -1
            case "+z": out.high = 2
            case "-z": out.high = -2
            case: return "invalid door approach side"
            }
            if out.high != 0 && out.low == 0 { return "door approach side needs distance" }
		} else {
			out.target = kv3.text(d,spec,"group")
			if out.target == "" { return "lift requires a group" }
			if kv3.text(d,spec,"kind") == "lift_car" {
				if out.axis.y <= 0 || out.axis.x != 0 || out.axis.z != 0 { return "expected vertical lift travel" }
				out.flags = archive.LIFT_CAR
				if kv3.text(d,0,"kind") == "cylinder" {
					span := out.hi-out.lo
					if abs(span.x-span.z) > 0.001 { return "expected a round platform" }
					out.high = span.x*0.5
				}
				return ""
			}
			out.flags = archive.LIFT_GATE
			out.low = source.number(d,"floor",0,spec)
			if out.low < 1 || out.low > 9 || out.low != f64(int(out.low)) ||
			   out.axis == {} { return "invalid landing" }
			props.block(b,0,out.terminal,{0.20,0.32,0.09},{0.93,0.58,0.13})
			return ""
		}
	case "light_relay":
		out.kind = .Lamp
		out.lo,ok = position(d)
		if !ok { return "missing lamp position" }
		out.hi = out.lo
		out.rate = max(0.2,source.number(d,"speed",3.5,spec))
		out.low = source.number(d,"off_energy",0,spec)
		out.high = source.number(d,"on_energy",1,spec)
		props.block(b,slot,out.lo,{0.46,0.07,0.19},{1,0.87,0.66})
	case: return "unknown actuator"
	}
	props.block(b,0,out.terminal,{0.08,0.18,0.26},{0.18,0.20,0.22})
	props.block(b,slot|(1<<16),out.terminal,{0.09,0.064,0.15},{1,1,1})
	return ""
}

@(private)
wall :: proc(out: ^Actor, b: ^props.Builder, src: Input, light: irradiance.View) -> string {
	board,rule := src.board,src.rule
	if board == nil { return "" }
	origin,ok := position(src.brush)
	if !ok { return "missing panel origin" }
	rot,_ := vector(src.brush,"rot")
	// An exhibit is an unpowered PCB with no controller or input port.
	if kv3.flag(src.brush,0,"exhibit") {
		scale := source.number(src.brush,"mm_scale",source.number(rule,"mm_scale",0.008))
		if drawing := kv3.get(rule,0,"fascia"); drawing >= 0 {
			return exhibit_panel(src,Cabinet{builder=b,origin=origin,rotation=rot},drawing,scale)
		}
		layout := board^
		layout.screen = {}
		_,_,err := panel.build(b,src.slot,origin,rot,scale,&layout,true,"",light)
		return err
	}
	out.kind = .Panel
	out.axis = source.rotate(props.Z,rot)
	out.rate = rot.y*(math.PI/180)
	if kv3.text(rule,0,"kind") != "board_wall" {
		return instrument(out,b,src,origin,rot)
	}
	scale := source.number(rule,"mm_scale",0.004)*source.number(rule,"world_scale",1)
	out.low,out.high = f64(board.size.x)*scale,f64(board.size.y)*scale
	housing := kv3.text(rule,0,"enclosure")
	exposed := housing == "bare_pcb" || housing == "open_back"
	bounds,keys,err := panel.build(b,src.slot,origin,rot,scale,board,exposed,kv3.text(rule,0,"portal_jack"),light)
	if err != "" { return err }
	out.lo,out.hi,out.terminal = bounds.lo,bounds.hi,bounds.terminal
	if exposed {
		out.flags = 1
		if board.screen.x != 0 { out.flags = 2 | u32(source.flag(rule,"start_exploded",false))<<2 }
		out.target = kv3.text(rule,0,"board_preset")
	} else {
		out.target = keys
	}
	return ""
}

lower :: proc(b: ^props.Builder, src: Input, light: irradiance.View = {}) -> (actor: Actor, screen: [4]f64, err: string) {
	if src.slot >= 65536 { return {},{},"mesh owner exceeds u16" }
	d := src.brush
	switch kv3.text(d,0,"kind") {
	case "path":
		if src.path == "" { return }
		actor.kind,actor.path = .Path,src.path
		actor.flags = u32(source.flag(d,"closed",false))
	case "portal": err = portal(&actor,b,d,src.external)
	case "trigger":
		if kv3.get(d,0,"airflow") < 0 { return }
		ok: bool
		actor.lo,actor.hi,ok = bounds(d)
		if !ok || actor.hi.x <= actor.lo.x || actor.hi.y <= actor.lo.y || actor.hi.z <= actor.lo.z { return {},{},"invalid airflow volume" }
		actor.axis,ok = vector(d,"airflow")
		if !ok || actor.axis == {} { return {},{},"expected a nonzero airflow velocity" }
		actor.kind = .Current
	case "print":
		if src.display { screen,err = display(b,d) }
		else { err = actuator(&actor,b,d,src.slot) }
	case "device": err = wall(&actor,b,src,light)
	case "ent": err = brush_actor(&actor,b,src)
	case: err = actuator(&actor,b,d,src.slot)
	}
	if err == "" && actor.kind != .None {
		actor.id = identifier(d,0,"id")
		if actor.id == 0 { err = "expected a positive id" }
	}
	return
}
