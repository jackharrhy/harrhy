// One installed host. Game sessions use the linked game and shared authority.
// Other carts enter through the computer's receipt-checked program catalog.
package main

import _ "direct:registry"
import "core:fmt"
import "core:crypto"
import "core:encoding/hex"
import "core:os"
import "core:strconv"
import "core:strings"
import "core:time"
import sdl "vendor:sdl3"
import a "../../../core/assets"
import n "../../../core/network"
import w "../../../core/wasm"
import e "../../../core/wasm/wasmtime"
import "../odin/audio"
import "../computer"
import "../../../server/game"
import "../../../engine/mapdata"
import "../../../engine/source"
import world "../../../server/documents"
import d "../odin/device"
import ql "../../../shared/quality"
import "../odin/platform"
import "../odin/player"
import "../odin/linked"
import "../odin/installed"
import p "../odin/presenter"

DIR :: #config(PLAYER_AOT,"../../../target/migration/wasm/aot") + "/"

Options :: struct {
    quality: ql.Quality,
	text: map[u64]w.Text,
	captures: [dynamic]struct{tick:u64, file:string},
    scripted: [dynamic]struct{tick:u64,event:w.Event},
	headless, fail_child, provider_stdin: bool,
	profile, gpu_profile: bool,
	warmup: u64,
	size: [2]u32,
	cart, room, project, keys, display, capture, command: string,
	replay, options, join, trace: string,
	serve, pane: bool,
	seats, marker: u32,
	limit: u64,
    grant_at:u64,
    grant_file:string,
}

