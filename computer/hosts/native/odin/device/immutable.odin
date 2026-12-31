package device

import "core:slice"
import w "vendor:wgpu"

// Compare bytes only at immutable publication. Keep references on canvases,
// never guest pointers or identifiers that might collide across sessions.
Immutable :: struct {
    owner: ^Device,
    next: ^Immutable,
    data: []byte,
    gpu: w.Buffer,
    refs: int,
}

acquire :: proc(d:^Device, bytes:[]byte) -> ^Immutable {
    for it:=d.immutable; it!=nil; it=it.next {
        if slice.equal(it.data,bytes) {
            it.refs+=1
            d.canvas_stats.reused+=u64(len(bytes))
            return it
        }
    }
    size:=max(u64(len(bytes)),64)
    if size>min(d.limits.maxStorageBufferBindingSize,d.limits.maxBufferSize) {return nil}
    gpu:=buffer(d,size,{.Storage,.CopyDst})
    if gpu==nil {return nil}
    it:=new(Immutable)
    it^={d,d.immutable,slice.clone(bytes),gpu,1}
    d.immutable=it
    if len(bytes)>0 {
        w.QueueWriteBuffer(d.queue,gpu,0,raw_data(bytes),uint(len(bytes)))
        d.canvas_stats.uploaded+=u64(len(bytes))
        d.canvas_stats.fixed+=u64(len(bytes))
        d.canvas_stats.writes+=1
    }
    return it
}

release_immutable :: proc(it:^Immutable) {
    if it==nil {return}
    it.refs-=1
    if it.refs!=0 {return}
    link:=&it.owner.immutable
    for link^!=it {link=&link^.next}
    link^=it.next
    w.BufferRelease(it.gpu)
    delete(it.data)
    free(it)
}
