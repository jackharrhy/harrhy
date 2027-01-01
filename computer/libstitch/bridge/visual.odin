package main

import "base:runtime"
import "base:intrinsics"
import "../../shared/chip"
import song "../../shared/song"
import "../../sdk/odin/spectrum"
import "core:slice"

@(export)
st_mute :: proc "c"(d:^Project,mask:u32) {
    intrinsics.atomic_store(&d.live.muted,mask)
}

@(export)
st_order :: proc "c"(d:^Project,i:i32)->i32 {
    context=runtime.default_context()
    if i<0 || i>=i32(d.score.orders) {return -1}
    if d.graph==nil && len(d.xm.data)>0 {return i32(d.xm.data[80+i])}
    if len(d.module.data)>0 {return i32(song.pattern_number(&d.module,int(i)))}
    return i
}

@(export)
st_speed :: proc "c"(d:^Project)->i32 {
    context=runtime.default_context()
    if len(d.module.data)==0 {return i32(d.score.speed)}
    t:=intrinsics.atomic_load(&d.live.tempo)
    return i32(t&255) if t!=0 else i32(d.module.im.tpl)
}

@(export)
st_name :: proc "c"(d:^Project,i:i32,dst:[^]u8)->i32 {
    context=runtime.default_context()
    if dst==nil || i<0 || i>=i32(d.score.instruments) || len(d.module.data)==0 {return 0}
    t:=d.module.im.t[.Instruments]
    n:=0
    for v in t.data[int(i)*t.stride:][:12] {
        if v==0 {break}
        dst[n]=v if v>=32 && v<=126 else '?'
        n+=1
    }
    for n>0 && dst[n-1]==' ' {n-=1}
    return i32(n)
}

@(export)
st_scope_begin :: proc "c"(d:^Project) {
    context=runtime.default_context()
    song.acquire_scopes(&d.lanes)
}

@(export)
st_scope :: proc "c"(d:^Project,lane:i32,dst:[^]f32,columns:i32)->i32 {
    context=runtime.default_context()
    n:=int(columns)
    if dst==nil || n<1 || n>512 || lane>=i32(d.score.lanes) || lane<0 || len(d.module.data)==0 {return 0}
    wave:[song.SCOPE_FRAMES][2]f32
    page:=&d.lanes.pages[d.lanes.reader]
    peak:=f32(0.04)
    for &x,i in wave {
        x.x=page[lane][i]
        peak=max(peak,abs(x.x))
    }
    last:f32
    for i in 0..<n {dst[2*i],dst[2*i+1]=spectrum.column(wave[:],0,len(wave),0,i,n,1/peak,&last)}
    return columns
}

// The same downstream scope tap, FFT and waveform buckets used in Stitch.
// dst has 64 log bands followed by interleaved stereo min/max columns.
@(export)
st_monitor :: proc "c"(d:^Project,dst:[^]f32,columns:i32)->i32 {
    context=runtime.default_context()
    if dst==nil || d.scope<0 || columns<1 || columns>spectrum.N {return 0}
    data:[1+spectrum.N]u32
    trace:[spectrum.N][2]f32
    for node in d.graph.nodes {
        if node.port!=u32(d.scope+1) {continue}
        if chip.monitor(&d.graph.device,node.port,node.epoch,data[:])!=len(data) {return 0}
        peak:=max(0.001,spectrum.unpack(slice.reinterpret([]byte,data[:]),trace[:]))
        spectrum.levels(&d.analysis,&d.bins,trace[:],0.78)
        for v,i in d.bins {dst[i]=spectrum.db_height(v*10)}
        for k in 0..<2 {
            last:f32
            for i in 0..<int(columns) {
                at:=64+4*i+2*k
                dst[at],dst[at+1]=spectrum.column(trace[:],0,len(trace),k,i,int(columns),1/peak,&last)
            }
        }
        return columns
    }
    return 0
}

// Preview the selected instrument's key zone directly from the immutable
// PCM16 import. A missing zone is silence, never a neighbouring instrument.
@(export)
st_sample :: proc "c"(d:^Project,inst,key:i32,dst:[^]f32,width:i32,meta:[^]i32)->i32 {
    context=runtime.default_context()
    if dst==nil || meta==nil || width<=0 || width>4096 || inst<0 || inst>=i32(d.score.instruments) || len(d.module.data)==0 {return 0}
    return song.preview(&d.module,inst,key,dst[:2*width+24],meta[:5])
}

@(export)
st_node :: proc "c"(d:^Project,id:i32,name:[^]byte,cap:i32,inputs:^u32)->i32 {
    context=runtime.default_context()
    if d.graph==nil || id<0 || id>=i32(len(d.graph.nodes)) || name==nil || inputs==nil || cap<1 {return 0}
    port:=d.graph.nodes[id].port
    inputs^=0
    for e in d.graph.cables {
        if e.dst==port {
            for node,i in d.graph.nodes {
                if node.port==e.src {inputs^|=u32(1)<<uint(i)}
            }
        }
    }
    return i32(copy(name[:cap],d.graph.modules[port-1].schema.app))
}
