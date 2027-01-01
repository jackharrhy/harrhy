package wasm
import "core:fmt"
FRAME_TRACE :: #config(COMPUTER_FRAME_PROFILE,false)
import tick_clock "core:time"
TICK_PROFILE :: #config(PROFILE_TICK,false)
validate_elapsed: tick_clock.Duration

import e "edge"
import nv "../validator"
import "../validator/rules"
validate_native :: nv.validate

Key :: struct {code, state, mods: u32}
Text :: struct {bytes: [64]byte, count: u32}
Pointer :: struct {pos, delta, wheel: [2]f32, buttons, kind: u32}
Viewport :: struct {width, height, dpr: u32}
Surface :: struct {port, state, handle, epoch, width, height, app, flags: u32}
import "../assets"
import control "../../shared/guest"
Application :: assets.Application
Open_Route :: distinct string
Event :: union {Key, Text, Open_Route, Pointer, Viewport, Surface, Application}

tap :: proc(code: u32) -> [2]Event {
	return {Key{code,1,0}, Key{code,0,0}}
}

Input :: struct {
	events: []Event,
	buttons, pressed, released, modifiers: u32,
	forward, right, yaw, pitch: f32,
}

// The validator owns wire layout and capacity. On overflow the caller keeps
// the unconsumed suffix, including key-up and pointer cancellation records.
push :: proc(s: ^Session, event: Event) -> i32 {
	v, seq, cap := &s.validator, s.sequence, s.rx.size
	switch ev in event {
	case Key:
		return i32(call(s,v,"rx_push_key",0,seq,ev.code,ev.state,ev.mods,cap))
	case Open_Route:
		if !stage_write(s,s.stage,transmute([]byte)string(ev)) { return INVALID }
		return i32(call(s,v,"rx_push_intent",0,seq,0,0,u32(len(ev)),cap))
	case Text:
		text := ev.bytes
		if ev.count > len(text) || !stage_write(s,s.stage,text[:ev.count]) { return INVALID }
        // HID text is printable only. Multiline clipboard chunks use the
        // existing UTF-8 paste intent on both sides of a pane route.
        for b in text[:ev.count] {
            if b<32 || b==127 {return i32(call(s,v,"rx_push_intent",0,seq,1,0,ev.count,cap))}
        }
        return i32(call(s,v,"rx_push_text",0,seq,0,ev.count,cap))
	case Pointer:
		if len(s.native.reservation) != 0 {
            return i32(call(s,v,"rx_push_ptr",0,seq,transmute(u32)ev.pos.x,transmute(u32)ev.pos.y,
                transmute(u32)ev.delta.x,transmute(u32)ev.delta.y,transmute(u32)ev.wheel.x,transmute(u32)ev.wheel.y,ev.buttons,ev.kind,cap))
        }
        i, f := e.ValueGenI32, e.ValueGenF32
		args := [?]e.Value{
			i(0),i(i32(seq)),f(ev.pos.x),f(ev.pos.y),f(ev.delta.x),f(ev.delta.y),
			f(ev.wheel.x),f(ev.wheel.y),i(i32(ev.buttons)),i(i32(ev.kind)),i(i32(cap)),
		}
		rc, trap := e.execute(v,"rx_push_ptr",args[:])
		if trap.code != 0 { return INVALID }
		return i32(rc)
	case Viewport:
		rc := call(s,v,"rx_push_viewport",0,seq,ev.width,ev.height,ev.dpr,cap)
		if rc == 0 { s.offer.width, s.offer.height = ev.width, ev.height }
		return i32(rc)
	case Application:
		if len(ev.title)>32 || len(ev.id)>16 || !stage_write(s,s.stage,transmute([]byte)ev.title) ||
		   !stage_write(s,s.stage+64,transmute([]byte)ev.id) { return INVALID }
		return i32(call(s,v,"rx_push_app_catalog",0,seq,ev.index,ev.count,ev.category,ev.width,ev.height,
		                ev.flags,u32(len(ev.title)),u32(len(ev.id)),cap))
	case Surface:
		rc := call(s,v,"rx_push_surface_state",0,seq,ev.port,ev.state,ev.handle,ev.epoch,
		           ev.width,ev.height,ev.app,ev.flags,cap)
		if rc == 0 && call(s,v,"set_import_surface",ev.port,ev.handle,ev.epoch,
		                   ev.width,ev.height,u32(ev.handle != 0)) != 1 { return INVALID }
		return i32(rc)
	}
	return INVALID
}

