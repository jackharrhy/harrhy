package stitch

foreign import rt "footbag.o"
foreign rt {
    fe_wasm_arena :: proc "c"(bytes:u32) -> rawptr ---
}

// One monotonic arena. Geometric growth keeps the sum of retired blocks
// smaller than the current block. All pointers remain stable across memory.grow.
cursor: int
take :: proc($T:typeid, n:int) -> []T {
    at := (cursor+15)&~15
    if n<=0 || n>(int(max(i32))-at)/size_of(T) { return nil }
    end:=at+n*size_of(T)
    base:=fe_wasm_arena(u32(end))
    if base==nil { return nil }
    cursor=end
    return (cast([^]T)(uintptr(base)+uintptr(at)))[:n]
}

extend :: proc(s:^[]$T,n:int) -> bool {
    if len(s^)>=n { return true }
    block:=take(T,n)
    if block==nil { return false }
    copy(block,s^)
    s^=block
    return true
}

active_ports: []u32
wire_data: []u8
order_check: []u8
layout_data: []u8
reserve_windows :: proc(needed:int) -> bool {
    old:=len(wins)
    if needed<=old { return true }
    if needed>STITCH_MAX_PORTS { return false }
    n:=min(STITCH_MAX_PORTS,max(needed,old*2,8))
    if !extend(&restored_geom,n) || !extend(&z_order,n) || !extend(&tile_order,n) ||
       !extend(&active_ports,n) || !extend(&order_check,n) ||
       !extend(&controls,n*(pins_per_window+2)) ||
       !extend(&wires,n*pins_per_window) || !extend(&wire_data,12+n*pins_per_window*20) ||
       !extend(&hits,n*(16+pins_per_window)+len(catalog)+len(rack_presets)+16) ||
       !extend(&layout_data,HEADER+40+n*40+graph_size()) ||
       !extend(&wins,n) { return false }
    for i in old..<n { z_order[i],tile_order[i]=u32(i),u32(i) }
    return true
}
