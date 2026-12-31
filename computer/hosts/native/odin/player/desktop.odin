// A projected display runs the real compositor. It has its own BIOS sessions,
// catalog and input queues and borrows only the presenter's GPU queue.
package player

import "core:strings"
import sdl "vendor:sdl3"
import assets "../../../../core/assets"
import e "../../../../core/wasm/edge"
import "core:dynlib"
import "../installed"
import "../platform"
import "../processors"
import "core:fmt"
import "../instruments"
import audio "../audio"
import "../../../../sdk/odin/pins"
import le "core:encoding/endian"
import w "../../../../core/wasm"
import session "../../../../shared/session"
import "../../../../core/projection"
import g "../graphics"
import p "../presenter"

App :: struct {
	info: w.Application,
	image: Image,
	inputs: string,
	payload: u32,
}

Display :: struct {
	system: System,
	compositor: Image,
	pack: []byte,
	apps: []App,
	size: [2]u32,
}

Parameter :: #type proc "c"(schema,index:u32)->u32

Pane :: struct {
    remote: ^Delegation,
    program: installed.Program,
    checkpoint: Checkpoint,
    parameter: Parameter,
    terminal: [32]byte,
    camera: platform.Capture,
    copy_until:u64,
    code: p.Live_Source,
    native_dsp: bool,
    pending_routes:[dynamic]string,
    asset_revision:u32,
    asset_snapshot:[]byte,
    restore_asset:[dynamic]byte,
	guest: ^w.Session,
	monitor: [dynamic]u32,
	feeds: []u32,
	stream: Stream,
	controls: Controls,
	credit: f64,
	budget: u64,
	held: [256]bool,
}

// Resolve by local catalog identity on initial boot and checkpoint restore.
// A peer supplies state, never the library or its location.
@(private)
select_executor :: proc(pane:^Pane, app:App, native:bool)->string {
    if native {
        pane.program.digest=app.image.expected
        if why:=installed.authorize(&pane.program,installed.resources(),"auto",app.info.id);why!="" {return why}
        if lib:=pane.program.library; lib!=nil {
            pane.guest.linked=pane.program.executor
            if fn,ok:=dynlib.symbol_address(lib,"fe_cart_checkpoint"); ok { pane.checkpoint=Checkpoint(fn) }
            if fn,ok:=dynlib.symbol_address(lib,"fe_cart_parameter"); ok { pane.parameter=Parameter(fn) }
        }
    }
    pane.guest.compile_guest=pane.guest.linked.init==nil
    return ""
}

Desktop :: struct {
    load_error: string,
	canvas: Canvas_View,
    display: ^Display,
	adapter: p.Adapter,
	root: Pane,
	slots: session.Slots,
	links: [dynamic]session.Wire,
	wire_file: [dynamic]byte,
	catalog: strings.Builder,
	panes: []Pane,
	generation: []u16,
	next: u32,
	frame: p.Frame,
	focus: f32,
	topology: bool,
	faults: u32,
	standalone, audible: bool,
	rack: Rack,
    field_reports:[dynamic]u32le,
    profile: string,
    checkpoint: Checkpoint,
    restored: bool,
}

@(private)
stop :: proc(pane: ^Pane) {
    disconnect(pane.remote)
	delete(pane.feeds)
	delete(pane.controls.events)
    for route in pane.pending_routes {delete(route)}
    delete(pane.pending_routes)
	release(&pane.stream)
	delete(pane.monitor)
    platform.close_capture(&pane.camera)
    delete(pane.asset_snapshot)
    delete(pane.restore_asset)
    delete(pane.code.body)
    delete(pane.code.label)
    delete(pane.code.original)
	if pane.guest!=nil { w.close(pane.guest); free(pane.guest) }
	installed.release(&pane.program)
	pane^ = {}
}

@(private)
grow :: proc(s: ^[]$T, n: int) {
    next:=make([]T,n)
    copy(next,s^)
    delete(s^)
    s^=next
}

@(private)
reserve_pane :: proc(d: ^Desktop, i: u32) {
    if int(i)<len(d.slots) { return }
    n := min(session.PORTS,max(int(i)+1,8,len(d.slots)*2))
    grow(&d.slots,n)
    grow(&d.panes,n)
    grow(&d.generation,n)
    grow(&d.frame.slots,n+1)
}