receive :: proc(s: ^Session, input: Input) -> string {
	v := &s.validator
	if len(s.native.reservation) != 0 {
        if call(s,v,"rx_begin",s.tick,s.tick*s.dt,s.dt,input.buttons,input.pressed,input.released,input.modifiers,
            transmute(u32)input.forward,transmute(u32)input.right,transmute(u32)input.yaw,transmute(u32)input.pitch,0) != 0 { return "rx_begin" }
    } else {
    ival, fval := e.ValueGenI32, e.ValueGenF32
	args := [?]e.Value{
		ival(i32(s.tick)), ival(i32(s.tick*s.dt)), ival(i32(s.dt)),
		ival(i32(input.buttons)), ival(i32(input.pressed)), ival(i32(input.released)), ival(i32(input.modifiers)),
		fval(input.forward), fval(input.right), fval(input.yaw), fval(input.pitch), ival(0),
	}
	rc, trap := e.execute(v,"rx_begin",args[:])
	if trap.code != 0 || rc != 0 { return "rx_begin" }
	}
    s.received = 0
	if !s.ring && len(input.events) != 0 { return "guest has no input ring" }
	for event in input.events {
		status := push(s,event)
		if status == OVERFLOW && s.received > 0 { break }
		if status != 0 || s.error != "" { return "rx event" }
		s.received += 1
		s.sequence = 1 if s.sequence == max(u32) else s.sequence+1
	}
	n := call(s,v,"rx_finish",u32(s.ring))
	data := arena(s)
	if n<72 || n>s.rx.size || !contains(data,s.input,n) ||
	   (s.linked.init == nil && !write(&s.guest,s.rx.at,data[s.input:][:n])) { return "invalid RX" }
    s.rx_bytes = n
	return s.error
}

// Commands borrow the validator's staging buffer until the next tick.
// A failed tick poisons this instance only. Call close before reusing it.
step :: proc(s: ^Session, input: Input, cost: u64) -> (commands: []byte, reason: string) {
	if s.error != "" { return nil,s.error }
	if s.linked.init == nil && s.guest.vm == nil { return nil,"no guest" }
	defer if reason != "" { s.error = reason }
    // Peripherals see only committed commands, before any presenter or transport.
    defer if reason == "" && s.commit != nil {
        when FRAME_TRACE { device_start := tick_clock.tick_now() }
        reason = s.commit(s.devices,s,commands)
        when FRAME_TRACE {
            devices := tick_clock.tick_since(device_start)
            if devices > 5*tick_clock.Millisecond { fmt.println("peripherals",s.tick,devices) }
        }
    }
	if why := receive(s,input); why != "" { return nil,why }
    return execute(s,cost)
}

// A delegated pane sends only the input ring produced by receive(). The
// executor independently selects its locally approved image and validates RX.
execute_rx :: proc(s:^Session,rx:[]byte,cost:u64) -> ([]byte,string) {
    if (s.linked.init==nil && s.guest.vm==nil) || s.error!="" || !s.ring ||
       len(rx)<rules.FE_RX_HEADER_BYTES || len(rx)>int(s.rx.size) {return nil,"executor RX extent"}
    tick:rules.fe_tick_in_t
    dropped:u32
    if rules.fe_rx_validate(raw_data(rx),u32(len(rx)),&tick,&dropped)<0 ||
       tick.tick!=s.tick || tick.dt_units_300!=s.dt || tick.time_units_300!=s.dt*s.tick {return nil,"executor RX sequence"}
    if s.linked.init!=nil {
        mem:=arena(s)
        if !contains(mem,s.input,u32(len(rx))) {return nil,"executor RX memory"}
        copy(mem[s.input:],rx)
    } else if !write(&s.guest,s.rx.at,rx) {return nil,"executor RX memory"}
    s.rx_bytes=u32(len(rx))
    return execute(s,cost)
}

