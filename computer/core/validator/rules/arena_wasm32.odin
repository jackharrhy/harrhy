package rules

import "base:runtime"

// Port calls also allocate in this host instance. Only the allocator
// may extend linear memory. Keep the validator tail contiguous and
// relocate its live views together when its allocation moves.
reserve_wasm :: proc "contextless"(v:^Inventory, extra:u32) -> i32 {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    used:=v.pages-v.arena_start
    need:=used+extra
    if need<=v.arena_capacity {v.pages+=extra; return 1}
    if need>u32(max(int)/65536) {return 0}
    capacity:=max(need,min(v.arena_capacity*2,u32(max(int)/65536)))
    data,err:=runtime.mem_alloc(int(capacity)*65536,65536)
    if err!=nil {return 0}
    base:=uintptr(raw_data(data))
    previous:=uintptr(v.arena_start)*65536
    if used!=0 {
        copy(data,(cast([^]byte)previous)[:int(used)*65536])
        move :: proc "contextless"(ptr:$T,old,new_base:uintptr)->T {
            if ptr==nil {return nil}
            return cast(T)(new_base+(uintptr(ptr)-old))
        }
        if v.tx_buf!=raw_data(v.initial_stage[:]) {
            v.tx_buf=move(v.tx_buf,previous,base)
            v.draw_ops=move(v.draw_ops,previous,base)
            v.composites=move(v.composites,previous,base)
        }
        v.mesh=move(v.mesh,previous,base)
        v.prepared_mesh=move(v.prepared_mesh,previous,base)
        v.tex=move(v.tex,previous,base)
        v.prepared_tex=move(v.prepared_tex,previous,base)
        v.slots=move(v.slots,previous,base)
        _=runtime.mem_free(rawptr(previous))
    }
    v.arena_start,v.arena_capacity=u32(base/65536),capacity
    v.pack_base=u32(base)
    v.pages=v.arena_start+used
    if v.slug_pages!=0 {place_slug(v,v.slug_sizes,v.slug_pages)}
    v.pages+=extra
    return 1
}