parse :: proc(args: []string, serve: bool) -> (o: Options, ok: bool) {
	o.size = {1280,800}
	o.seats = 2
	o.serve = serve
    cursor: [2]f32
	for i := 0; i < len(args); i += 1 {
		flag := args[i]
		if serve && flag != "--quit-after" && flag != "--players" && flag != "--start-marker" && flag != "--map" { return }
		if !serve && (flag == "--players" || flag == "--start-marker") { return }
		if flag == "--fail-child" { o.fail_child = true; continue }
		if flag == "--headless" { o.headless = true; continue }
		if flag == "--provider-stdin" { o.provider_stdin = true; o.headless = true; continue }
		if flag == "--profile" { o.profile = true; continue }
		if flag == "--gpu-profile" { o.gpu_profile = true; continue }
		i += 1
		if i == len(args) { return }
		value := args[i]
		switch flag {
		case "--join": o.join = value
		case "--start-marker":
            marker,valid := strconv.parse_uint(value,10)
            if !valid || marker > uint(max(u32)) { return }
            o.marker = u32(marker)
        case "--players":
			count, valid := strconv.parse_uint(value,10)
			if !valid || count == 0 || count > 0xffff_ffff { return }
			o.seats = u32(count)
		case "--map": o.room = value
		case "--exec": o.command = value
		case "--options": o.options = value
		case "--trace-world": o.trace = value
		case "--replay": o.replay = value
		case "--capture-bgra": o.capture = value
		case "--grant-at":
            when_str,_,file:=strings.partition(value,"=")
            tick,valid:=strconv.parse_uint(when_str,10)
            if !valid || tick==0 || file=="" || o.grant_file!="" {return}
            o.grant_at,o.grant_file=u64(tick),file
        case "--capture-at":
			when_str, _, file := strings.partition(value,"=")
			tick, valid := strconv.parse_uint(when_str,10)
			if !valid || file == "" || (len(o.captures)>0 && u64(tick)<=o.captures[len(o.captures)-1].tick) { return }
			append(&o.captures,{u64(tick),file})
		case "--display": o.display = value
		case "--cart": o.cart = value
		case "--key-at", "--cursor-at", "--look-at", "--wheel-at", "--button-at":
            when_str,_,pair:=strings.partition(value,"=")
            first,_,second:=strings.partition(pair,",")
            tick,ok_tick:=strconv.parse_uint(when_str,10)
            x,ok_x:=strconv.parse_int(first,10)
            y,ok_y:=strconv.parse_int(second,10)
            if !ok_tick || !ok_x || !ok_y { return }
            event:w.Event
            if flag=="--key-at" {
                if x<=0 || x>255 || y<0 || y>1 { return }
                event=w.Key{code=u32(x),state=u32(y)}
            } else if flag=="--cursor-at" {
                pos:=[2]f32{f32(x),f32(y)}
                event=w.Pointer{pos=pos,delta=pos-cursor}
                cursor=pos
            } else if flag=="--button-at" {
                if x<0 || x>0xffffffff || y<1 || y>2 { return }
                event=w.Pointer{pos=cursor,buttons=u32(x),kind=u32(y)}
            } else if flag=="--wheel-at" {
                event=w.Pointer{kind=3,wheel={f32(x),f32(y)}}
            } else { event=w.Pointer{delta={f32(x),f32(y)}} }
            append(&o.scripted,{u64(tick),event})
        case "--text-at":
            split := strings.index(value,"=")
            if split < 1 { return }
            tick, valid := strconv.parse_uint(value[:split],10)
            input := value[split+1:]
            event: w.Text
            if !valid || u64(tick) in o.text || len(input) == 0 || len(input) > len(event.bytes) { return }
            event.count = u32(copy(event.bytes[:],input))
            o.text[u64(tick)] = event
        case "--keys":
			if len(value)%2 != 0 { return }
			o.keys = value
		case "--quit-after":
			n, valid := strconv.parse_uint(value,10)
			if !valid || n == 0 { return }
			o.limit = u64(n)
		case "--warmup":
			n, valid := strconv.parse_uint(value,10)
			if !valid { return }
			o.warmup = u64(n)
		case "--quality":
            switch value {
            case "high": o.quality=.High
            case "medium": o.quality=.Medium
            case "low": o.quality=.Low
            case "auto": o.quality=.Auto
            case: return
            }
		case "--resolution":
			at := strings.index(value,"x")
			if at < 1 { return }
			width, height := value[:at], value[at+1:]
			x, x_ok := strconv.parse_uint(width,10)
			y, y_ok := strconv.parse_uint(height,10)
			if !x_ok || !y_ok || min(x,y) < 64 || max(x,y) > 16384 { return }
			o.size = {u32(x),u32(y)}
		case: return
		}
	}
	if strings.has_suffix(o.room, ".fmap") {
		// Resolve paths only in the local command line. Guests receive the
		// document identifier and never get filesystem access.
		if o.cart != "" || o.join != "" || serve { return }
		file, _ := strings.replace_all(o.room, "\\", "/")
		sep := strings.last_index(file, "/data/maps/")
		if sep < 0 || !strings.has_suffix(file,"/map.fmap") { return }
		slug := strings.trim_suffix(file[sep+len("/data/maps/"):], "/map.fmap")
		if len(slug)==0 || len(slug)>31 || strings.contains(slug,"/") { return }
		o.project, o.room = file[:sep], slug
		if o.project=="" || !os.exists(file) || !os.exists(fmt.tprintf("%s/game.fproj",o.project)) { return }
		if o.command == "" { o.command = "edit" }
	}
	if len(o.room)>31 { return }
	if (o.profile || o.gpu_profile || o.warmup>0) && !o.headless { return }
	if o.warmup > max(u64)-o.limit || o.warmup>0 && o.limit==0 { return }
	o.limit += o.warmup
	if o.grant_file!="" && (!o.headless || o.join=="" || o.grant_at>=o.limit) {return}
    if len(o.captures)>0 && (!o.headless || o.captures[len(o.captures)-1].tick > o.limit) { return }
	if (len(o.scripted)>0 || len(o.text)>0) && ((!o.headless && !player.PROFILE) || o.replay != "") { return }
    if o.join != "" && (o.room != "" || o.cart != "" || o.replay != "" || o.options != "" || o.command != "" || o.display != "") { return }
	if o.trace != "" && (!o.headless || o.join != "" || o.cart != "" || o.display != "" || (o.room == "" && o.replay == "")) { return }
	if o.replay != "" && (!o.headless || o.cart != "" || o.keys != "" || o.options == "") { return }
	if o.provider_stdin {
		if o.join == "" || o.limit != 0 || o.keys != "" || len(o.scripted) != 0 || len(o.text) != 0 ||
		   o.capture != "" || len(o.captures) != 0 { return }
	}
	ok = (o.command == "" && o.options == "" || o.cart == "") && (o.headless || o.capture == "") && (!o.headless || o.limit > 0 || o.provider_stdin) && (!o.fail_child || o.display != "")
	return
}

