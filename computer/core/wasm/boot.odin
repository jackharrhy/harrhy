// Local, vetted builds only. The guest can read its pack and explicit mounts.
package wasm

import "core:hash"
import "core:fmt"
import "core:strings"
import "core:time"
import "core:unicode/utf8"
import le "core:encoding/endian"
import a "../assets"
import e "edge"
import control "../../shared/guest"
import nv "../validator"
LINK_VALIDATOR :: #config(LINK_VALIDATOR,false)

Offer :: struct {
	width, height, pages, asset_kib, features, authority, texture_edge, storage_bytes: u32,
    device_profile: [16]u32,
}

Boot_Times :: struct {
	bios: e.Setup,
	scan, post, admission, configure, initialize: time.Duration,
}

// Only a statically linked, trusted program may supply these entry points.
Linked :: struct {
    destroy: proc "c"(),
    init: proc "c"(host: rawptr) -> i32,
    tick: proc "c"(host: rawptr, rx: [^]byte, size: u32, tx: [^]byte, cap: u32) -> i32,
}

Session :: struct {
    devices: rawptr,
    commit: proc(rawptr, ^Session, []byte) -> string,
    linked: Linked,
    initialized: bool,
    compile_guest, cache_hit: bool,
    rx_bytes: u32,
	native: nv.State,
	validator, guest: e.Instance,
	offer: Offer,
	files: map[string][]byte,
    resources: control.Port,
	pack: ^a.Paged_Archive,
	library_pin: []byte,
	library_path: string,
	library_pages: a.Paged_Archive,
	patch: ^a.Patch,
	resident: [dynamic][]byte,
    document: proc(s:^Session,op:u32,req,out:[]byte)->i32,
	programs: []Program,
	rx, tx: Region,
	stage, stage_cap, caps, input, directory, commands, coproc: u32,
	authority, ram, dt, max_file, calls, io: u32,
	calls_left, bytes_left: u32,
	bootstrap, active, ring: bool,
	tick, sequence: u32,
	received: int,
	error: string,
	times: Boot_Times,
}

Desktop :: struct {pack: []byte, catalog_count: u32}
Mount :: struct {path: string, data: []byte}
Region :: struct {at, size: u32}
Program :: struct {source: string, inputs: u32}

contains :: proc(mem: []byte, at, size: u32) -> bool {
	return u64(at) + u64(size) <= u64(len(mem))
}

overlap :: proc(a,b: Region) -> bool {
	return u64(a.at) < u64(b.at)+u64(b.size) && u64(b.at) < u64(a.at)+u64(a.size)
}

close :: proc(s: ^Session) {
    control.destroy(&s.resources)
    if s.initialized && s.linked.destroy != nil { s.linked.destroy() }
	e.close(&s.guest)
	when LINK_VALIDATOR { nv.close(&s.native) }
	e.close(&s.validator)
	delete(s.files)
	if s.library_pages.file != nil { a.paged_close(&s.library_pages) }
	for data in s.resident { delete(data) }
	delete(s.resident)
	delete(s.programs)
	s^ = {}
}

call :: proc(s: ^Session, i: ^e.Instance, label: string, args: ..u32) -> u32 {
	if s.error != "" { return 0 }
	when LINK_VALIDATOR {
        if i == &s.validator && len(s.native.reservation) != 0 {
            value, ok := nv.invoke(s.native,label,args)
            if !ok { s.error = label }
            return value
        }
    }
    value, result := e.invoke(i,label,..args)
	if result.code != 0 { s.error = label }
	return value
}

arena :: proc(s: ^Session) -> []byte {
    when LINK_VALIDATOR {
        if len(s.native.reservation) != 0 { return nv.view(s.native) }
    }
    return e.view(s.validator.memory)
}

stage_write :: proc(s: ^Session, at: u32, data: []byte) -> bool {
    return write_bytes(arena(s),at,data)
}

write :: proc(i: ^e.Instance, at: u32, data: []byte) -> bool {
	return write_bytes(e.view(i.memory),at,data)
}

write_bytes :: proc(mem: []byte, at: u32, data: []byte) -> bool {
	if int(at) > len(mem) || len(data) > len(mem)-int(at) { return false }
	copy(mem[at:],data)
	return true
}

word :: proc(data: []byte, at := 0) -> u32 {
	n, _ := le.get_u32(data[at:], .Little)
	return n
}

limits :: proc(s: ^Session, i: ^e.Instance) -> bool {
	return call(s,i,"memory_limits",s.offer.pages,s.offer.asset_kib) == 1
}