@(private)
destroy :: proc(d: ^Desktop) {
	if !store_rack(d) { fmt.eprintln("Cannot save desktop patch",d.profile) }
    delete(d.profile)
	close_rack(&d.rack)
	stop(&d.root)
	for &pane in d.panes { stop(&pane) }
	delete(d.field_reports)
    delete(d.canvas.image)
    delete(d.canvas.patch)
    delete(d.canvas.sockets)
    delete(d.frame.outputs)
    delete(d.links)
	delete(d.wire_file)
	strings.builder_destroy(&d.catalog)
	delete(d.slots); delete(d.panes); delete(d.generation); delete(d.frame.slots)
    if d.standalone { discard_display(d.display) }
	free(d)
}

@(private)
start :: proc(display: ^Display, gpu: p.Adapter, linked:=w.Linked{}, standalone:=false, audible:=false) -> (^Desktop, string) {
	d := new(Desktop)
	reserve_pane(d,0)
	d.standalone,d.audible=standalone,audible
	d.root.guest=new(w.Session)
	d.root.guest.linked=linked
    d.rack.sound=instruments.create()
    if !standalone {
        d.root.program.digest=display.compositor.expected
        if why:=installed.authorize(&d.root.program,installed.resources(),"auto","stitch");why!="" {
            destroy(d)
            return nil,why
        }
        d.root.guest.linked=d.root.program.executor
    }
    d.root.guest.compile_guest=d.root.guest.linked.init==nil
    d.rack.focus=max(u32)
	d.display, d.adapter, d.next = display, gpu, 1
	stage := w.Desktop{display.pack,u32(len(display.apps))}
	for app in display.apps {
		strings.write_string(&d.catalog,app.info.id)
		strings.write_byte(&d.catalog,'\t')
		strings.write_string(&d.catalog,app.inputs)
		strings.write_byte(&d.catalog,'\n')
	}
	image:=display.compositor
	mounts:=make([]w.Mount,len(image.mounts)+1)
	defer delete(mounts)
	copy(mounts,image.mounts)
	mounts[len(image.mounts)]={"sys/inputs",transmute([]byte)strings.to_string(d.catalog)}
	image.mounts=mounts
	if why := boot(d.root.guest,display.system,image,display.size,gpu,&stage,events=true); why != "" {
		d.standalone=false
		destroy(d)
		return nil, why
	}
	publish_wires(d)
	viewport(&d.root.controls,{display.size.x,display.size.y,100})
	for app, i in display.apps {
		info := app.info
		info.index, info.count = u32(i), stage.catalog_count
		append(&d.root.controls.events,w.Event(info))
	}
	return d, ""
}

@(private)
announce :: proc(d: ^Desktop, i: u32) {
	slot := d.slots[i]
	size := slot.size if slot.attached else [2]u32{}
	state := w.Surface{i,slot.state,slot.handle,slot.epoch,size.x,size.y,slot.app,slot.flags}
	append(&d.root.controls.events,w.Event(state))
	d.topology = true
}

@(private)
eject :: proc(d: ^Desktop, i: u32, failed: bool) {
	patch(d,{op=.Remove,src=i})
	stop(&d.panes[i])
	slot := &d.slots[i]
	if failed {
		d.faults += 1
		slot.attached, slot.state = false, session.FAULT
	} else {
		slot^ = {retired=session.retire(&d.generation[i])}
	}
	announce(d,i)
}

@(private)
publish_wires :: proc(d: ^Desktop) {
	resize(&d.wire_file,12+20*len(d.links))
	buf := d.wire_file[:]
	for n,i in ([3]u32{0x31574246,1,u32(len(d.links))}) { le.put_u32(buf[4*i:],.Little,n) }
	for w,i in d.links {
		for n,j in ([5]u32{w.src_port,w.src_pin,w.dst_port,w.dst_pin,u32(w.socket)}) {
			le.put_u32(buf[12+20*i+4*j:],.Little,n)
		}
	}
	d.root.guest.files["sys/wires.bin"] = buf
}

