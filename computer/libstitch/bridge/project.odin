package main

import "base:runtime"
import "base:intrinsics"
import "core:mem"
import "core:slice"
import "../../sdk/odin/spectrum"
import comp "../../shared/composition"
import st ".."
import "../../shared/chip"
import song "../../shared/song"
import p "../../sdk/odin/pattern"
import s "../../sdk/odin/signal"

Project :: struct {
    entry:p.Entry,
    graph: ^st.Graph,
    score:p.Score,
    module:song.Document,
    tables:^song.Tables,
    xm:comp.Document,
    unpacked:[]comp.Cell,
    live:song.Live,
    lanes:song.Scopes,
    scope:int,
    reference:bool,
    origin:int,
    analysis:spectrum.Analysis,
    bins:spectrum.Bins,

    buffer:[p.MAX_BYTES]byte,
    playing: u32,
    frames: u64,
    revision:u32,
    sequencer:int,
}

publish :: proc(d:^Project,reset:=false)->bool {
    if d.graph==nil {return true}
    if reset {
        if len(d.module.data)>0 {
            song.clear_edits(&d.live)
            if d.tables!=nil {song.queue(&d.live,&d.module)}
            d.live.tempo=0
            song.attach_scopes(&d.live,&d.lanes)
        }
        intrinsics.atomic_store(&d.frames,0)
        for &n in d.graph.nodes {n.epoch+=1}
    }
    i:=d.sequencer
    d.graph.assets[i]=d.module.data if len(d.module.data)>0 else d.score.data
    d.revision+=1
    for &node in d.graph.nodes {if node.port==u32(i+1) {node.key=d.revision;node.words[3]=s.CLOCK_REQUEST}}
    return st.publish(d.graph)
}

// An attached view borrows the project's execution. Only the score and
// edit cursor live here. Loading an invalid view cannot create a new song.
@(export)
st_open_view :: proc "c"(src:[^]u8,count:u32)->^Project {
    context=runtime.default_context()
    if src==nil || count<4 {return nil}
    d:=new(Project)
    d.sequencer,d.scope= -1,-1
    data:=src[:count]
    if comp.is_xm(data) {
        if load_view_xm(d,data) {return d}
    } else if len(data)<=len(d.buffer) {
        copy(d.buffer[:],data)
        if p.decode(&d.score,d.buffer[:count]) {return d}
    }
    st_close(d)
    return nil
}

@(export)
st_open :: proc "c"(src:[^]u8,count:u32)->^Project {
    context=runtime.default_context()
    return open_score(src,count,false)
}

// Reference mode retains the full ensemble for A/B verification.
@(export)
st_open_full :: proc "c"(src:[^]u8,count:u32)->^Project {
    context=runtime.default_context()
    return open_score(src,count,true)
}

open_score :: proc(src:[^]u8,count:u32,full:bool)->^Project {
    context=runtime.default_context()
    d:=new(Project)
    valid:=false
    defer if !valid {st_close(d)}
    if src==nil {
        orders:=[4]u8{0,1,2,3}
        if !p.init(&d.score,d.buffer[:],"Untitled",120,32,11,8,orders[:],16) {return nil}
    } else if count>=17 && string(src[:17])=="Extended Module: " {
        if !load_xm(d,src[:count]) {return nil}
    } else if count>=4 && string(src[:4])=="FBS1" {
        data:=slice.clone(src[:count])
        scratch:[song.SCRATCH_BYTES]byte
        doc,issue:=song.open_document(data,scratch[:])
        if issue!="" {delete(data);return nil}
        set_module(d,doc)
    } else {
        data:=src[:count]
        if len(data)>=16 && string(data[:16])=="-Furnace module-" {
            size,issue:=p.parse(data,d.buffer[:])
            if issue!="" || size<1 || size>len(d.buffer) {return nil}
            data=d.buffer[:size]
        } else {
            if len(data)>len(d.buffer) {return nil}
            copy(d.buffer[:],data)
        }
        if !p.decode(&d.score,d.buffer[:len(data)]) {return nil}
    }
    d.graph=new(st.Graph)
    definition:=sampled_scene if !full && len(d.module.data)>0 else scene
    if !st.init(d.graph,definition,modules[:]) {return nil}
    d.sequencer,d.scope= -1,-1
    for m,i in d.graph.modules {if m.schema.app=="sequencer" {d.sequencer=i};if m.schema.app=="oscilloscope" {d.scope=i}}
    if len(d.module.data)>0 && d.sequencer>=0 {
        if !add_slots(d.graph,u32(d.sequencer+1),d.module.im.t[.Instruments].count,d.module.im.tracks if d.module.im.xm && !full && d.module.im.t[.DSP].count==0 else 0) {return nil}
        song.attach_scopes(&d.live,&d.lanes)
        d.reference=full
        d.graph.owner,d.graph.attach=d,attach_sampled
    }
    if d.sequencer<0 || !publish(d) {return nil}
    valid=true
    return d
}

@(export)
st_close :: proc "c"(d:^Project) {
    context=runtime.default_context()
    if d==nil {return}
    if d.graph!=nil {
        st.dispose(d.graph)
        free(d.graph)
    }
    delete(d.module.data)
    delete(d.xm.data)
    delete(d.unpacked)
    song.clear_edits(&d.live)
    song.free_tables(d.tables)
    free(d)
}
@(export)
st_data :: proc "c"(d:^Project,dst:[^]u8,cap:u32)->u32 {
    context=runtime.default_context()
    bytes:=d.score.data
    if len(d.module.data)>0 {bytes=d.module.data}
    if len(d.xm.data)>0 {bytes=d.xm.data}
    n:=u32(len(bytes))
    if dst!=nil && cap>=n {copy(dst[:n],bytes)}
    return n
}
@(export)
st_play :: proc "c"(d:^Project,play:u32) {
    context=runtime.default_context()
    if d.graph==nil {return}
    intrinsics.atomic_store(&d.playing,play)
}
@(export)
st_render :: proc "c"(d:^Project,out:[^]f32,n:u32) {
    context=runtime.default_context()
    dst:=out[:2*int(n)]
    mem.zero_slice(dst)
    if intrinsics.atomic_load(&d.playing)==0 {return}
    c:=&d.graph.device
    c.synced=true
    // Each external processor packet reads its own sample-clock origin.
    // A device callback may span several quanta and a short final packet.
    first:=i64(intrinsics.atomic_load(&d.frames))
    for at:=0;at<int(n);at+=s.QUANTUM {
        c.room_frame=first+i64(at)
        chip.render(c,dst[at*2:min(len(dst),(at+s.QUANTUM)*2)])
    }
    intrinsics.atomic_add(&d.frames,u64(n))
}

@(export)
st_planar :: proc "c"(d:^Project,left,right:[^]f32,n:u32) {
    context=runtime.default_context()
    tmp:[2*s.QUANTUM]f32
    for at:=0;at<int(n);at+=s.QUANTUM {
        size:=min(s.QUANTUM,int(n)-at)
        st_render(d,&tmp[0],u32(size))
        for i in 0..<size {left[at+i],right[at+i]=tmp[2*i],tmp[2*i+1]}
    }
}
