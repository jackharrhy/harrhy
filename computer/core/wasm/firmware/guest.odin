// For qualified built-in board images only. This path has no host imports.
package firmware

import "base:runtime"
import "core:time"
import e "../wasmtime"
import f "../../board/firmware_runtime"
import s "../../board/silicon"

PROFILE :: #config(PROFILE_TICK,false)
Tick_Cost :: struct { calls, gas, peak: u64, elapsed: time.Duration }

Profile_Data :: Tick_Cost when PROFILE else struct {}

Guest :: struct {
    profile: Profile_Data,
    vm: e.Instance,
    code: []byte,
    approved: []Image,
    allocator: runtime.Allocator,
    pending: ^Flash,
    staging, written: []byte,
    checksum: u32,
    received: int,
    runtime: e.Runtime,
    pages: u32,
    allowance: u64,
    halted, single, held: bool,
    descriptor: f.Descriptor,
    cycle: f.Cycle,
    fault: e.Result,
}

close :: proc(g: ^Guest) {
    if g.allocator.procedure != nil { context.allocator = g.allocator }
    if g.pending != nil {
        close(&g.pending.guest)
        delete(g.pending.spans)
        free(g.pending)
    }
    delete(g.staging)
    delete(g.written)
    e.close(&g.vm)
    g^ = {}
}

open :: proc(g: ^Guest, code: []byte, rt: e.Runtime, pages: u32, allowance: u64) -> (error: string) {
    if g.vm.vm != nil || allowance == 0 { return "invalid firmware session" }
    if why := e.open(&g.vm, code, rt, pages, start_cost=allowance); why != "" { return why }
    g.allocator = context.allocator
    defer if error != "" { close(g) }
    e.budget(&g.vm, allowance)
    at, result := e.invoke(&g.vm, "fb_abi_desc_ptr")
    if result.code != 0 { return "descriptor export failed" }
    mem := e.bytes(&g.vm)
    d, issue := f.decode(mem,int(at))
    if issue != "" { return issue }
    if !e.has_function(&g.vm,"tick") { return "missing tick" }
    g.code, g.runtime, g.pages, g.allowance = code, rt, pages, allowance
    g.descriptor = d
    g.cycle = {rate=allowance,temp=25000}
    f.clear_rings(mem,d)
    if e.has_function(&g.vm,"init") {
        e.budget(&g.vm, allowance)
        result = e.invoke_void(&g.vm,"init")
        if result.code != 0 { return "init failed" }
    }
    return ""
}

invoke :: proc "c"(provider: rawptr, frame: u32, allowance: u64, remaining: ^u64) -> bool {
    context = runtime.default_context()
    g := cast(^Guest)provider
    e.budget(&g.vm, allowance)
    when PROFILE { start := time.tick_now() }
    g.fault = e.invoke_void(&g.vm,"tick",frame)
    when PROFILE { g.profile.elapsed += time.tick_since(start) }
    remaining^ = allowance-min(allowance,e.used(&g.vm))
    when PROFILE {
        g.profile.calls += 1
        g.profile.gas += allowance-remaining^
        g.profile.peak = max(g.profile.peak,allowance-remaining^)
    }
    return g.fault.code == 0
}

step :: proc(g: ^Guest, frame, pins: u32, ceiling: u64) -> (output: u32, ok: bool) {
    if g.pending != nil { publish_flash(g,nil) }
    if g.vm.vm == nil || g.cycle.faulted || ceiling < 1000 { return }
    if g.held || (g.halted && !g.single) { return s.word(e.bytes(&g.vm)[g.descriptor.output:]), true }
    g.single = false
    d := g.descriptor
    s.write(e.bytes(&g.vm)[d.input:],pins)
    f.tick(&g.cycle,frame,ceiling,g,invoke)
    mem := e.bytes(&g.vm)
    if g.fault.code != 0 { s.drain(mem[d.tx:][:d.tx_size],d.wrapping) }
    return s.word(mem[d.output:]), !g.cycle.faulted
}
