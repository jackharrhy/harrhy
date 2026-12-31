package kv3_view

// Local fb_arena_t. The tree borrows storage until the next parse.
@(private)
Arena :: struct {
    base: [^]u8,
    capacity, used: u32,
    overflow: b32,
}

when ODIN_OS == .Freestanding || ODIN_OS == .WASI {
    foreign import codec "footbag.o"
} else when ODIN_OS == .Windows {
    foreign import codec "system:computer_core_c89.lib"
} else {
    foreign import codec "system:computer_core_c89"
}
@(private, default_calling_convention="c")
foreign codec {
    fb_kv3_parse :: proc(source: [^]u8, n: u32, arena: ^Arena, diagnostic: rawptr) -> ^Value ---
}

parse :: proc(source: string, storage: []u8, overflow: ^bool = nil, used: ^int = nil) -> ^Value {
    if used!=nil { used^=0 }
    if overflow!=nil { overflow^=false }
    if len(source) == 0 || u64(len(source)) > 0xffffffff || u64(len(storage)) > 0xffffffff { return nil }
    skip := (16-int(uintptr(raw_data(storage)) & 15)) & 15
    if skip >= len(storage) { return nil }
    a := Arena{base=raw_data(storage[skip:]), capacity=u32(len(storage)-skip)}
    root := fb_kv3_parse(raw_data(source), u32(len(source)), &a, nil)
    if overflow!=nil { overflow^=bool(a.overflow) }
    if used!=nil && root!=nil { used^=skip+int(a.used) }
    return root
}
