// Geometry follows the same FBRA owner as the physical controls. Static
// cabinets share batches. The gantry and tool move on separate axes.
package actors

import "core:fmt"
import "core:strings"
import "../../core/kv3"
import "../props"
import "../archive"
import "../material"
import "../mesh"
import "../source"

Cabinet :: struct {
	builder: ^props.Builder,
	slot: u32,
	origin, rotation: Point,
	contacts: ^[dynamic]byte,
	metal,wood,stock: u32,
    mobile: bool,
}

@(private)
place :: proc(c: Cabinet,p: Point) -> Point {
	return c.origin+source.rotate(p,c.rotation)
}

@(private)
part :: proc(c: Cabinet,p,extent,paint: Point, channel: u32 = 0, solid := false, wood := false) {
	owner := c.slot|(channel<<16) if channel != 0 else 0
	if c.mobile && channel == 0 { owner = c.slot|(archive.CASEWORK<<16) }
    tile := c.wood if wood else c.metal
	if channel == archive.STOCK || channel == archive.SCRAP { tile = c.stock }
	props.block(c.builder,owner,place(c,p),extent,paint,c.rotation,tile=tile)
	if solid && !c.mobile { contact_box(c,p,extent) }
}

// The uncut blank shares the cutter's top origin, grain and through-depth.
@(private)
blank :: proc(c: Cabinet, top, size: Point, scale: f64, paint: Point) {
    dst := props.batch(c.builder,c.slot|(archive.STOCK<<16),c.stock)
    hi := Point{size.x/2,0,size.z/2}
    for axis,k in props.Axes {
        for sign in ([2]f64{-1,1}) {
            n := axis*sign
            local := props.box_face(hi-size,hi,n,k)
            world: [4]Point
            for p,i in local { world[i] = place(c,top+p*scale) }
            data := props.quad(dst,world,source.rotate(n,c.rotation),paint)
            for p,i in local {
                mesh.put_stock_uv(data[36*i+24:],cast([3]f32)(p.xzy*10))
                if c.stock & archive.UV_FINISH != 0 {
                    data[36*i+35] = mesh.stock_depth(f32(p.y),f32(size.y))
                }
            }
        }
    }
}

// Compose these planes in the same local frame as their rendered part.
@(private)
contact_box :: proc(c: Cabinet,center,size: Point,rot: Point = {}) {
	for axis,k in props.Axes {
		for sign in ([2]f64{-1,1}) {
			n := axis*sign
			points := props.box_face(-size*0.5,size*0.5,n,k)
			for &v in points { v = place(c,center+source.rotate(v,rot)) }
			face: [96]byte
			used := mesh.collide(face[:],points[:],source.rotate(source.rotate(n,rot),c.rotation))
			append(c.contacts,..face[:used])
		}
	}
}

@(private)
finish_key :: proc(src: Input, key: string) -> u32 {
    f := material.resolve(src.finishes,kv3.text(src.rule,0,key))
    return packed_finish(f)
}

@(private)
packed_finish :: proc(f: material.Finish) -> u32 {
    if f.slot == 0 { return f.tile }
    return archive.UV_FINISH | f.slot<<16 | f.tile
}

// A mount may specify a coating. Mass always comes from the drawing's substrate.
@(private)
drawing_surface :: proc(src: Input, drawing: int, mount := -1) -> (result: struct { tile: u32, tint: Point, density: f32 }) {
    d := src.rule
    stock := kv3.text(d,drawing,"stock_mat")
    if stock == "" { stock = kv3.text(d,0,"stock_mat") }
    substrate := material.resolve(src.finishes,stock)
    coat := kv3.text(d,mount,"finish_mat")
    if coat == "" { coat = kv3.text(d,drawing,"finish_mat") }
    surface := substrate
    if coat != "" { surface = material.resolve(src.finishes,coat) }
    result.tile = packed_finish(surface)
    result.tint = surface.tint
    result.density = substrate.density
    return
}

