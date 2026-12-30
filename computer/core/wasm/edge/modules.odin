package edge

import "core:sync"

// The owner keeps its trusted artifact bytes immutable until clear_modules.
// WasmEdge 0.18 copies the AST into each VM but its function symbols share
// ownership of the loaded native code. Neither memory nor fuel is shared.
Modules :: struct {
	lock: sync.Mutex,
	parsed: map[string]rawptr,
	loads: int,
}

@(private)
load_module :: proc(m: ^Modules, vm: rawptr, image: []byte) -> Result {
	bytes := Name{u32(len(image)), raw_data(image)}
	if m == nil { return VMLoadWasmFromBytes(vm, bytes) }
	// Serialize the initial parse and AST copy with eviction. Validation,
	// instantiation and execution are independent after the copy returns.
	sync.guard(&m.lock)
	key := string(image)
	module := m.parsed[key]
	if module == nil {
		r := LoaderParseFromBytes(VMGetLoaderContext(vm), &module, bytes)
		if r.code != 0 { return r }
		m.parsed[key] = module
	}
	m.loads += 1
	return VMLoadWasmFromASTModule(vm, module)
}

module_count :: proc(m: ^Modules) -> int {
	sync.guard(&m.lock)
	return len(m.parsed)
}

module_loads :: proc(m: ^Modules) -> int {
	sync.guard(&m.lock)
	return m.loads
}

clear_modules :: proc(m: ^Modules) {
	sync.guard(&m.lock)
	for _, module in m.parsed { ASTModuleDelete(module) }
	delete(m.parsed)
	m.parsed = nil
	m.loads = 0
}