@(private)
execute :: proc(s:^Session,cost:u64) -> (commands:[]byte,reason:string) {
    when FRAME_TRACE { started := tick_clock.tick_now() }
    g:=&s.guest
    if s.linked.init == nil { e.budget(g,cost) }
	s.calls_left, s.bytes_left = s.calls,s.io
	s.active = true
	n: u32
    if s.linked.init != nil {
        mem := arena(s)
        rx := mem[s.input:][:s.rx_bytes]
        tx := mem[s.stage:][:s.tx.size]
        n = u32(s.linked.tick(s,raw_data(rx),s.rx_bytes,raw_data(tx),s.tx.size))
    } else {
        n = call(s,g,"fe_wasm_tick",s.tick)
    }
    when FRAME_TRACE {
        game_end := tick_clock.tick_now()
        number := s.tick+1
        defer if tick_clock.tick_since(started)>10*tick_clock.Millisecond {
            fmt.println("execute",number,tick_clock.tick_diff(started,game_end),"validate",tick_clock.tick_since(game_end),"bytes",n)
        }
    }
	s.active = false
    control.finish(&s.resources)
	if s.error != "" { return nil,s.error }
	s.tick += 1
	s.commands = 0
	if n == 0 { return nil,"" }
	// memory.grow can invalidate every pre-call view.
	if i32(n) < 0 {
		return nil, fmt.tprintf("cart tick error %d on tick %d (tx=%d cap=%d)", i32(n), s.tick, s.tx.size, s.stage_cap)
	}
	if n>s.tx.size || n>s.stage_cap {
		return nil, fmt.tprintf("invalid TX: n=%d tx=%d cap=%d tick=%d", n, s.tx.size, s.stage_cap, s.tick)
	}
    if s.linked.init == nil {
        mem := e.view(g.memory)
        if !contains(mem,s.tx.at,n) || !stage_write(s,s.stage,mem[s.tx.at:][:n]) { return nil,"invalid TX" }
    }
    return validate_commands(s,n)
}

// The owner commits only a complete, in-order reply. A remote executor
// cannot bypass the same TX validation applied to a local guest.
accept_tx :: proc(s:^Session,tick:u32,tx:[]byte) -> ([]byte,string) {
    if s.error!="" || s.tick!=tick || len(tx)>int(min(s.tx.size,s.stage_cap)) ||
       (len(tx)>0 && !stage_write(s,s.stage,tx)) {return nil,"executor TX envelope"}
    s.commands=0
    s.tick+=1
    if len(tx)==0 {return nil,""}
    return validate_commands(s,u32(len(tx)))
}

@(private)
validate_commands :: proc(s:^Session,n:u32) -> (commands:[]byte,reason:string) {
    v:=&s.validator
    when TICK_PROFILE { validate_start := tick_clock.tick_now() }
	when LINK_VALIDATOR {
        if len(s.native.reservation) != 0 {
            s.commands, reason = validate_native(s.native,n)
            when TICK_PROFILE { validate_elapsed += tick_clock.tick_since(validate_start) }
            if reason != "" { return nil,reason }
            return arena(s)[s.stage:][:n],""
        }
    }
    count := call(s,v,"tx_prepare",n)
	if i32(count)<0 || s.error!="" { return nil,fmt.aprintf("tx_prepare rejected %d bytes (status %d, %s)",n,i32(count),s.error) }
	if call(s,v,"tx_commit")!=count || s.error!="" { return nil,"tx_commit" }
	when TICK_PROFILE { validate_elapsed += tick_clock.tick_since(validate_start) }
	s.commands = count
	return arena(s)[s.stage:][:n],""
}
