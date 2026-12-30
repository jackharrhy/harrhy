package native

import "base:runtime"
import "core:mem"
import ".."
import "../schema"

scratch :: proc() -> ^mem.Dynamic_Arena {
	arena := new(mem.Dynamic_Arena)
	mem.dynamic_arena_init(arena, block_size = 4096, out_band_size = 2048)
	return arena
}

// Nothing in a View outlives its source text or this arena. Each parse
// owns a separate arena, including concurrent map loads and diagnostics.
View :: struct {
	nodes: kv3.Document,
	spans: []kv3.Span,
	err:   kv3.Error,
}

@(export)
fb_kv_read :: proc "c"(src, field: string, mode: kv3.Mode, out: ^View) -> ^mem.Dynamic_Arena {
	context = runtime.default_context()
	arena := scratch()
	context.allocator = mem.dynamic_arena_allocator(arena)
	context.temp_allocator = context.allocator
	out.nodes, out.err = kv3.parse(src, mode)
	if out.err.line == 0 { out.spans = kv3.spans(out.nodes, field) }
	return arena
}

@(export)
fb_kv_free :: proc "c"(arena: ^mem.Dynamic_Arena) {
	context = runtime.default_context()
	mem.dynamic_arena_destroy(arena)
	free(arena)
}

@(export)
fb_kv_color :: proc "c"(s: string, out: ^[4]f64) -> bool {
	context = runtime.default_context()
	ok: bool
	out^, ok = kv3.hex_color(s)
	return ok
}

@(export)
fb_kv_format :: proc "c"(doc: kv3.Document, out: ^string) -> ^mem.Dynamic_Arena {
	context = runtime.default_context()
	arena := scratch()
	context.allocator = mem.dynamic_arena_allocator(arena)
	context.temp_allocator = context.allocator
	out^ = kv3.format(doc)
	return arena
}

@(export)
fb_kv_validate :: proc "c"(doc, rules: kv3.Document, out: ^[]schema.Issue) -> ^mem.Dynamic_Arena {
	context = runtime.default_context()
	arena := scratch()
	context.allocator = mem.dynamic_arena_allocator(arena)
	context.temp_allocator = context.allocator
	out^ = schema.validate(doc, rules)
	return arena
}

@(export)
fb_kv_typescript :: proc "c"(inputs: []schema.Input, out, failure: ^string) -> ^mem.Dynamic_Arena {
	context = runtime.default_context()
	arena := scratch()
	context.allocator = mem.dynamic_arena_allocator(arena)
	context.temp_allocator = context.allocator
	out^, failure^ = schema.typescript(inputs)
	return arena
}

@(export)
fb_kv_references :: proc "c"(doc: kv3.Document, out: ^[]schema.Reference) -> ^mem.Dynamic_Arena {
	context = runtime.default_context()
	arena := scratch()
	context.allocator = mem.dynamic_arena_allocator(arena)
	context.temp_allocator = context.allocator
	out^ = schema.references(doc)
	return arena
}

@(export)
fb_kv_text :: proc "c"(doc: kv3.Document, key: string, out: ^string) -> bool {
	context = runtime.default_context()
	ok: bool
	out^, ok = kv3.as_string(doc, kv3.get(doc, 0, key))
	return ok
}