// Use the same readback for an intermediate frame and the final screenshot.
capture_output :: proc(app: ^player.Player, size: [2]u32, path: string) -> string {
	pixels := make([]byte,int(size.x)*int(size.y)*4)
	defer delete(pixels)
	if !d.read_pixels(&app.host.screen.gpu,app.host.output,pixels) { return "readback" }
	if path != "" {
		file, err := os.open(path,{.Write,.Create,.Excl},{.Read_User,.Write_User})
		if err != nil { return "capture needs a new file" }
		n, issue := os.write(file,pixels)
		if os.close(file) != nil || issue != nil || n != len(pixels) { return "incomplete capture" }
	}
	digest := a.digest(pixels)
	fmt.println("BGRA",string(hex.encode(digest[:],context.temp_allocator)))
	return ""
}

// Keep the report opaque, just like the network authority. The next
// guest step reuses TX, so write the current event before returning.
trace_step :: proc(data: rawptr, guest: ^w.Session, input: w.Input, cost: u64) -> ([]byte,string) {
    tx,why := w.step(guest,input,cost)
    if why != "" { return nil,why }
    state,found := w.world_event(tx,0x31534246)
    if !found { return nil,"missing replay world event" }
    size := u32le(len(state))
    for bytes in ([2][]byte{(cast(^[4]byte)&size)[:],state}) {
        n,err := os.write((^os.File)(data),bytes)
        if err != nil || n != len(bytes) { return nil,"incomplete world trace" }
    }
    return tx,""
}

