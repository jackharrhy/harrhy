// Drives a direct program on either a window or an offscreen surface.
// Keep Player at a stable address until close. Its mixer is borrowed by SDL.
package player

import "core:time"
import "core:fmt"
import sdl "vendor:sdl3"
import w "../../../../core/wasm"
import audio "../audio"
import "../platform"
import "../instruments"
import p "../presenter"
import session "../../../../shared/session"
import q "../../../../shared/quality"

PROFILE :: #config(COMPUTER_FRAME_PROFILE, false)

Player :: struct {
	active_time, tick_time, poll_time, submit_time: time.Duration,
	profiling: bool,
    transactions: [3]Traffic,
    acquire_time: time.Duration,
	host: ^p.Host,
	guest: ^w.Session,
    peripherals: Peripherals,
	link: rawptr,
	step: proc(data: rawptr, guest: ^w.Session, input: w.Input, cost: u64) -> ([]byte,string),
	propose: proc(data:rawptr,board,serial:u32,body:[]byte),
    canvas_ack: proc(data:rawptr,board:u32)->u32,
    display: ^Display,
	desktop: ^Desktop,
	audio: audio.Mixer,
	playback: platform.Playback,
	stream: Stream,
	controls: Controls,
	clock: session.Clock,
	last: time.Tick,
	frames: u64,
	closed, replaying: bool,
    provider: Provider_State,
    journal_clock: bool,
	message: [4096]byte,
}

open :: proc(player: ^Player, guest: ^w.Session, window: ^platform.Window, idle: ^^p.Host = nil, shared: ^p.Host = nil) -> bool {
	player.host = p.create(window,player.message[:],idle,shared)
	if player.host == nil { return false }
	player.guest = guest
	player.last = time.tick_now()
	return true
}

close :: proc(player: ^Player, idle: ^^p.Host = nil) {
	platform.stop(&player.playback)
    if player.guest != nil { unplug(&player.peripherals,player.guest) }
	if player.desktop != nil { destroy(player.desktop) }
	release(&player.stream)
	for meter in player.transactions { delete(meter.by_op) }
    delete(player.controls.events)
	if player.host != nil { p.destroy(player.host,idle) }
	player^ = {}
}

@(private)
tick :: proc(player: ^Player, view: platform.Viewport, cost: u64) -> string {
	if d:=player.desktop; d!=nil && d.standalone { return tick_stitch(player,d,view,cost) }
	guest, c := player.guest, &player.controls
	when PROFILE { start_tick := time.tick_now() }
	input: w.Input
	if guest.ring {
		size := p.logical(view)
        v:=&player.host.screen.gpu.quality
        if v.enabled && player.stream.submission.has_work && !c.typing {
            keep:=0
            for event in c.events {
                #partial switch e in event {
                case w.Key:
                    if q.key(&v.menu,e.code,e.state) { continue }
                case w.Pointer:
                    if q.pointer(&v.menu,size,e.pos,e.kind,e.buttons) {
                        if e.kind==1 {c.armed=false}
                        continue
                    }
                }
                c.events[keep]=event
                keep+=1
            }
            resize(&c.events,keep)
        } else if v.menu.visible { q.hide(&v.menu) }
		if player.desktop != nil { project_input(player.desktop,c,size) }
		viewport(c,{size.x,size.y,view.dpr})
		input.events, input.modifiers = c.events[:], c.modifiers
	} else {
		clear(&c.events)
	}
	tx: []byte
	reason: string
	if player.step != nil {
		tx, reason = player.step(player.link,guest,input,cost)
	} else {
		tx, reason = w.step(guest,input,cost)
	}
	if reason != "" { return reason }
	when PROFILE { guest_done := time.tick_now() }
	consume(c,guest.received)
	if len(tx) == 0 { return "" }
	mixer := &player.audio
	if player.replaying { mixer = nil }
	if mixer != nil { audio.begin(mixer) }
	if why := record(&player.stream,guest,tx,mixer); why != "" { return why }
    if player.profiling { measure_tx(&player.transactions[0],tx) }
	when PROFILE { recorded := time.tick_now() }
	out := &player.stream.submission
    if out.has_text { c.has_text,c.typing = true,out.typing }
	if out.has_relative { c.requested = out.relative }
	player.closed = out.close
	if why := project(player,cost,tx); why != "" { return why }
	when PROFILE { projected := time.tick_now() }
	if mixer != nil {
		audio.publish(mixer)
		if player.host.screen.window != nil { platform.update(&player.playback,mixer) }
	}
	when PROFILE {
		end := time.tick_now()
		if time.tick_diff(start_tick,end) >= 10*time.Millisecond {
			fmt.println("slow tick",guest.tick,"guest",time.tick_diff(start_tick,guest_done),
				"record",time.tick_diff(guest_done,recorded),"project",time.tick_diff(recorded,projected),
				"audio",time.tick_diff(projected,end))
		}
	}
	return ""
}

