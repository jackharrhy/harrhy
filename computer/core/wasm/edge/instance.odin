package edge

import "base:runtime"
import "core:time"

Setup :: struct {
	code_bytes: int,
	opt: i32,
	create, load, validate, instantiate: time.Duration,
}

// AOT is native code. Only the trusted builder can supply this table. A cart
// never contributes compiled bytes, even when it has its own custom sections.
Artifact :: struct {source, image: []byte}
Runtime :: struct {
	mode: Mode,
	builtins: []Artifact,
	modules: ^Modules,
}

@(private)
executable :: proc(rt: Runtime, code: []byte) -> []byte {
	if rt.mode != .AOT { return code }
	for item in rt.builtins {
		if string(code) == string(item.source) { return item.image }
	}
	return nil
}

has_builtin :: proc(rt: Runtime, code: []byte) -> bool {
    return rt.mode == .AOT && len(executable(rt,code)) != 0
}

Instance :: struct {
	vm, stats, memory, env: rawptr,
	sys: Syscall,
	data: rawptr,
	scratch: [dynamic]Value,
	setup: Setup,
}

Syscall :: #type proc(data: rawptr, memory: []byte, args: [6]u32) -> i32

name :: proc(s: string) -> Name {
	return {u32(len(s)), raw_data(s)}
}

@(private)
callback :: proc "c"(data, frame: rawptr, args, results: [^]Value) -> Result {
	context = runtime.default_context()
	i := (^Instance)(data)
	memory := view(CallingFrameGetMemoryInstance(frame, 0))
	if len(memory) == 0 { return {2} }
	values: [6]u32
	for &v, j in values { v = u32(ValueGetI32(args[j])) }
	results[0] = ValueGenI32(i.sys(i.data, memory, values))
	return {}
}

@(private)
register :: proc(i: ^Instance) -> string {
	i.env = ModuleInstanceCreate(name("env"))
	if i.env == nil { return "cannot create env" }
	t := ValTypeGenI32()
	params := [6]Kind{t,t,t,t,t,t}
	signature := FunctionTypeCreate(raw_data(params[:]), len(params), &t, 1)
	if signature == nil { return "cannot create fe_sys type" }
	defer FunctionTypeDelete(signature)
	fn := FunctionInstanceCreate(signature, callback, i, 0)
	if fn == nil { return "cannot create fe_sys" }
	if result := ModuleInstanceAddFunction(i.env, name("fe_sys"), fn); result.code != 0 {
		FunctionInstanceDelete(fn)
		return string(ResultGetMessage(result))
	}
	if result := VMRegisterModuleFromImport(i.vm, i.env); result.code != 0 {
		return string(ResultGetMessage(result))
	}
	return ""
}

// Instances with host callbacks and their import data must stay at stable
// addresses until close. Admission belongs to the caller.
open :: proc(i: ^Instance, code: []byte, rt: Runtime, pages: u32, sys: Syscall = nil, data: rawptr = nil, start_cost: u64 = max(u64)) -> (reason: string) {
	if i.vm != nil || pages == 0 || len(code) < 8 || len(code) > int(max(u32)) ||
	   string(code[:8]) != "\x00asm\x01\x00\x00\x00" { return "invalid instance or module" }
	start := time.tick_now()
	image := executable(rt,code)
	if len(image)==0 || len(image)>int(max(u32)) { return "no matching built-in code" }
	if rt.modules != nil && (rt.mode != .AOT || len(image) <= len(code) ||
	   string(image[:len(code)]) != string(code)) { return "invalid shared AOT artifact" }
	c := ConfigureCreate()
	if c == nil { return "cannot configure WasmEdge" }
	defer ConfigureDelete(c)
	ConfigureAddProposal(c, EXCEPTIONS)
	ConfigureSetMaxMemoryPage(c, u64(pages))
	ConfigureSetRunMode(c, rt.mode)
	when #config(EDGE_OPT,-1) >= 0 { ConfigureCompilerSetOptimizationLevel(c,#config(EDGE_OPT,-1)) }
	i.setup.opt = ConfigureCompilerGetOptimizationLevel(c)
	i.setup.code_bytes = len(code)
	ConfigureCompilerSetInterruptible(c, true)
	ConfigureStatisticsSetCostMeasuring(c, true)
	if rt.mode == .AOT { ConfigureStatisticsSetInstructionCounting(c, true) }
	i.vm = VMCreate(c, nil)
	if i.vm == nil { return "cannot create VM" }
	defer if reason != "" { close(i) }
	i.stats = VMGetStatisticsContext(i.vm)
	if i.stats == nil { return "no cost accounting" }
	if sys != nil {
		i.sys, i.data = sys, data
		if why := register(i); why != "" { return why }
	}
	i.setup.create = time.tick_since(start)
	start = time.tick_now()
	r := load_module(rt.modules, i.vm, image)
	i.setup.load = time.tick_since(start)
	if r.code != 0 { return string(ResultGetMessage(r)) }
	start = time.tick_now()
	r = VMValidate(i.vm)
	i.setup.validate = time.tick_since(start)
	if r.code != 0 { return string(ResultGetMessage(r)) }
	start = time.tick_now()
	if start_cost != max(u64) { budget(i,start_cost) }
	r = VMInstantiate(i.vm)
	i.setup.instantiate = time.tick_since(start)
	if r.code != 0 { return string(ResultGetMessage(r)) }
	i.memory = ModuleInstanceFindMemory(VMGetActiveModule(i.vm), name("memory"))
	if i.memory == nil || MemoryInstanceGetPageSize(i.memory) > u64(pages) { return "memory outside offer" }
	return ""
}

close :: proc(i: ^Instance) {
	if i.vm != nil { VMDelete(i.vm) }
	if i.env != nil { ModuleInstanceDelete(i.env) }
	delete(i.scratch)
	i^ = {}
}

view :: proc(memory: rawptr) -> []byte {
	if memory == nil { return nil }
	size := MemoryInstanceGetPageSize(memory) * 65536
	if size == 0 || size > 1<<32 { return nil }
	p := MemoryInstanceGetPointer(memory, 0, size)
	if p == nil { return nil }
	return p[:int(size)]
}

budget :: proc(i: ^Instance, cost: u64) {
	StatisticsClear(i.stats)
	StatisticsSetCostLimit(i.stats, cost)
}

used :: proc(i: ^Instance) -> u64 {
	return StatisticsGetTotalCost(i.stats)
}

// The pinned compiler emits gas checks but no instruction counters.
// Check after a required guest call, before clearing statistics. WasmEdge
// 0.18 can transparently interpret a rejected AOT section.
interpreted :: proc(i: ^Instance) -> bool {
	return StatisticsGetInstrCount(i.stats) != 0
}

invoke :: proc(i: ^Instance, label: string, args: ..u32) -> (u32, Result) {
	resize(&i.scratch, len(args))
	for x, k in args { i.scratch[k] = ValueGenI32(i32(x)) }
	return execute(i, label, i.scratch[:])
}

execute :: proc(i: ^Instance, label: string, args: []Value) -> (u32, Result) {
	out: Value
	r := VMExecute(i.vm, name(label), raw_data(args), u32(len(args)), &out, 1)
	if r.code != 0 { return 0, r }
	if !ValTypeIsI32(out.kind) { return 0, {2} }
	return u32(ValueGetI32(out)), {}
}