run :: proc(o: Options) -> string {

	start := time.tick_now()
	d.trace_boot = !o.pane && os.get_env("COMPUTER_BOOT_TRACE",context.temp_allocator)=="1"
	phase :: proc(start:time.Tick, name:string) {
		if d.trace_boot { fmt.println("boot_us",name,i64(time.tick_since(start)/time.Microsecond)) }
	}
    sys := player.System{
        validator=#load(DIR+"validator.input.wasm"),
		available=u64(max(0,sdl.GetSystemRAM()))*1024*1024,
	}
	modules:e.Modules
    defer e.clear_modules(&modules)
    executor:=os.get_env("COMPUTER_EXECUTOR",context.temp_allocator)
    sys.force_portable=executor=="wasm" || executor=="wasmtime"
    sys.runtime.modules=&modules
    if value := os.get_env("COMPUTER_MEMORY_BYTES",context.temp_allocator); value != "" {
		n, ok := strconv.parse_uint(value,10)
		if !ok { return "invalid COMPUTER_MEMORY_BYTES" }
		sys.available = min(sys.available,u64(n))
	}
	command := o.command
	if value := os.get_env("GRAPHICS_DEBUG",context.temp_allocator); value != "" && value != "0" {
		fmt.eprintfln("GRAPHICS_DEBUG enabled: map=%s size=%dx%d headless=%v", o.room, o.size.x, o.size.y, o.headless)
		command = "r_debug 1" if command == "" else fmt.tprintf("r_debug 1; %s", command)
	}

	exe, location_error := os.get_executable_directory(context.allocator)
	if location_error != nil { return "cannot locate player bundle" }
	defer delete(exe)
	resources := installed.resources()
	// A site release keeps its executables private and shares the public pack.
	if os.exists(fmt.tprintf("%s/../release.kv3",exe)) && !os.exists(fmt.tprintf("%s/play/game.pack",resources)) {
		resources = fmt.tprintf("%s/..",exe)
	}
    if why:=player.open_library(resources); why!="" {return why}
    defer player.close_library()
	when ODIN_OS == .Darwin {
        if strings.has_suffix(exe,"/Contents/MacOS") { resources=fmt.tprintf("%s/World",resources) }
    }
    folder := fmt.aprintf("%s/play",resources)
	defer delete(folder)
	path := fmt.aprintf("%s/game.pack",folder)
	defer delete(path)
	mounts: [dynamic]w.Mount
	defer delete(mounts)
	client:=new(game.Client)
    defer free(client)
	defer game.leave(client)
	variable: n.Input
    seed: u32
    config: mapdata.Launch
	tape: []byte
	defer delete(tape)
	if o.replay != "" {
		raw,issue := os.read_entire_file(o.replay,context.allocator)
		if issue != nil { return "cannot open replay" }
		tape = raw
		if len(tape) < 32 || (len(tape)-32)%len(variable) != 0 ||
		   o.limit > u64((len(tape)-32)/len(variable)) || string(tape[:32]) != string(#load(DIR+"game.pin")) {
			return "replay length or cart mismatch"
		}
		append(&mounts,w.Mount{"mnt/net/input",variable[:]})
	}
	display := player.Display{system=sys,size=o.size}
	defer delete(display.pack)
	apps: [dynamic]player.App
	defer delete(apps)
	defer for app in apps { delete(app.inputs) }
	workspace := !o.serve && o.cart=="" && o.display=="" && o.replay=="" && o.trace==""
	if o.display != "" || o.cart != "" || workspace {
		images: [dynamic][]byte
		defer delete(images)
		for id in strings.fields(#load(DIR+"apps/catalog.txt",string)) {
            found:=false
            for file in #load_directory(DIR+"apps") {
                if file.name==fmt.tprintf("%s.wasm",id) {append(&images,file.data); found=true; break}
            }
            if !found { return "missing built-in application" }
        }
		for data in images {
			item, why := player.application({data,a.digest(data),nil})
			if why != "" { return why }
			append(&apps,item)
		}
		display.apps = apps[:]
	}
	if o.display != "" {
		pack, issue := os.read_entire_file(o.display,context.allocator)
		if issue != nil { return "cannot open display pack" }
		display.pack = pack
    }
    if workspace { append(&mounts,w.Mount{"mnt/desktop",[]byte{1}}) }
    if workspace || o.display!="" {
		stitch := #load(DIR+"stitch.cart.wasm")
		display.compositor = {stitch,a.digest(stitch),nil}
		append(&mounts,w.Mount{"mnt/display/main",[]byte{1,0,0,0}},w.Mount{"mnt/display/outputs",[]byte{2,0,0,0}})
	}
	image: player.Image
	pack: a.Paged_Archive
	defer a.paged_close(&pack)
	if o.cart == "" {
		if why := a.paged_open(&pack,path,#load(DIR+"game.index")); why != "" { return why }
		image.cart = #load(DIR+"game.input.wasm")
		copy(image.expected[:],#load(DIR+"game.pin"))
        if o.serve {
            crypto.rand_bytes(([^]byte)(&seed)[:size_of(u32)])
            config = mapdata.session_launch(o.seats,1,seed,o.marker,os.get_env("COMPUTER_ROOM_ID",context.temp_allocator)!="")
            append(&mounts,w.Mount{"mnt/net/input",variable[:]})
        } else if o.join != "" {
			if why := game.join(client,o.join,image.expected); why != "" { return why }
			// A headless viewer has no window events to pump while waiting.
			client.wait_for_tick = o.headless
			append(&mounts,w.Mount{"mnt/net/input",client.command[:]})
            if len(client.room)>0 { append(&mounts,w.Mount{"mnt/map",client.room[:]}) }
		}
		if o.room != "" {
			append(&mounts,w.Mount{"mnt/map",transmute([]byte)o.room})
		}
		if o.join != "" { config = mapdata.session_launch(client.seats,client.seat,client.spawn_seed,client.marker,client.hosted) }
        if !o.serve && o.join=="" && o.options!="" {
            ok:bool
            config,ok=source.launch(o.options)
            if !ok { return "invalid --options" }
        }
        if o.serve || o.join!="" || o.options!="" {
            append(&mounts,w.Mount{"mnt/launch",config[:]})
        }
		if command != "" { append(&mounts,w.Mount{"mnt/exec",transmute([]byte)command}) }
		image.mounts = mounts[:]
	} else {
		for item in apps {
			if item.info.id == o.cart { image = item.image; break }
		}
		if image.cart == nil { return "not a built-in application" }
	}

	window: ^platform.Window
	if !o.headless && !o.serve {
		window = platform.open(i32(o.size.x),i32(o.size.y),false,true,{})
		if window == nil { return "SDL window" }
	}
	defer if window != nil { platform.close(window) }
	guest: w.Session
	patch: a.Patch
	defer a.patch_close(&patch)
	patch_path := os.get_env("COMPUTER_PATCH",context.allocator)
	defer delete(patch_path)
	if o.cart == "" {
		guest.pack = &pack
		if patch_path != "" {
			if o.serve || o.join != "" || o.replay != "" || o.trace != "" { return "local asset edits cannot override a shared or recorded release" }
			patch.path = patch_path
			if why := a.patch_refresh(&patch,&pack); why != "" { return why }
			guest.patch = &patch
		}
	}
	phase(start,"inputs")
    if o.cart=="" && o.replay=="" {
        world.open_workspace(&guest,exe,o.headless && !o.serve && o.join=="",client if o.join!="" else nil, o.project)
        if (o.join!="" || o.serve) && guest.document==nil { return "missing world project" }
    }
    defer world.close_workspace()
	// Only the embedded first-party game has a native entry point.
	if o.cart == "" && !sys.force_portable {
		guest.linked = linked.executor()
	}
	defer w.close(&guest)
	app := new(player.Player)
	defer free(app)
	defer player.close(app)
	defer {
		if app.message[0] != 0 { fmt.eprintln(string(cstring(&app.message[0]))) }
	}
	app.guest = &guest
	if o.provider_stdin { app.provider = .Waiting }
	phase(start,"world")
    if !o.serve && !player.open(app,&guest,window) { return "GPU open" }
    if !o.serve && o.cart=="" {
        app.host.screen.gpu.quality.enabled=true
        app.host.screen.gpu.quality.menu.mode=o.quality
    }
	phase(start,"device")
    if o.profile && !o.serve {
        switch os.get_env("COMPUTER_CANVAS_PROFILE",context.temp_allocator) {
        case "full": app.host.screen.gpu.canvas_mode=.Full
        case "reuse": app.host.screen.gpu.canvas_mode=.Reuse
        case "", "tiled": app.host.screen.gpu.canvas_mode=.Tiled
        case: return "unknown canvas profile"
        }
    }
	trace: ^os.File
    if o.trace != "" {
        file,err := os.open(o.trace,{.Write,.Create,.Excl},{.Read_User,.Write_User})
        if err != nil { return "world trace needs a new file" }
        trace = file
        app.link,app.step = trace,trace_step
    }
    defer if trace != nil { os.close(trace) }
    if o.join != "" { app.link, app.step = client, game.step; app.journal_clock=true }
	if o.display != "" || workspace { app.display = &display }
    if o.join!="" { app.propose,app.canvas_ack=game.propose,game.canvas_ack }
	adapter: p.Adapter
	if app.host != nil { p.describe(app.host,&adapter) }
    if why := player.boot_root(app,sys,image,o.size,adapter,events=o.cart==""); why != "" { return why }
	phase(start,"root")
	if d.trace_boot && guest.pack != nil {
		fmt.println("pack_root",pack.reads,"pages",pack.bytes,"bytes of",pack.media.length)
	}
	defer if d.trace_boot && pack.file != nil {
		fmt.println("pack_total",pack.reads,"pages",pack.bytes,"bytes of",pack.media.length)
	}
    if o.serve { return game.serve(&guest,&variable,seed,o.marker,image.expected,folder,o.seats,o.limit,world.seat_note,&world.workspace.receipts,o.pane,world.pin_preview(),world.workspace.name) }
    if sys.force_portable && guest.guest.vm==nil {return "wrong portable executor"}
    fmt.println("boot","native" if guest.linked.init != nil else "wasmtime",path if o.cart == "" else o.cart,o.room,adapter.name,adapter.backend,time.tick_since(start))
	if window!=nil && o.join!="" {
        window.user=app
        window.drop_file=proc(user:rawptr,path:string) {
            if why:=player.drop_executor((cast(^player.Player)user).desktop,path);why!="" {fmt.eprintln(why)}
        }
    }
    grant_pending:=o.grant_file!=""
    if window != nil && !platform.show(window) { return "show window" }
	last_key := -1
    last_script:=max(u64)
    last_text := max(u64)
	failed_at: u32
	view := platform.Viewport{o.size,100}
	live_start: u64
	shot := 0
	last_view_revision: u32
	// Measure submission intervals, including backpressure and transfer-only
	// ticks. Keep logging outside the loop. These are CPU clock readings.
	trace_frames := o.headless && o.limit > 0 && (o.profile || o.warmup>0 || p.FRAME_TRACE || os.get_env("COMPUTER_FRAME_TRACE",context.temp_allocator)=="1")
	// Opt in only for benchmarks against renderers that fence every frame.
	fence_frames := trace_frames && os.get_env("COMPUTER_FRAME_FENCE",context.temp_allocator)=="1"
	measuring := false
	steps: [dynamic][3]i64
	defer delete(steps)
	projection_changes: [dynamic][2]int
	defer delete(projection_changes)
	intervals: [dynamic]i64
	defer delete(intervals)
	if trace_frames {
		if fence_frames { fmt.println("frame_fence enabled") }
		fmt.println("gpu_offer",o.size,adapter.texture_edge,adapter.storage_bytes,adapter.features,adapter.device_profile)
	}
	last_submit := time.tick_now()
	app.replaying = o.join != ""
	for !app.closed && (app.replaying || o.limit == 0 || u64(guest.tick)-live_start < o.limit || app.stream.dirty) {
		defer free_all(context.temp_allocator)
		if app.replaying && !app.stream.dirty && !client.starting {
			live_start = u64(guest.tick)
			app.replaying = false
			phase(start,"live")
			fmt.println("live at tick",live_start,"sequence",client.sequence)
		}
		if tape != nil && u64(guest.tick) < o.limit {
			copy(variable[:],tape[32+int(guest.tick)*len(variable):][:len(variable)])
		}
		if d := app.desktop; o.fail_child && d != nil && failed_at == 0 && d.frame.visible & 3 == 3 {
			d.panes[1].budget = 1
			failed_at = d.panes[0].guest.tick
		}
        if len(o.scripted)>0 && !app.replaying && last_script!=u64(guest.tick) {
            last_script=u64(guest.tick)
            for item in o.scripted {
                if item.tick==last_script-live_start { append(&app.controls.events,item.event) }
            }
        }
		if event,ok := o.text[u64(guest.tick)-live_start]; ok && !app.replaying && last_text != u64(guest.tick) {
            append(&app.controls.events,w.Event(event))
            last_text = u64(guest.tick)
        }
        if i := int(u64(guest.tick)-live_start)*2; !app.replaying && i < len(o.keys) && i != last_key {
			key, valid := strconv.parse_uint(o.keys[i:i+2],16)
			if !valid { return "invalid HID sequence" }
			if key != 0 {
				pair := w.tap(u32(key))
				append(&app.controls.events,..pair[:])
			}
			last_key = i
		}
        before:=guest.tick
		frames := app.frames
		// Drain startup work once. Never count journal catch-up or warmup
		// submissions as measured gameplay, including on a late join.
		if !measuring && (trace_frames || o.gpu_profile) && !app.replaying && u64(before)-live_start>=o.warmup {
			p.poll(app.host,2)
			if o.gpu_profile { p.begin_profile(app.host) }
			app.profiling = o.profile
			measuring = true
            app.host.screen.gpu.canvas_stats={}
			last_submit = time.tick_now()
		}
		if app.profiling { app.tick_time,app.poll_time,app.submit_time = 0,0,0 }
        // A guest diagnostic may live in this tick's temporary arena.
        if why := player.drive(app,window,view); why != "" { return strings.clone(why) }
		if app.provider == .Failed { return "invalid or unavailable Stitch provider" }
		if app.provider == .Finished { return "" }
		if grant_pending && !app.replaying && u64(guest.tick)-live_start>=o.grant_at {
            if why:=player.drop_executor(app.desktop,o.grant_file);why!="" {return why}
            grant_pending=false
        }
        if app.profiling && guest.tick!=before {
			if desk:=app.desktop; desk!=nil {
				scale:=int(desk.frame.dpr)
				if len(projection_changes)==0 || projection_changes[len(projection_changes)-1].y!=scale {
					append(&projection_changes,[2]int{len(steps),scale})
				}
			}
			append(&steps,[3]i64{i64(app.tick_time),i64(app.poll_time),i64(app.submit_time)})
		}
		if trace_frames && measuring && frames != app.frames {
			if fence_frames { p.poll(app.host,2) }
			now := time.tick_now()
			append(&intervals,i64(time.tick_diff(last_submit,now)/time.Microsecond))
			last_submit = now
		}
		if frames==0 && app.frames!=0 { phase(start,"first_submit") }
		// A slow viewer can skip views while replaying the journal. Capture
		// the first real submission at or after each requested live tick.
		if shot<len(o.captures) && !app.replaying && frames!=app.frames {
			elapsed:=u64(guest.tick)-live_start
			if client.document_revision != last_view_revision {
				last_view_revision = client.document_revision
				fmt.println("view submitted",guest.tick,"live",elapsed,"revision",last_view_revision)
			}
			for shot<len(o.captures) && elapsed>=o.captures[shot].tick {
				p.poll(app.host,2)
				if why:=capture_output(app,o.size,o.captures[shot].file); why!="" { return why }
				fmt.println("capture",o.captures[shot].file,"tick",guest.tick,"live",elapsed,"revision",client.document_revision,"presence",client.presence)
				shot+=1
			}
		}
        if len(o.scripted)>0 && !app.replaying && before!=guest.tick {
            fmt.println("view",u64(before)-live_start,client.confirmed,client.sequence,app.stream.submission.camera[:5])
        }
    }
	phase(start,"submitted")
	if o.provider_stdin { return "room closed before provider finished" }
    p.poll(app.host,2)
	phase(start,"drained")
	if trace_frames {
		fmt.println("drain_us",i64(time.tick_since(last_submit)/time.Microsecond))
		fmt.println("submit_intervals_us",intervals[:])
	}
	if o.profile {
        fmt.println("tick_poll_submit_ns",steps[:])
        stats:=app.host.screen.gpu.canvas_stats
        q:=&app.host.screen.gpu.quality
        fmt.println("quality",q.menu.mode,"3d_frames",q.frames,"step",q.control.step,"changes",q.control.changes,
                    "samples",q.samples,"last_ms",q.last_ms,"unavailable",q.unavailable)
        fmt.println("canvas",app.host.screen.gpu.canvas_mode,"offered",stats.offered,"uploaded",stats.uploaded,
                    "writes",stats.writes,"uniforms",stats.uniforms,"full",stats.full,"partial",stats.partial,
                    "skipped",stats.skipped,"tiles",stats.tiles,"painted",stats.painted)
        player.report_traffic(app)
    }
	if len(projection_changes)>0 { fmt.println("projection_frame_density",projection_changes[:]) }
	if o.gpu_profile {
		profile := app.host.screen.gpu.profile
		if profile==nil { return "no measured GPU frames" }
		for label,c in profile.passes {
			n := c.samples-c.missing
			fmt.println("gpu_pass",label,"samples",n,"unavailable",c.missing,"mean_us",c.total/f64(max(n,1))/1000,"max_us",c.peak/1000)
		}
		for label,c in profile.draws {
			fmt.println("gpu_draw",label,"draws",c.samples,"visible",c.samples-c.missing)
		}
		if profile.failures!=0 { return "GPU query readback failed" }
	}
	if d.failed(&app.host.screen.gpu,app.message[:]) { return "GPU execution" }
	if o.join != "" {
        fmt.println("max journal lag",client.peak,"skipped views",client.skipped,"predicted",client.predicted)
		fmt.println("live ticks",u64(guest.tick)-live_start,"confirmed",client.confirmed,"sent",client.sequence,"snapshots",client.socket.snapshots)
	}
	fmt.println("ticks",guest.tick,"frames",app.frames,"elapsed",time.tick_since(start),
	            "audio",audio.snapshot(&app.audio).published,"camera",app.stream.submission.has_camera)
	if d := app.desktop; d != nil {
        if o.profile { fmt.println("compositor","native" if d.root.guest.linked.init!=nil else "wasmtime","native_panes",player.native_count(d)) }
		if sys.force_portable {
            if d.root.guest.guest.vm==nil || player.native_count(d)!=0 {return "wrong Workshop executor"}
            fmt.println("wasmtime modules",e.module_count(&modules),"instances",e.module_loads(&modules),"compile",modules.compile_time,"DSP modules",e.module_count(&d.rack.pool.modules))
        }
        fmt.println("display",d.root.guest.tick,"visible",d.frame.visible,"faults",d.faults,"links",len(d.links),"processors",len(d.rack.nodes))
		if o.headless && d.canvas.board!=0 {
            fmt.println("projected PCM peak",d.rack.peak)
            for node in d.rack.nodes {
                id:=d.display.apps[d.slots[node.port].app].info.id
                fmt.println("panel",id,"playing",node.words[0]&256!=0)
            }
            // Document panes participate in the project without a processor.
            for &pane,port in d.panes {
                if pane.guest==nil {continue}
                if asset:=pane.asset_snapshot; len(asset)>0 {
                    id:=d.display.apps[d.slots[port].app].info.id
                    hash:=a.digest(asset)
                    fmt.println("panel",id,"checkpoint",len(asset),string(hex.encode(hash[:],context.temp_allocator)))
                }
            }
        }
        if d.canvas.layout.x != 0 { fmt.println("projection",d.frame.pixels.x,d.frame.pixels.y,"layout",d.canvas.layout.x,d.canvas.layout.y,"density",d.frame.dpr) }
	}
	if o.fail_child {
		d := app.desktop
		if d == nil || failed_at == 0 || d.faults != 1 || d.frame.visible&1 == 0 ||
		   d.panes[0].guest.tick <= failed_at || !app.stream.submission.has_camera {
			return "missing surviving pane or game after guest failure"
		}
		fmt.println("sibling survived",failed_at,"->",d.panes[0].guest.tick)
	}
	if app.closed && o.capture != "" { return "closed before capture" }
	if o.headless && !app.closed {
		if app.frames == 0 { return "no output" }
		if shot!=len(o.captures) { return "missing requested frame" }
		return capture_output(app,o.size,o.capture)
	}
	return ""
}

main :: proc() {
	args := os.args[1:]
    when ODIN_OS == .Darwin {
        if len(args)==0 {
            dir,_:=os.get_executable_directory(context.temp_allocator)
            if strings.has_suffix(dir,"/Contents/MacOS") { computer.start();return }
        }
    }
    if len(args)>0 {
		switch args[0] {
		case "--help","help":
            fmt.println("computerjack desktop [--boot FILE] [--headless TICKS]   Open Stitch or a cartridge")
            fmt.println("computerjack open PROGRAM [FILE]                       Open a program in Stitch")
            fmt.println("computerjack play [--map NAME | --join FILE]           Enter World")
            fmt.println("computerjack play --join FILE --provider-stdin         Publish a local Stitch feed until EOF")
            fmt.println("computerjack serve [--map NAME] [--players COUNT]      Host a private room")
            return
        case "desktop":
            os.args=os.args[1:]
            computer.start()
            return
        case "workbench":
            if len(args)==1 || (len(args)==3 && args[1]=="--map") {
                room:=args[2] if len(args)==3 else ""
                if why:=run({serve=true,pane=true,seats=1,room=room,size={1280,800}}); why!="" { fmt.eprintln(why); os.exit(1) }
                return
            }
            if len(args)!=2 { os.exit(2) }
            pin:n.Digest
            copy(pin[:],#load(DIR+"game.pin"))
            if why:=game.workbench(args[1],pin); why!="" { fmt.eprintln(why); os.exit(1) }
            return
        case "open", "--serve", "--probe-host", "--boot", "--open":
			computer.start()
			return
		case "--headless":
			if len(args)>2 && args[2]=="--boot" {
				computer.start()
				return
			}
		}
	}
	serve := len(args) > 0 && args[0] == "serve"
	if serve || len(args) > 0 && args[0] == "play" { args = args[1:] }
	o, ok := parse(args,serve)
    defer delete(o.text)
	defer delete(o.captures)
    defer delete(o.scripted)
	if !ok {
		fmt.eprintln("computerjack [serve | play --join FILE] [--map NAME|PROJECT/data/maps/NAME/map.fmap] [--exec COMMAND] [--options KV3] [--cart NAME] [--display PACK] [--fail-child] [--resolution WxH] [--quality auto|low|medium|high] [--headless --quit-after TICKS [--capture-bgra FILE] [--capture-at TICK=FILE] [--replay FILE] [--text-at TICK=TEXT]] [--keys HEX]")
		os.exit(2)
	}
	if why := run(o); why != "" { fmt.eprintln(why); os.exit(1) }
}