// The BIOS consumes the whole authenticated image. Only the executable
// prefix reaches the compiler. The staging window can end inside code or data.
post :: proc(s: ^Session, rt: e.Runtime, bios, cart: []byte, expected: a.Digest) -> string {
	b: e.Instance
	if why := e.open(&b,bios,rt,65535); why != "" { return why }
	s.times.bios = b.setup
	start := time.tick_now()
	defer s.times.post = time.tick_since(start)
	defer e.close(&b)
	desktop := e.VMGetFunctionType(b.vm,e.name("desktop_executor")) != nil
    isa, abi, board, transport := u32(1),u32(2),u32(6),u32(5)
    if desktop {
        board, transport = 5,2
        if s.linked.init != nil {
            isa = 2 if ODIN_ARCH == .arm64 else 3
            abi = 4
        }
        if call(s,&b,"desktop_executor",isa) != 1 { return "BIOS executor" }
    } else if s.linked.init != nil { return "native executor needs updated BIOS" }
	if call(s,&b,"boot_limits",s.offer.pages,s.offer.asset_kib) != 1 { return "BIOS offer" }
	capacity := int(call(s,&b,"rom_cap"))
	split := len(cart) > capacity
	size := min(capacity,len(cart))
	pin := expected
	if size == 0 || !write(&b,call(s,&b,"rom"),cart[:size]) ||
	   !write(&b,call(s,&b,"expected"),pin[:]) { return "BIOS staging" }
	n, crc := u32(len(cart)), hash.crc32(cart)
	if split {
		if call(s,&b,"boot_split",u32(size),hash.crc32(cart[:size]),n,crc,0) != 1 { return "boot_split" }
	} else if call(s,&b,"boot",n,crc,0) != 1 { return "boot" }
	event := u32(0)
	// Same POST step watchdog as the browser.
	for _ in 0..<512 {
		event = call(s,&b,"step")
		if event != 0 || s.error != "" { break }
	}
	if event != 1 { return "BIOS POST" }
	if split {
		at, room := call(s,&b,"tail_buf"), int(call(s,&b,"tail_cap"))
		if room <= 0 { return "BIOS tail capacity" }
		for pos := size; pos < len(cart); pos += room {
			part := cart[pos:min(len(cart),pos+room)]
			if !write(&b,at,part) || call(s,&b,"tail_feed",u32(len(part))) != 1 { return "BIOS tail" }
		}
	}
	addr := call(s,&b,"ready")
	mem := e.view(b.memory)
	if addr == 0 || !contains(mem,addr,640) { return "BIOS handoff" }
	h := mem[addr:]
	if word(h) != 0x31424246 || word(h,8) != 640 || word(h,16) != isa || word(h,20) != abi ||
	   word(h,24) != board || word(h,28) != transport || word(h,48) != n || word(h,52) != crc { return "FBB1 mismatch" }
	return s.error
}

mount :: proc(s: ^Session, raw: []byte) -> string {
	entries, why := a.mount(raw)
	if why != "" { return why }
	defer delete(entries)
	// assets.mount has already validated every row and all payload padding.
	for item in entries {
		if reserved_mount(item.path) { return "reserved library mount" }
		s.files[item.path] = item.data
	}
	return s.error
}

reserved_mount :: proc(path: string) -> bool {
    return strings.has_prefix(path, "lib/") || strings.has_prefix(path, "mnt/lib/") ||
           strings.has_prefix(path, "mnt/font/") || strings.has_prefix(path, "mnt/theme/")
}

// GPU admission and hint labels need stable slices. Ordinary assets are
// visible through STAT and READ without allocating their contents here.
mount_paged :: proc(s: ^Session) -> string {
	for key,span in s.pack.spans {
        if reserved_mount(key) { return "reserved library mount" }
		if !strings.has_prefix(key,"info/gpu/") && key != "info/gpu.names" && key != "src/cart.kv3" { continue }
		data := make([]byte,span.size)
		append(&s.resident,data)
		n,ok := a.paged_read(s.pack,span,0,data)
		if !ok || n != span.size { return "invalid GPU metadata page" }
		s.files[key] = data
	}
	return ""
}

