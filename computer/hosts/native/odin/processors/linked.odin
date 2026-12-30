package processors

import "../../../../core/assets"
import s "../../../../sdk/odin/signal"
import dsp "../../../../sdk/odin/signal/packet"

// Only the host build supplies these functions. No library path
// or function address comes from a cartridge, network peer or saved patch.
Factory :: #type proc()->s.Kernel
@(private)
trusted:map[assets.Digest]Factory

register :: proc(digest:assets.Digest,factory:Factory) {
    trusted[digest]=factory
}

available :: proc(code:[]byte)->bool {
    return assets.digest(code) in trusted
}

Linked :: struct {
    kernel:s.Kernel,
    state:dsp.Instance,
    words:int,
    asset:[]byte,
}

linked_open :: proc(code:[]byte,shape:[^]u32,asset:[]byte=nil)->^Linked {
    factory,ok:=trusted[assets.digest(code)]
    if !ok {return nil}
    v:=new(Linked)
    k:=factory()
    v.kernel=k
    dsp.init(&v.state,k)
    if k.prepare!=nil || len(asset)>0 {
        // A pane can go away while its old patch is still being retired.
        v.asset=make([]byte,len(asset))
        copy(v.asset,asset)
        if !dsp.bind_asset(&v.state,k,v.asset) {linked_close(v);return nil}
    }
    v.words=dsp.HEADER+2*dsp.QUANTUM*(k.inputs+k.outputs)
    shape[0],shape[1],shape[2],shape[3]=u32(k.inputs),u32(k.outputs),u32(k.trace),2*u32(k.rack_poly)
    init:[dsp.HEADER]u32
    _=dsp.run(&v.state,k,init[:],0)
    return v
}

// The chip already owns a private packet per instance. Only a sandbox
// needs a second copy across a linear memory boundary.
linked_process :: proc(v:^Linked,ptr:[^]u32,words,frames:u32)->u32 {
    if int(words)!=v.words {return 0}
    return dsp.run(&v.state,v.kernel,ptr[:words],frames)
}

linked_close :: proc(v:^Linked) {
    dsp.destroy(&v.state)
    delete(v.asset)
    free(v)
}
