package session

import "base:runtime"
import desk "../../../shared/session"

// A desktop worker owns the resource leases. Rebuild the typed view only
// on topology edits, leaving presentation ticks and video frames in place.
slots:[dynamic]desk.Slot
links:[dynamic]desk.Wire
layouts:[dynamic]byte

@(export)
wire_begin :: proc "c" (ports,count,bytes:int) -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if min(ports,count,bytes)<0 || count==max(int) {return 0}
    if resize(&slots,ports)!=nil || resize(&links,count+1)!=nil ||
        resize(&layouts,bytes+1)!=nil {return 0}
    return uintptr(raw_data(layouts))
}

@(export)
wire_slot :: proc "c" (i:int,epoch,state,flags:u32,slab,secret:bool,offset,n:int) {
    slots[i]={epoch=epoch,state=state,pins=flags,role=desk.SLAB if slab else 0,
              secret=secret,inputs=string(layouts[offset:offset+n])}
}

@(export)
wire_table :: proc "c" () -> uintptr {return uintptr(raw_data(links))}

@(export)
wire_edit :: proc "c" (connect:bool,src,output,dst,input:u32) -> int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    table:=desk.Table{links[:],u32(len(links)-1)}
    request:=desk.Change{.Connect if connect else .Disconnect,src,output,dst,input,-1}
    result:=desk.change_slice(slots[:],&table,request)
    if !result.changed {return -1}
    return int(table.count)
}