admit_programs :: proc(s: ^Session) -> string {
	v := &s.validator
	if s.coproc & (512|2048) == 0 { return s.error }
	count := 0
	for key in s.files {
		if strings.has_prefix(key,"info/gpu/") { count += 1 }
	}
	// The two sampler descriptors share the upper 20 bits of a program word.
	if count == 0 || count > 0xfff { return "program count" }
	s.programs = make([]Program,count)
	for &program, index in s.programs {
		id := u32(index+1)
		buf: [32]byte
		src := s.files[fmt.bprintf(buf[:],"info/gpu/%d.wgsl",id)]
        if len(src)==0 || u64(len(src))>u64(max(u32)) || !utf8.valid_string(string(src)) { return "invalid GPU source" }
        size := u32(len(src))
        at := call(s,v,"fgs1_prefix_ptr",size)
        if at==0 || !stage_write(s,at,src) { return "cannot reserve GPU program staging" }
        if call(s,v,"program_admit",size)!=id { return "program admission" }
		program = {string(src),call(s,v,"program_inputs",id)}
	}
	return s.error
}

// The caller owns the backing image and mounts until close. Keep the
// session at a stable address because the guest calls back through it.
boot :: proc(s: ^Session, rt: e.Runtime, offer: Offer, bios, validator, cart: []byte, expected: a.Digest, mounts: []Mount = nil, desktop: ^Desktop = nil) -> (reason: string) {
	if len(s.native.reservation) != 0 || s.guest.vm != nil || s.validator.vm != nil { return "session already started" }
	if len(cart) > int(max(u32)) { return "FBB1 length overflow" }
	start := time.tick_now()
	m, err := a.scan(cart,.Compile)
	s.times.scan = time.tick_since(start)
	if err != "" { return err }
	if m.bad_import || m.imports > 1 || !m.max_present || m.bom_end-m.bom_at != 144 { return "invalid cart profile" }
	s.offer = offer
	defer if reason != "" { close(s) }
	// Only explicit firmware runs simulate ROM enumeration and POST.
	// Direct launch still checks identity before any guest code executes.
	if s.pack != nil {
		if len(bios) != 0 || m.data_at != 0 || s.pack.file == nil ||
		   s.pack.image != expected || a.digest(cart) != s.pack.code { return "game code or pack identity mismatch" }
	} else if len(bios) != 0 {
		if why := post(s,rt,bios,cart,expected); why != "" { return why }
	} else if a.digest(cart) != expected { return "cartridge digest mismatch" }
	v, g := &s.validator, &s.guest
	when LINK_VALIDATOR {
        if s.linked.init != nil && !nv.open(&s.native) { return "validator reservation" }
    }
    if len(s.native.reservation) == 0 {
        if s.linked.init != nil { return "linked cart requires the native validator" }
        if why := e.open(v,validator,rt,65535); why != "" { return why }
    }
	start = time.tick_now()
	if !limits(s,v) { return "validator offer" }
	s.stage, s.stage_cap = call(s,v,"staging_ptr"), call(s,v,"staging_cap")
	if desktop != nil {
		if call(s,v,"set_stage_b_parent",1) != 1 ||
		   call(s,v,"set_catalog_count",desktop.catalog_count) != desktop.catalog_count { return "desktop configuration" }
		if len(desktop.pack) != 0 {
			if why := mount(s,desktop.pack); why != "" { return why }
		}
	}
	if s.pack != nil {
		if why := mount_paged(s); why != "" { return why }
	} else if m.data_at > 0 {
		if why := mount(s,cart[m.data_at:]); why != "" { return why }
	}
    defer control.resumed(&s.resources)
	for item in mounts {
        if reserved_mount(item.path) { return "reserved library mount" }
        if item.path == "mnt/resume/state.fgs1" && !control.resume(&s.resources, item.data) {return "invalid checkpoint mount"}
		if (!strings.has_prefix(item.path,"mnt/") && !(desktop!=nil && item.path=="sys/inputs")) || a.virtual_path(item.path) != "" { return "invalid mount" }
		s.files[item.path] = item.data
	}
	has_rx := m.exports & 32 != 0
	for value,i in offer.device_profile {
        if value != 0 && call(s,v,"gpu_profile",u32(i),value) != 1 { return "invalid enabled device profile" }
    }
    if offer.texture_edge != 0 && call(s,v,"gpu_limits",offer.texture_edge,offer.storage_bytes) != 1 { return "texture offer" }
	if s.stage_cap < 144 || !stage_write(s,s.stage,cart[m.bom_at:m.bom_end]) ||
	   call(s,v,"bom_validate_and_provision",144,m.initial,m.maximum,offer.features,u32(has_rx),offer.width,offer.height,offer.authority) != 0 { return "FBM1 grant" }
	s.ram, s.dt = call(s,v,"prov_ram_bytes"), call(s,v,"prov_dt_units")
	s.stage, s.stage_cap = call(s,v,"staging_ptr"), call(s,v,"staging_cap")
	s.directory = call(s,v,"tx_scene_ptr")
	s.calls, s.io = call(s,v,"prov_max_syscalls"), call(s,v,"prov_max_syscall_io")
	s.max_file, s.authority = call(s,v,"prov_max_file_bytes"), call(s,v,"prov_authority")
    if s.document!=nil { s.files["mnt/author"]=transmute([]byte)string("1") }
	s.caps, s.input = call(s,v,"caps_ptr"), call(s,v,"rx_ptr")
	s.coproc = call(s,v,"prov_coproc_bits")
	s.ring = has_rx && call(s,v,"prov_features") & 32768 != 0
	tx := call(s,v,"prov_tx_bytes")
	pages := s.ram / 65536
	if s.error != "" { return s.error }
	if pages < m.initial || pages > min(m.maximum,offer.pages) || s.ram%65536 != 0 ||
	   s.authority &~ offer.authority != 0 { return "invalid grant" }
	if why := admit_programs(s); why != "" { return why }
	s.times.admission = time.tick_since(start)
	if s.linked.init != nil {
        if s.linked.tick == nil || !has_rx || !s.ring || tx > s.stage_cap { return "linked ABI" }
        s.rx.size, s.tx.size = 80+15360, tx
        s.sequence = 1
        s.calls_left, s.bytes_left = s.calls, call(s,v,"prov_max_init_io")
        s.active, s.bootstrap = true, true
        defer s.active, s.bootstrap = false, false
        begin := time.tick_now()
        rc := s.linked.init(s)
        s.times.initialize = time.tick_since(begin)
        if rc != 0 { return fmt.tprintf("linked init %d",rc) }
        s.initialized = true
        return s.error
    }
    code := cart[:m.code_end]
    guest_runtime := rt
    local: [1]e.Artifact
    // A projected desktop may also be shipped in the player. Prefer its
    // byte-matched build artifact before compiling an admitted guest locally.
    if s.compile_guest && e.has_builtin(rt,code) {
        s.cache_hit = true
    } else if s.compile_guest {
        image,hit,why := compile_local(code)
        if why != "" { return why }
        s.cache_hit = hit
        local[0] = {code,image}
        guest_runtime = {mode=.AOT,builtins=local[:]}
    }
    defer delete(local[0].image)
    if why := e.open(g,code,guest_runtime,pages,syscall,s); why != "" { return why }
    // WasmEdge evaluates global initializers during instantiation even for
    // AOT modules. Only exported calls can indicate interpreter fallback.
    if guest_runtime.mode == .AOT { e.StatisticsClear(g.stats) }
	start = time.tick_now()
	if e.VMGetFunctionType(g.vm,e.name("fe_wasm_growable")) == nil && pages > m.initial {
		if e.MemoryInstanceGrowPage(g.memory,u64(pages-m.initial)).code != 0 { return "initial growth" }
	}
	if m.exports & 2 != 0 && call(s,g,"fe_wasm_configure",s.ram,tx) != 0 { return "configure" }
	s.rx = {call(s,g,"fe_wasm_tick_in_ptr"),72}
	if s.ring { s.rx.size = call(s,g,"fe_wasm_tick_in_cap") }
	s.tx = {call(s,g,"fe_wasm_cmd_buf_ptr"),call(s,g,"fe_wasm_cmd_buf_cap")}
    if guest_runtime.mode == .AOT && e.interpreted(g) { return "cart fell back to interpreter" }
	mem := e.view(g.memory)
	if s.error != "" { return s.error }
	if s.ring && (s.rx.size < 80 || s.rx.size > 80+15360 || (s.rx.size|s.rx.at)&15 != 0) ||
	   s.tx.at == 0 || s.tx.at%16 != 0 || s.tx.size == 0 || s.tx.size > tx ||
	   !contains(mem,s.rx.at,s.rx.size) || !contains(mem,s.tx.at,s.tx.size) || overlap(s.rx,s.tx) { return "ring layout" }
	s.sequence = 1
	s.calls_left, s.bytes_left = s.calls, call(s,v,"prov_max_init_io")
	s.active, s.bootstrap = true, true
	defer s.active, s.bootstrap = false, false
	s.times.configure = time.tick_since(start)
	start = time.tick_now()
	rc := call(s,g,"fe_wasm_init")
	s.times.initialize = time.tick_since(start)
	if s.error != "" { return s.error }
	if rc != 0 { return fmt.tprintf("guest initialization failed (fe_wasm_init=%d, authority=%d, ram=%d)",i32(rc),s.authority,s.ram) }
	return ""
}