@(private)
patch :: proc(d: ^Desktop, edit: session.Change) {
	count := u32(len(d.links))
	if edit.op == .Connect { append(&d.links,session.Wire{}) }
	t := session.Table{d.links[:],count}
	result := session.change(&d.slots,&t,edit)
	resize(&d.links,int(t.count))
	if result.changed {
		d.topology = true
		publish_wires(d)
	}
}

@(private)
control :: proc(d: ^Desktop, cmd: g.Control, resume:[]byte=nil) {
	if cmd.op==1 && cmd.port<session.PORTS { reserve_pane(d,cmd.port) }
	decision := session.control(&d.slots,{cmd.op,cmd.port,cmd.handle,{cmd.arg0,cmd.arg1,cmd.arg2}})
	i := decision.port
	#partial switch decision.effect {
	case .Audio:
		if cmd.arg2==0 {
			d.rack.muted=cmd.arg1!=0
			d.rack.focus=cmd.arg0
		} else if d.standalone && d.audible {
			when ODIN_OS==.Darwin && #config(COMPUTER_PRESENTER,false) {
				data:[^]u8
				n:=instruments.device_report(d.rack.sound,cmd.arg2,cmd.arg1,&data)
				d.root.guest.files["sys/audio"]=data[:n]
			}
		}
    case .Socket:
        if d.standalone || cmd.arg1>=u32(len(d.canvas.sockets)) {return}
        slot:=&d.slots[i]
        jack:=&d.canvas.sockets[cmd.arg1]
        switch jack.pin {
        case pins.SPEAKER: if slot.pins&pins.AUDIO_SINK==0 {return}
        case pins.IMAGE+1: if slot.pins&pins.IMAGE_OUT==0 {return}
        case pins.IMAGE:
            kind,_:=pins.port(slot.inputs,0)
            if kind!=pins.IMAGE {return}
        case: return
        }
        d.panes[i].terminal=jack.name
	case .Link, .Unlink:
		if int(cmd.port) >= len(d.slots) || d.slots[cmd.port].handle != cmd.handle { return }
		patch(d,{.Connect if decision.effect == .Link else .Disconnect,cmd.port,cmd.arg0,cmd.arg1,cmd.arg2,-1})
	case .Launch, .Start:
        if cmd.op==7 && decision.executor==0 && d.panes[i].remote!=nil {
            if why:=resume_local(d,i,"requested");why!="" {fmt.eprintln(why);eject(d,i,true)}
            return
        }
		if decision.executor != 0 || decision.app >= u32(len(d.display.apps)) { return }
		if d.slots[i].state != session.EMPTY { eject(d,i,false) }
		if d.slots[i].retired { return }
		if d.generation[i] == 0 { d.generation[i] = 1 }
		epoch := session.allocate(&d.next)
		if epoch == 0 { return }
		opening := session.opening({port=i,generation=u32(d.generation[i]),size=decision.size})
		slot := &d.slots[i]
		slot^ = {handle=opening.handle,epoch=epoch,state=opening.state,size=opening.size,app=decision.app}
		app := &d.display.apps[decision.app]
		slot.pins = app.info.flags
		slot.inputs = app.inputs
		if app.info.flags & CONTAIN != 0 { slot.flags |= 4 }
		if app.info.flags & AUDIO != 0 { slot.flags |= 1 }
		pane := &d.panes[i]
		pane.feeds=make([]u32,int(pins.count(app.inputs)))
		pane.budget = max(u64)
		image := app.image
		mounts:=make([dynamic]w.Mount,0,len(image.mounts)+2)
		defer delete(mounts)
		append(&mounts,..image.mounts)
		if app.inputs!="" { append(&mounts,w.Mount{"mnt/inputs",transmute([]byte)app.inputs}) }
		if len(resume)>0 { append(&mounts,w.Mount{"mnt/resume/state.fgs1",resume}) }
		image.mounts=mounts[:]
		pane.guest=new(w.Session)
		if why:=select_executor(pane,app^,d.root.guest.linked.init!=nil);why!="" {
            d.load_error=why
            return
        }
        if why:=boot(pane.guest,d.display.system,image,slot.size,d.adapter,clipboard=d.standalone && app.info.flags&assets.KEYS!=0); why != "" {
			if pane.guest.linked.init!=nil {d.load_error=fmt.aprintf("native pane %s: %s",app.info.id,why);return}
            fmt.eprintln("pane",app.info.id,why)
			eject(d,i,true)
			return
		}
		if len(resume)>0 { delete_key(&pane.guest.files,"mnt/resume/state.fgs1") }
		if pane.guest.linked.init!=nil {
            if kernel:=pane.guest.files["dsp.wasm"]; len(kernel)>0 {
                pane.native_dsp=processors.available(kernel)
                if !pane.native_dsp {
                    d.load_error=fmt.aprintf("native cart %s: unregistered DSP image",app.info.id)
                    return
                }
            }
        }
		viewport(&pane.controls,{slot.size.x,slot.size.y,100})
		announce(d,i)
	case .Close:
		eject(d,i,false)
	case .Pause, .Resume:
		d.slots[i].state, d.slots[i].paused = decision.state, decision.effect == .Pause
		announce(d,i)
	}
}