// A failed acquire leaves the display list pending. The next pump services
// that acquire before another tick can overwrite the list.
advance :: proc(player: ^Player, requested: platform.Viewport, force: bool, cost: u64) -> string {
	view := requested
	h := player.host
	window := h.screen.window
	dirty: u32
	if window != nil {
		switch p.window(h,&view,&dirty) {
		case .Oversize: return "drawable exceeds device limits"
		case .Suspend: return ""
		case .Retry, .Advance:
		}
	}
	if !h.redraw.pending {
		now := time.tick_now()
		step := session.Step{dt=time.duration_milliseconds(time.tick_diff(player.last,now))}
		player.last = now
		obs := session.Observation{root_units=player.guest.dt,program=true,present=player.stream.ready}
		session.advance(&step,&player.clock,&obs)
		if window == nil || player.replaying || player.journal_clock || step.action == .Program {
			start: time.Tick
			if PROFILE || player.profiling { start = time.tick_now() }
			if why := tick(player,view,cost); why != "" { return why }
			if PROFILE || player.profiling { player.tick_time += time.tick_since(start) }
			if player.stream.dirty { dirty = session.ROOT }
		}
	}
	if player.closed || !player.stream.ready { return "" }
	if window != nil {
        when PROFILE { poll_begin:=time.tick_now() }
		p.poll(h,1)
        when PROFILE { player.poll_time+=time.tick_since(poll_begin); acquire_begin:=time.tick_now() }
		switch p.acquire(h,view,dirty,force) {
		case .Retry: return ""
		case .Failed: return "drawable acquisition"
		case .Ready:
            when PROFILE { player.acquire_time+=time.tick_since(acquire_begin) }
		}
	} else {
		if dirty == 0 { return "" }
		start: time.Tick
		if PROFILE || player.profiling { start = time.tick_now() }
		p.poll(h,1)
		if PROFILE || player.profiling { player.poll_time += time.tick_since(start) }
	}
	stamp: time.Tick
	if PROFILE || player.profiling { stamp = time.tick_now() }
	nested: ^p.Frame
	if player.desktop != nil && player.desktop.root.stream.ready { nested = &player.desktop.frame }
	if nested!=nil && player.desktop.standalone {
		if !p.present(h,nested,player.message[:]) { return "desktop GPU submission" }
		player.stream.dirty=false
	} else if !present(&player.stream,h,view.pixels,view.dpr,player.message[:],nested) { return "GPU submission" }
	if nested != nil { finish_desktop(player.desktop) }
	if PROFILE || player.profiling { player.submit_time += time.tick_since(stamp) }
	player.frames += 1
	return ""
}

pump :: proc(player: ^Player, cost: u64) -> string {
	window := player.host.screen.window
	for {
		event := platform.next(window, player.frames == 0)
        reason:=handle(player,event,cost)
        if reason!="" || event.kind==.Frame || event.kind==.Idle || event.kind==.Quit || event.kind==.Yield { return reason }
    }
}

handle :: proc(player:^Player,event:platform.Event,cost:u64) -> string {
    window:=player.host.screen.window
    switch event.kind {
		case .Quit:
			player.closed = true
			return ""
		case .Idle:
			player.last = time.tick_now()
			return ""
		case .Frame:
            when PROFILE { active_begin:=time.tick_now() }
			before:=player.guest.tick
            frames:=player.frames
            if why := advance(player,{},event.code != 0,cost); why != "" { return why }
            when PROFILE { player.active_time=time.tick_since(active_begin) }
            // Use the clock's remaining credit. A fresh half-period sleep
            // on every poll alternates short and long frames on Retina.
            if !player.journal_clock && !player.replaying && player.stream.ready && !player.host.redraw.pending {
                left:=f64(max(1,player.guest.dt))*1000/300-player.clock.root
                platform.schedule(window,left-time.duration_milliseconds(time.tick_since(player.last)))
            }
            // A replay-only tick did not submit an image. Poll SDL again
            // immediately instead of pacing history at display frequency.
            if player.journal_clock && before!=player.guest.tick && frames==player.frames && !player.stream.dirty {
                window.next=0
            }
			c := &player.controls
			platform.grab(window,c.armed && c.requested && !player.closed)
            platform.text_input(window,c.typing if c.has_text else !window.keys_only && !window.input.relative)
			return ""
		case .Blur, .Key, .Text, .Motion, .Pointer:
			if event.kind==.Blur && player.desktop!=nil { instruments.key(player.desktop.rack.sound,0,0,0) }
			route(&player.controls,event,window.input.relative)
			if window.input.relative && !player.controls.armed { platform.grab(window,false) }
		case .Edit:
            if event.code==25 && window.paste && sdl.TextInputActive(window.native) {
                bytes := sdl.GetClipboardText()
                if bytes!=nil {
                    // Bracket the entire paste, including when it spans several RX ticks.
                    append(&player.controls.events,w.Event(w.Key{25,1,2}))
                    text(&player.controls,string(cstring(bytes)))
                    append(&player.controls.events,w.Event(w.Key{25,0,2}))
                    sdl.free(bytes)
                }
            }
        case .Yield: return ""
        case .Fullscreen, .Skip:
    }
    return ""
}
