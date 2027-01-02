package session

import "base:runtime"
import desk "../../../shared/session"
import res "../../../shared/resource"
import relay "../../../shared/relay"

audio_profile: relay.Profile

@(export)
wire_audio :: proc "c" (opus, short: bool) -> uintptr {
    context = runtime.default_context()
    audio_profile = relay.live_audio(opus, short)
    return uintptr(&audio_profile)
}

@(export)
wire_audio_grant :: proc "c" (w,h,hz,codec:u32) -> bool {
    context=runtime.default_context()
    return relay.audio_grant({u32le(w),u32le(h),u32le(hz),u32le(codec)})
}

@(export)
wire_window :: proc "c" (kind,w,h,hz:u32)->int {
    context=runtime.default_context()
    return relay.limit(kind,{u32le(w),u32le(h),u32le(hz),1})
}

// A desktop worker owns the resource leases. Rebuild the typed view only
// on topology edits, leaving presentation ticks and video frames in place.
slots:[dynamic]desk.Slot
graph:desk.Graph
layouts:[dynamic]byte
command_bytes:[dynamic]byte

@(export)
wire_room :: proc "c" (split:int)->bool {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if split==0 {desk.detach_media(&graph);return true}
    if split<0 || split>=len(graph.transfer) {return false}
    return desk.attach_media(&graph,string(graph.transfer[:split]),string(graph.transfer[split:]))
}

@(export)
wire_movie :: proc "c"(present:bool)->bool {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    return desk.mount_movie(&graph,present)
}

@(export)
wire_offer :: proc "c" (peer,bits:u32) {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    desk.peer_offer(&graph,peer,bits)
}

@(export)
wire_select :: proc "c" (image,audio:u32) {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    desk.choose_media(&graph,{image,audio})
}

@(export)
wire_wall :: proc "c" (port:int) {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    graph.media.wall=port+1 if port>=0 && port<len(slots) else 0
}

@(export)
wire_media :: proc "c" (i:int)->int {
    context=runtime.default_context()
    m:=&graph.media
    switch i {
    case 0:return int(m.tx[0].port) if m.tx[0].epoch!=0 else -1
    case 1:return int(m.tx[1].src.token.generation!=0)
    case 2:return int(m.rx[0].port) if m.rx[0].epoch!=0 else -1
    case 3:return int(m.rx[1].src.token.generation!=0)
    case 4:return int(m.rx[0].socket)
    case 5,6:return int(desk.media_peer(&graph,i-5))
    case 7,8:return int(desk.movie_track(&graph,i-7))
    }
    return -1
}

@(export)
wire_movable :: proc "c" (flags:u32,inputs,mounts:bool) -> bool {
    context=runtime.default_context()
    return desk.movable(flags,inputs,mounts)
}

@(export)
wire_exports :: proc "c" (epoch:u32) -> int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    return len(desk.child_files(&graph,epoch))
}

@(export)
wire_transfer :: proc "c" (n:int) -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if n<0 || resize(&graph.transfer,n)!=nil {return 0}
    return uintptr(raw_data(graph.transfer))
}

@(export)
wire_library :: proc "c" () -> bool {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    return desk.publish_library(&graph,string(graph.transfer[:]))
}

@(export)
wire_theme :: proc "c" (preset: u32) -> bool {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    return desk.select_theme(&graph, preset)
}

@(export)
wire_inherit :: proc "c" (split: int) -> bool {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if split <= 0 || split >= len(graph.transfer) { return false }
    return desk.bind_library(&graph, string(graph.transfer[:split]), string(graph.transfer[split:]))
}

@(export)
wire_aliases :: proc "c" () -> int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    clear(&graph.transfer)
    for &e in graph.ns.entries {
        if e.scope!=0 || !desk.library_alias(e.name) {continue}
        name:=desk.library_target(&graph,e.name)
        if name=="" {continue}
        append(&graph.transfer,..transmute([]byte)e.name)
        append(&graph.transfer,0)
        append(&graph.transfer,..transmute([]byte)name)
        append(&graph.transfer,0)
    }
    return len(graph.transfer)
}

@(export)
wire_receive :: proc "c" () -> bool {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    return desk.receive_files(&graph,graph.transfer[:])
}

@(export)
wire_command :: proc "c" (n:int) -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if n<=8 || resize(&command_bytes,n)!=nil {return 0}
    return uintptr(raw_data(command_bytes))
}

@(export)
wire_submit :: proc "c" (shared:bool) -> int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    desk.graph_request(&graph,slots[:],command_bytes[:],shared)
    return len(graph.reply)
}

@(export)
wire_reply :: proc "c" () -> uintptr {return uintptr(raw_data(graph.reply))}

@(export)
wire_begin :: proc "c" (ports,bytes:int) -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if min(ports,bytes)<0 || bytes==max(int) {return 0}
    if resize(&slots,ports)!=nil ||
        resize(&layouts,bytes+1)!=nil {return 0}
    return uintptr(raw_data(layouts))
}

@(export)
wire_slot :: proc "c" (i:int,epoch,state,flags:u32,slab,secret,remote:bool,offset,n,id:int) {
    slots[i]={offer=res.LOCAL,epoch=epoch,state=state,pins=flags,flags=1<<8 if remote else 0,role=desk.SLAB if slab else 0,
              secret=secret,name=string(layouts[offset+n:offset+n+id]),inputs=string(layouts[offset:offset+n])}
}

@(export)
wire_gpu :: proc "c" (i:int) -> bool {
    return graph.backends[i]==.GPU || graph.backends[i]==.Events && slots[graph.links[i].dst_port].role==desk.SLAB
}
@(export)
wire_dsp :: proc "c" (i:int) -> bool {return graph.backends[i]==.DSP}

@(export)
wire_table :: proc "c" () -> uintptr {return uintptr(raw_data(graph.links))}

@(export)
wire_image :: proc "c" () -> uintptr {return uintptr(raw_data(graph.wire_file))}
@(export)
wire_index :: proc "c" () -> uintptr {return uintptr(raw_data(graph.index))}

@(export)
wire_publish :: proc "c" () -> int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if !desk.publish_graph(&graph,slots[:]) {return -1}
    return len(graph.links)
}

@(export)
wire_edit :: proc "c" (connect:bool,src,output,dst,input:u32) {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    desk.apply_change(&graph,slots[:],{.Connect if connect else .Disconnect,src,output,dst,input,-1})
}

@(export)
wire_remove :: proc "c" (port:u32) {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    desk.apply_change(&graph,slots[:],{op=.Remove,src=port})
}