@(private)
forward :: proc(d: ^Desktop, input: session.Input, data: []byte = nil) {
	event := session.route(&d.slots,input,100)
	if event.delivery == .Drop { return }
	pane := &d.panes[event.port]
	if pane.guest==nil || pane.guest.guest.vm == nil && pane.guest.linked.init==nil { return }
	c, u := &pane.controls, event.args
	switch event.delivery {
	case .Key:
		if u[0] < len(pane.held) { pane.held[u[0]] = u[1] != 0 }
		c.modifiers = u[2]
		append(&c.events,w.Event(w.Key{u[0],u[1],u[2]}))
	case .Text: text(c,string(data))
	case .Pointer:
		if event.cancel { release_input(pane); return }
		pointer(c,{pos={transmute(f32)u[0],transmute(f32)u[1]},
		           wheel={transmute(f32)u[2],transmute(f32)u[3]},buttons=u[4],kind=u[5]})
	case .Resize: viewport(c,{u[0],u[1],u[2]})
    case .Open:
        if len(data)==15 && string(data[:7])=="/panel/" ||
           len(data)==22 && string(data[:6])=="/edit/" && d.slots[event.port].pins&pins.CONTROLS!=0 {
            route:=strings.clone(string(data))
            append(&pane.pending_routes,route)
            append(&c.events,w.Event(w.Open_Route(route)))
        }
    case .Drop:
	}
}

@(private)
release_input :: proc(pane: ^Pane) {
	for &held, key in pane.held {
		if held { append(&pane.controls.events,w.Event(w.Key{u32(key),0,0})); held = false }
	}
	pane.controls.modifiers = 0
	pointer(&pane.controls,{kind=4})
}

@(private)
project_input :: proc(d: ^Desktop, source: ^Controls, size: [2]u32) {
	if d.focus <= 0 { return }
	root := &d.root
	keep := 0
	for event in source.events {
		switch ev in event {
		case w.Key:
			if ev.code != 41 {
				if ev.code < len(root.held) { root.held[ev.code] = ev.state != 0 }
				root.controls.modifiers = ev.mods
				append(&root.controls.events,event)
				continue
			}
		case w.Text:
			append(&root.controls.events,event)
			continue
		case w.Pointer:
			pos := session.Pointer{size,d.display.size,ev.pos,ev.delta,d.focus}
			if session.map_pointer(&pos) {
				pointer(&root.controls,{pos.xy,pos.delta,ev.wheel,ev.buttons,ev.kind})
			} else { pointer(&root.controls,{kind=4}) }
			continue
		case w.Viewport, w.Surface, w.Application, w.Open_Route:
		}
		source.events[keep] = event
		keep += 1
	}
	resize(&source.events,keep)
}