@(private)
instrument :: proc(out: ^Actor,b: ^props.Builder,src: Input,origin,rot: Point) -> string {
	if rot.x != 0 || rot.z != 0 { return "instrument requires a level floor" }
	c := Cabinet{builder=b,slot=src.slot,origin=origin,rotation=rot,contacts=&out.contacts}
	c.metal = finish_key(src,"frame_mat")
	c.wood = finish_key(src,"deck_mat")

	layout := kv3.text(src.rule,0,"panel_layout")
	if layout != "sum" && layout != "synth" && layout != "fx" && layout != "monitor" && layout != "gantry" && layout != "rack" && layout != "sequencer" && layout != "keyboard" && layout != "module" && layout != "sampler" && layout != "midi_cv" && layout != "cv_voice" && layout != "landing_selector" { return "unknown panel layout" }
	out.target = src.board.id
	out.flags = archive.PANEL_SCREEN | archive.PANEL_BUS
	switches,jacks := 0,0
    legends: [5]string
	hint: strings.Builder
	for chip in src.board.chips {
		if chip.kind == .Switch {
            if switches > 0 && switches <= len(legends) { legends[switches-1] = chip.label }
			if switches > 0 && switches <= 9 {
				fmt.sbprintf(&hint,"%d %s  ",switches,chip.label)
			}
			switches += 1
		}
		if chip.kind == .Nic { jacks += 1 }
	}
	if switches < 1 || switches > 33 || jacks != 1 { return "expected power and one packet jack" }
	out.peripheral.switches = u32(switches-1)
	strings.write_string(&hint,"P Power")
	if len(strings.to_string(hint)) >= archive.PANEL_HINT { return "panel key labels exceed hint length" }
	copy(out.peripheral.hint[:],strings.to_string(hint))
	initial := source.number(src.brush,"initial_switches",source.number(src.rule,"initial_switches",0))
	if initial < 0 || initial > f64(max(u32)) || u64(initial)>>out.peripheral.switches != 0 { return "invalid switch mask" }
	out.peripheral.initial = u32(initial)
	iron := Point{0.088,0.102,0.113}
	steel := Point{0.47,0.53,0.54}
	bone := Point{0.78,0.78,0.68}
	red := Point{0.95,0.19,0.046}
	gold := Point{0.97,0.53,0.055}
	scale := source.number(src.rule,"world_scale",1)*0.001
	width,depth := 1.52,0.84
	console := Point{0,1.62,0.44}
    sw := source.number(src.rule,"screen_width",0.60)
    trim := 1.0
	if layout == "landing_selector" {
		out.flags |= archive.PANEL_SELECTOR
		out.terminal = origin
		out.low,out.high = 0.36,0.30
		ext := Point{abs(out.axis.z)*1.7+0.1,0.65,abs(out.axis.x)*1.7+0.1}
		out.lo,out.hi = origin-ext,origin+ext
		return ""
	}
	if layout == "gantry" {
		out.flags |= archive.PANEL_GANTRY
		size,ok := vector(src.rule,"envelope_mm")
		if !ok || size.x <= 0 || size.y <= 0 || scale <= 0 { return "invalid gantry" }
		rom,err := mounted_job(src.rule,size)
		if err != "" { return err }
		out.peripheral.rom = rom
		// Metres per encoder unit. Store this with the actor, not the firmware.
		drawing := kv3.get(src.rule,0,"mounted_part")
		stock,_ := vector(src.rule,"stock_mm",drawing)
		radius := source.number(src.rule,"endmill_r_mm",0,drawing)
		out.low,out.high = scale/10,radius*10
        surface := drawing_surface(src,drawing)
        c.stock = surface.tile
        finish := surface.tint
        code := kv3.text(src.rule,drawing,"code")
        if len(code) == 0 || len(code) >= archive.PART_CODE { return "invalid mounted part code" }
        copy(out.peripheral.code[:],code)
        width,depth = size.x*scale+0.8,size.y*scale+0.48

        deck := source.number(src.rule,"deck_mm",32)*scale
        base := 1.04-deck
        // The primary readout sits on the bench. The board owns pixel aspect.
        console = {-width*0.5,base+0.41,depth*0.5}
        displays := source.elements(src.rule,"displays")
        if len(displays)>0 {
            face := displays[0]
            at,valid := vector(face,"pos")
            k := kv3.get(face,0,"size_m")
            if k<0 || face[k].kind!=.Vec2 { return "invalid readout mount" }
            bounds := face[k].value.vector.xy
            sw = min(bounds.x,bounds.y*f64(src.board.screen.x)/max(1,f64(src.board.screen.y)))
            if !(sw>0 && (!valid || at.y>bounds.y/2)) { return "invalid readout size" }
            if valid { console = at+Point{0,base,0} }
        }
        trim = sw/1.4
        fit := Gantry_Fit{underside=base-0.08,face=base}
        if e := assemble(c,out,src,base,&fit); e != "" { return e }
        frame_w,frame_d := width,depth
        if fit.deck.y>0 {
            frame_w,frame_d=fit.deck.x,fit.deck.z
            if frame_w<=0.28 || frame_d<=0.30 || fit.underside<=0.24 { return "insufficient worktop clearance" }
        }
        top := 1.04+stock.y*scale
        center := Point{0,top,0}
        out.peripheral.stock_origin = cast([3]f32)(place(c,center))
        out.peripheral.stock_density = surface.density
        out.peripheral.stock_color = cast([3]f32)(finish)
        blank(c,center,stock,scale,finish)
        // Offcuts use the same finish as the stock.
        part(c,center,{0.01,0.01,0.01},finish,archive.SCRAP)
        // Aluminium extrusion, feet and the bearing ways under the cut plates.
        span := source.number(src.rule,"rail_mm",235)*scale
        bridge := source.number(src.rule,"cross_mm",218)*scale
        for side in ([2]f64{-1,1}) {
            z := side*(frame_d*0.5-0.11)
            for x in ([2]f64{-1,1}) {
                p := x*(frame_w*0.5-0.1)
                part(c,{p,fit.underside*0.5,z},{0.064,fit.underside,0.064},steel,solid=true)
                part(c,{p,0.03,z},{0.09,0.06,0.09},iron)
            }
            for y in ([2]f64{0.14,fit.underside-0.029}) {
                part(c,{0,y,z},{frame_w-0.14,0.058,0.055},steel,solid=true)
                part(c,{0,y,z+0.029},{frame_w-0.16,0.012,0.004},iron)
                part(c,{side*(frame_w*0.5-0.1),y,0},{0.06,0.058,frame_d-0.2},steel,solid=true)
            }
            part(c,{span*side,base+0.055,0},{0.058,0.11,depth-0.13},steel,solid=true)
            part(c,{span*side,base+0.115,0},{0.026,0.018,depth-0.1},iron)
            for i in 0..<12 {
                part(c,{span*side,base+0.126,(f64(i)/11-0.5)*(depth-0.19)},{0.013,0.004,0.013},steel)
            }
            part(c,{0,base+bridge+side*0.06,-60*scale},{span*2,0.026,0.032},iron,archive.GANTRY)
        }
        if fit.deck.y>0 {
            // Tie the bearing ways into the stand even during a worktop change.
            for side in ([2]f64{-1,1}) {
                x := side*span
                part(c,{x,fit.underside-0.035,0},{0.086,0.07,frame_d-0.275},iron,solid=true)
                part(c,{0,fit.underside-0.035,side*size.y*scale/2},{2*span-0.086,0.07,0.064},steel,solid=true)
            }
        }
        if deck == 0 {
            part(c,{0,base-0.04,0},{width,0.08,depth},{0.36,0.39,0.39},solid=true)
            for i in -6..=6 { part(c,{span*f64(i)/7,base+0.001,0},{0.007,0.002,depth},iron) }
            part(c,{0,base+bridge,-98*scale},{span*2,0.114,0.064},steel,archive.GANTRY)
        }
        part(c,{0,base+bridge,-0.018},{0.14,0.27,0.104},iron,archive.CARRIAGE)
        for i in 0..<7 { part(c,{0,base+bridge+0.025*f64(i),0.037},{0.125,0.006,0.018},steel,archive.CARRIAGE) }
        if fit.radius==0 { fit.radius,fit.clamp_y=0.045,top+0.23 }
        if fit.clamp_y-top < fit.radius*2.45 { return "stock too tall for spindle clamp" }
        spindle(c,top,fit.radius,fit.clamp_y,radius*scale,steel,iron)
        if fit.opening.x>0 {
            if switches!=1 { return "inset requires a single power key" }
            return inset_readout(c,out,fit,sw,sw*f64(src.board.screen.y)/max(1,f64(src.board.screen.x)))
        }
        rise := console.y-fit.face
        post := Point{console.x,fit.face,console.z-0.09*trim}
        part(c,post+Point{0,rise*0.5,0},{0.044,rise,0.044},iron,solid=true)
        part(c,post+Point{0,0.006,0},{0.115,0.012,0.095},iron)
    } else if layout != "rack" {
        switch layout {
        case "sum":
            out.flags |= archive.PANEL_SUM
            if kv3.text(src.brush,0,"audio_return")=="monitors" { out.flags |= archive.STITCH_RETURN }
        case "synth": out.flags |= archive.PANEL_SYNTH
        case "keyboard": out.flags |= archive.PANEL_KEYS
        case "sampler": out.flags |= archive.PANEL_MIXER | archive.SAMPLER
        case "midi_cv": out.flags |= archive.PANEL_MIXER | archive.CV_SEND
        case "cv_voice": out.flags |= archive.PANEL_MIXER | archive.CV_RECEIVE
        case "module": out.flags |= archive.PANEL_MIXER
        case "fx": out.flags |= archive.PANEL_FX
        case "monitor": out.flags |= archive.PANEL_MONITOR
        case "sequencer": out.flags |= archive.PANEL_TRACK
        }
        if layout != "keyboard" && layout != "monitor" { c.origin.y -= 0.32 }
        wall := kv3.text(src.brush,0,"mount") == "wall" && out.flags & archive.RACKABLE != 0
        if wall { out.flags |= archive.PANEL_WALL }
        if layout == "sequencer" {
            ports := kv3.text(src.brush,0,"midi_channels")
            if lanes := kv3.text(src.brush,0,"insert_lanes"); len(lanes)>0 {
                ports = lanes
                out.flags |= archive.PANEL_INSERTS
            }
            if groups := kv3.text(src.brush,0,"midi_groups"); len(groups)>0 {
                if len(ports)>0 { return "choose MIDI groups or individual channels" }
                out.flags |= archive.MIDI_GROUPS
                jack := 0
                for ch in groups {
                    if ch == '/' { jack += 1; continue }
                    n := strings.index_byte("0123456789ABCDEF",u8(ch))
                    if n < 0 || jack >= 4 { return "invalid MIDI group" }
                    out.peripheral.groups[jack] |= u16le(1 << uint(n))
                }
                if jack != 3 { return "expected four MIDI groups" }
            }
            if len(ports) > 0 {
                if len(ports) != 4 { return "expected four hexadecimal tap addresses" }
                out.flags |= archive.PANEL_CHANNELS
                for ch,i in ports {
                    n := strings.index_byte("0123456789ABCDEF",u8(ch))
                    if n < 0 { return "invalid tap address" }
                    out.flags |= u32(n) << u32(16+4*i)
                }
            }
        }
        width,depth,console = workstation(c,layout,wall,kv3.text(src.brush,0,"port_labels"),layout=="sum" && out.flags & archive.STITCH_RETURN!=0)
        c.mobile = true
        studio_bounds(out,c,width,depth,layout)
        if layout == "keyboard" || layout == "monitor" { return "" }
	} else {
		part(c,{0,0.68,0},{width,1.36,depth},iron,solid=true)
		part(c,{0,1.42,0},{width,0.06,depth+0.18},bone)
		for side in ([2]f64{-1,1}) {
			x := side*0.63
			part(c,{x,1.68,0},{0.23,0.47,0.6},steel)
			for row in 0..<8 { part(c,{x,1.53+0.046*f64(row),0.307},{0.19,0.026,0.02},iron) }
		}
		for row in 0..<7 { part(c,{0,0.38+0.085*f64(row),0.424},{1.25,0.04,0.02},steel) }
		console.y = 1.79
	}
    owner := u32(0)
    if c.mobile { owner = c.slot|(archive.CASEWORK<<16) }

    if !(sw > 0) { return "invalid panel width" }
    sh := sw*f64(src.board.screen.y)/max(1,f64(src.board.screen.x))
    case_w,case_h := sw+0.32*trim,max(0.60*trim,sh+0.15*trim)
    edge := case_w*0.5-0.125*trim
    part(c,console-Point{0,0,0.06*trim},{case_w,case_h,0.18*trim},iron,solid=true)
    part(c,console+Point{0,0,0.034*trim},{case_w-0.032*trim,case_h-0.032*trim,0.024*trim},iron if c.mobile else bone)
    p := console+Point{-0.095*trim,0.023*trim,0.055*trim}
    rim(c,owner,p,{sw,sh},0.018*trim,0.024*trim,iron)
    fasteners(c,owner,console+Point{0,0,0.047*trim},{case_w-0.082*trim,case_h-0.082*trim},0.013*trim)
	corners: [4]Point
	for uv,i in ([4][2]f64{{-0.5,-0.5},{0.5,-0.5},{0.5,0.5},{-0.5,0.5}}) {
		corners[i] = place(c,p+Point{uv.x*sw,uv.y*sh,0.009*trim})
	}
	props.quad(props.batch(b,src.slot|(archive.DISPLAY<<16),props.BOARD_CRT),corners,out.axis,{1,1,1})
	props.label(b,owner,place(c,console+Point{-0.095*trim,-case_h/2+0.056*trim,0.05*trim}),rot,{0.63*trim,0.068*trim},kv3.text(src.rule,0,"model"))
	part(c,console+Point{edge,0.17*trim,0.055*trim},{0.13*trim,0.09*trim,0.035*trim},red,archive.POWER_KEY)
	if switches > 1 { part(c,console+Point{edge,-0.055*trim,0.055*trim},{0.18*trim,0.26*trim,0.025*trim},iron) }
	for row in 0..<(0 if layout == "monitor" || layout == "sum" else min(5,switches-1)) {
		part(c,console+Point{edge,0.03*trim-0.058*trim*f64(row),0.078*trim},{0.13*trim,0.035*trim,0.03*trim},gold,archive.FIRST_BUTTON+u32(row))
        if c.mobile { props.label(b,owner,place(c,console+Point{edge,0.03*trim-0.058*trim*f64(row),0.095*trim}),rot,{0.105*trim,0.033*trim},legends[row]) }
	}
    if c.mobile { return "" }
    out.terminal = place(c,console+Point{edge,-case_h/2,-0.04*trim})
    center := place(c,console)
	ext := Point{abs(out.axis.z)*(case_w*0.5+0.01*trim)+abs(out.axis.x)*0.12*trim,case_h*0.5+0.02*trim,abs(out.axis.x)*(case_w*0.5+0.01*trim)+abs(out.axis.z)*0.12*trim}
	out.lo,out.hi = center-ext,center+ext
	if layout != "gantry" { out.low,out.high = width,depth }
    return ""
}