@(private)
step_pane :: proc(pane: ^Pane, cost: u64, parent: bool, mixer:^audio.Mixer=nil, parent_tx:^[]byte=nil, meter:^Traffic=nil) -> string {
	c := &pane.controls
	input: w.Input
	if pane.guest.ring { input = {events=c.events[:],modifiers=c.modifiers} } else { clear(&c.events) }
	tx, why := w.step(pane.guest,input,cost)
	if why != "" { return why }
	consume(c,pane.guest.received)
    if len(c.events)==0 && len(pane.pending_routes)!=0 {
        for route in pane.pending_routes {delete(route)}
        clear(&pane.pending_routes)
    }
    if issue:=record(&pane.stream,pane.guest,tx,mixer,parent=parent); issue!="" {return issue}
    if meter!=nil { measure_tx(meter,tx) }
    if parent_tx!=nil {parent_tx^=tx}
    if pane.copy_until!=0 && len(tx)>0 {
        for effect in pane.stream.submission.effects {
            if effect.kind!=.Clipboard {continue}
            valid:=sdl.GetTicks()<=pane.copy_until
            pane.copy_until=0
            if valid {
                bytes:=tx[effect.data.offset:][:effect.data.count]
                _=sdl.SetClipboardText(strings.clone_to_cstring(string(bytes),context.temp_allocator))
            }
            break
        }
    }
    return ""
}

@(private)
run_child :: proc(d: ^Desktop, i: u32, cost: u64, meter: ^Traffic) {
	pane := &d.panes[i]
    if d.slots[i].pins&pins.BENTO_OUT!=0 {
        if pane.code.connected {
            pane.guest.files["mnt/pin/name"]=transmute([]byte)pane.code.label
            pane.guest.files["mnt/pin/source"]=transmute([]byte)pane.code.original
        } else {
            delete_key(&pane.guest.files,"mnt/pin/name")
            delete_key(&pane.guest.files,"mnt/pin/source")
        }
        if pane.code.connected && pane.code.used>0 {
            pane.guest.files["mnt/pin/bento"]=pane.code.report[:pane.code.used]
        } else {delete_key(&pane.guest.files,"mnt/pin/bento")}
    }
    if d.rack.focus!=i {pane.copy_until=0}
    publish_monitor(d,pane,i)
    if d.standalone && d.audible && pane.parameter!=nil && d.display.apps[d.slots[i].app].info.id=="camera" {
        frame:=platform.capture(&pane.camera,pane.parameter(0x31444956,0)!=0)
        if len(frame)>0 {pane.guest.files["mnt/pin/video"]=frame}
        else {delete_key(&pane.guest.files,"mnt/pin/video")}
    }
	mixer:=&d.rack.sound.mixer if d.rack.focus==i && !d.rack.muted else nil
    if pane.remote!=nil {
        if reason:=remote_tick(d,i); reason!="" {
            if why:=resume_local(d,i,reason);why!="" {fmt.eprintln(why);eject(d,i,true)}
            return
        }
    } else if why:=step_pane(pane,min(cost,pane.budget),false,mixer,meter=meter); why != "" { fmt.eprintln("child frame",i,why); eject(d,i,true); return }
	if !pane.stream.dirty { return }
	out := &pane.stream.submission
	if out.close { eject(d,i,false); return }
	slot := &d.slots[i]
	sz := [2]u32{pane.guest.offer.width,pane.guest.offer.height}
	if len(out.rgba_uploads) != 0 && !pane.stream.explicit { sz = out.rgba_uploads[len(out.rgba_uploads)-1].size }
	if len(out.indexed_uploads) != 0 && !pane.stream.explicit { sz = out.indexed_uploads[len(out.indexed_uploads)-1].size }
	if !slot.attached || slot.size != sz {
		slot.size, slot.attached = sz, true
		slot.state = session.ready(&slot.flags,slot.paused)
		announce(d,i)
	}
}

@(private)
step_desktop :: proc(d: ^Desktop, elapsed: f64, cost: u64, app:^Player=nil) -> string {
	mixer:=&d.rack.sound.mixer
	audio.begin(mixer)
	for &slot in d.frame.slots { slot={} }
	d.frame = {slots=d.frame.slots,pixels=d.display.size,dpr=100,outputs=d.frame.outputs}
    child_meter: ^Traffic
    if app!=nil && app.profiling { child_meter=&app.transactions[2] }
    clear(&d.frame.outputs)
    for &jack in d.canvas.sockets {
        if jack.pin==pins.IMAGE+1 {append(&d.frame.outputs,0)}
    }
    if d.canvas.board!=0 {
        d.frame.dpr=d.canvas.density
        for &n,i in d.frame.pixels { n=(d.canvas.layout[i]*d.frame.dpr+50)/100 }
    }
	for &pane, i in d.panes {
		slot := &d.slots[i]
		if slot.paused && d.panes[i].camera.requested {
            platform.close_capture(&d.panes[i].camera)
            delete_key(&d.panes[i].guest.files,"mnt/pin/video")
        }
        if slot.paused || slot.state != session.LIVE && slot.state != session.BOOTING { continue }
		period := f64(pane.guest.dt)*1000/300
		pane.credit = min(pane.credit+elapsed,3*period)
		if !slot.attached || pane.credit >= period || len(pane.controls.events)>0 && slot.flags&1 == 0 {
			pane.credit = max(0,pane.credit-period)
			run_child(d,u32(i),cost,child_meter)
		}
	}

	root := &d.root
	if d.canvas.board!=0 {
        if reason:=collect_fields(d);reason!="" {return reason}
    }
    parent_tx:[]byte
	if why := step_pane(root,cost,true,mixer,&parent_tx); why != "" { return why }
    if app!=nil && app.profiling {
        measure_tx(&app.transactions[1],parent_tx,min(len(parent_tx),int(root.stream.submission.tx_length)),int(root.guest.commands))
    }
    if root.stream.dirty {
		scene := &root.stream.submission.scene
		for cmd in scene.controls {
            control(d,cmd)
            if d.load_error!="" { return d.load_error }
        }
		for vp in scene.viewports { forward(d,{vp.handle,vp.epoch,0,{vp.width,vp.height,vp.dpr,0,0,0},false}) }
		for r in scene.routes { forward(d,{r.handle,r.epoch,r.kind,r.u,len(r.text)!=0},r.text) }
		d.frame.dirty |= session.ROOT
	}
	audio.publish(mixer)
	if why:=update_patch(d,elapsed); why!="" { return why }
	// A child can announce LIVE in this tick. Read its processor flags
    // before delivering a checkpoint to that exact handle and epoch.
    if len(parent_tx)>0 {
        if err:=send_changes(d,app,parent_tx); err!="" {return err}
    }
    if d.topology { d.frame.dirty |= session.TOPOLOGY }
    bind(&root.stream,&d.frame.slots[len(d.slots)])
    for &pane in d.panes {pane.code.connected=false}
	for &pane, i in d.panes {
		s := &d.slots[i]
		if !s.attached { continue }
		slot := &d.frame.slots[i]
		bind(&pane.stream,slot)
        slot.feeds = pane.feeds
        sink:=0
        slot.room_image=0
        for &jack in d.canvas.sockets {
            if jack.pin==pins.SPEAKER {continue}
            if pane.terminal==jack.name {
                if jack.pin==pins.IMAGE {slot.room_source=true;slot.room_image=u32(jack.image)}
                else if d.frame.outputs[sink]==0 {d.frame.outputs[sink]=u32(i+1)}
            }
            if jack.pin==pins.IMAGE+1 {sink+=1}
        }
        slot.code,slot.stock=nil,pane.stream.programs
		slot.payload = d.display.apps[s.app].payload
		slot.size,slot.key = s.size,{s.handle,s.epoch}
		t := session.Table{d.links[:],u32(len(d.links))}
		for &feed,j in slot.feeds {
			feed=0
			if src := session.source(&d.slots,&t,u32(i),u32(j)); src >= 0 && d.slots[src].attached {
                if kind,_:=pins.port(s.inputs,u32(j)); kind==pins.BENTO {
                    editor:=&d.panes[src]
                    if bind_document(editor,&pane,{d.slots[src].handle,d.slots[src].epoch}) {
                        slot.code=&editor.code
                    }
                } else {feed=d.slots[src].handle}
			}
		}
		if pane.stream.dirty { slot.dirty=true; d.frame.dirty |= session.CHILD }
	}
	return ""
}

@(private)
finish_desktop :: proc(d: ^Desktop) {
	submitted(&d.root.stream)
	for &pane in d.panes { submitted(&pane.stream) }
	d.topology = false
	d.frame.dirty = 0
}

@(private)
project :: proc(app: ^Player, cost: u64, tx:[]byte) -> string {
	if app.display == nil { return "" }
	out := &app.stream.submission
	request := false
	if out.focus {
		for draw in out.mesh_draws {
			if draw.tex_id==1 && draw.flags&g.DRAW_INPUT!=0 { request = true; break }
		}
	}
    // A culled display still receives deltas. Only a board change or an
    // explicit detach retires its compositor and the retained document.
    ev,changed:=canvas_event(tx)
    if d:=app.desktop; d!=nil && changed && d.canvas.board!=ev.target {
        destroy(d)
        app.desktop=nil
    }
    if !request && ev.target==0 {
        if app.desktop==nil { return "" }
        if app.desktop.canvas.board==0 { destroy(app.desktop); app.desktop=nil }
        return ""
    }
    if ev.target!=0 {
        layout,_,ok:=projection.extent(ev.data)
        if !ok { return "invalid projected desktop viewport" }
        app.display.size=layout
    }
    if app.desktop == nil {
        adapter: p.Adapter
		p.describe(app.host,&adapter)
		desktop, why := start(app.display,adapter,audible=app.host.screen.window!=nil && !app.replaying)
		if why != "" { return why }
		app.desktop = desktop
	}
	d := app.desktop
    // A room can create this desktop during catch-up. Do not pin it to
    // silent replay once the player starts consuming live ticks.
    d.audible=app.host.screen.window!=nil && !app.replaying
    if d.focus > 0 && out.fraction == 0 { release_input(&d.root) }
	d.focus = out.fraction
	if why:=refresh_view(d,app,ev); why!="" {return why}
    if d.canvas.board!=0 {
        viewport(&d.root.controls,{d.canvas.layout.x,d.canvas.layout.y,d.canvas.density})
    }
    return step_desktop(d,f64(app.guest.dt)*1000/300,cost,app=app)
}

native_count :: proc(d:^Desktop)->int {
    count:=0
    for pane in d.panes { if pane.program.library!=nil && (pane.remote==nil || !pane.remote.ready) { count+=1 } }
    return count
}

// BNT1 index 1 selects the cart's active program. Single-pass receivers
// default to their first program. Only embedded, named mesh sources qualify.
bento_parameter :: proc(pane:^Pane,index:u32)->u32 {
    if pane.parameter!=nil {return pane.parameter(0x31544e42,index)}
    if pane.guest.linked.init!=nil {return 0}
    vm:=&pane.guest.guest
    e.budget(vm,processors.DSP_FUEL)
    value,rc:=e.invoke(vm,"fe_cart_parameter",0x31544e42,index)
    return value if rc.code==0 else 0
}

bind_document :: proc(editor,target:^Pane,key:[2]u32)->bool {
    id:=max(1,bento_parameter(target,1))
    if id>u32(len(target.stream.programs)) {return false}
    label:=target.stream.programs[id-1].label
    code:=&editor.code
    if label!=code.label {
        _,_,path:=strings.partition(label,"/")
        if !strings.has_suffix(path,".mesh.bento") {return false}
        original:=target.guest.files[fmt.tprintf("src/%s",path)]
        if len(original)==0 {return false}
        delete(code.label)
        delete(code.original)
        code.label=strings.clone(label)
        code.original=strings.clone(string(original))
        code.revision,code.used=0,0
    }
    code.key,code.connected,code.program=key,true,id
    rev:=bento_parameter(editor,0)
    if rev==0 || rev==code.revision {return true}
    data:=checkpoint(editor.guest,editor.checkpoint)
    if len(data)<80 {return true}
    n,_:=le.get_u32(data[72:],.Little)
    if n>u32(len(data)-80) {return true}
    tail:=data[76+n:]
    size,_:=le.get_u32(tail,.Little)
    if size>u32(len(tail)-4) || string(tail[4:][:size])!=label {return true}
    delete(code.body)
    code.body=strings.clone(string(data[76:][:n]))
    code.revision=rev
    return true
}
