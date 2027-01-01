package main

import "base:intrinsics"
import "core:mem/virtual"
import "core:slice"
import comp "../../shared/composition"
import importer "../../core/media/song"
import song "../../shared/song"
import "../../shared/chip"
import p "../../sdk/odin/pattern"

// Workshop scores already have stable five-byte cells. Read their physical
// pattern index directly, without importing samples or compiling a bank.
load_view_xm :: proc(d:^Project,src:[]byte)->bool {
    xm,n:=comp.scan(src,nil,true)
    if n==0 {return false}
    if d.xm.data!=nil {
        if len(d.xm.data)!=n {return false}
        copy(d.xm.data,src)
        xm.data=d.xm.data
    } else {
        xm.data=slice.clone(src)
    }
    d.xm=xm
    d.score.orders,d.score.lanes,d.score.instruments=xm.orders,xm.tracks,xm.instruments
    d.score.speed=int(importer.u16_at(src,76))
    return true
}

// The XM stays editable. Compile the derived playback bank on the document thread.
load_xm :: proc(d:^Project,src:[]byte)->bool {
    arena:virtual.Arena
    defer virtual.arena_destroy(&arena)
    owner:=context.allocator
    context.allocator=virtual.arena_allocator(&arena)
    context.temp_allocator=context.allocator
    xm,size:=comp.scan(src)
    if size==0 {return false}
    if len(d.xm.data)>0 {
        // Undo and redo are pattern edits only. Refuse a different bank,
        // order list or topology while the live mixer borrows its samples.
        if d.xm.count!=xm.count || string(d.xm.data[:d.xm.header[0]])!=string(src[:xm.header[0]]) ||
           string(d.xm.data[d.xm.tail:])!=string(src[xm.tail:]) {return false}
        changed:= -1
        for i in 0..<xm.count {
            span,prev:=comp.span(&xm,i),comp.span(&d.xm,i)
            if span.rows!=prev.rows {return false}
            if string(src[span.header:span.end])!=string(d.xm.data[prev.header:prev.end]) {
                if changed>=0 {changed= -2;continue}
                if changed== -1 {changed=i}
            }
        }
        if changed== -1 {return true}
        if changed>=0 {
            span:=comp.span(&xm,changed)
            cells,ok:=importer.xm_compile_pattern(src[span.header:span.end],d.score.lanes)
            if !ok {return false}
            context.allocator=owner
            if !song.replace_pattern(&d.module,&d.tables,changed,cells) {return false}
            song.queue(&d.live,&d.module)
            next:=slice.clone(src)
            delete(d.xm.data)
            d.xm=xm
            d.xm.data=next
            return true
        }
    }
    context.allocator=owner
    bank:=comp.compile(src)
    if len(bank)==0 {return false}
    scratch:[song.SCRATCH_BYTES]byte
    doc,issue:=song.open_document(bank,scratch[:])
    if issue!="" {delete(bank,owner);return false}
    context.allocator=owner
    if len(d.xm.data)>0 {song.queue(&d.live,&doc)}
    delete(d.xm.data)
    song.free_tables(d.tables)
    d.tables=nil
    delete(d.module.data)
    d.xm=xm
    d.xm.data=slice.clone(src)
    set_module(d,doc)
    return true
}

set_module :: proc(d:^Project,doc:song.Document) {
    d.module=doc
    d.score.orders=song.orders(&d.module)
    d.score.lanes=doc.im.tracks
    d.score.instruments=doc.im.t[.Instruments].count
}

@(export)
st_sampled :: proc "c"(d:^Project)->i32 {
    return i32(len(d.module.data)>0 || len(d.xm.data)>0)
}

// Follow the sequencer's actual row, including tempo changes and jumps.
sample_info :: proc(d:^Project,v:^View) {
    doc:=&d.module
    v.orders=i32(d.score.orders)
    v.order=clamp(v.order,0,v.orders-1)
    current:= -1
    if intrinsics.atomic_load(&d.playing)!=0 {
        node:=d.graph.nodes[0]
        for candidate in d.graph.nodes {if candidate.port==u32(d.sequencer+1) {node=candidate}}
        phase:[1]u32
        if chip.monitor(&d.graph.device,node.port,node.epoch,phase[:])>0 && phase[0]!=0 {
            v.order=min(v.orders-1,i32(phase[0]>>16))
            current=int(phase[0]&65535)-1
        }
    }
    if d.graph==nil {
        d.score.rows=d.xm.height[comp.pattern(&d.xm,int(v.order))]
        v.bpm=i32(importer.u16_at(d.xm.data,78))
    } else {
        d.score.rows=song.rows(doc,int(v.order))
        v.bpm=i32(doc.im.bpm/100)
    }
    v.rows=i32(d.score.rows)
    v.lanes=i32(d.score.lanes)
    v.instruments=i32(d.score.instruments)
    v.lane=clamp(v.lane,0,v.lanes-1)
    v.bank=clamp(v.bank,0,v.lanes-1)
    v.first=clamp(v.first,0,v.rows-1)
    v.row=clamp(v.row,0,v.rows-1)
    v.playing=v.order*v.rows+i32(current) if current>=0 else -1
    v.instrument=clamp(v.instrument,0,max(0,v.instruments-1))
    if t:=intrinsics.atomic_load(&d.live.tempo);t!=0 {v.bpm=i32(t>>8)}
}

pattern_cells :: proc(d:^Project,order:int)->[]comp.Cell {
    pat:=comp.pattern(&d.xm,order)
    if d.graph==nil {return comp.cells(&d.xm,pat)}
    n:=d.xm.height[pat]*d.xm.tracks
    if len(d.unpacked)<n {
        delete(d.unpacked)
        d.unpacked=make([]comp.Cell,n)
    }
    return comp.cells(&d.xm,pat,d.unpacked)
}

xm_edit :: proc(d:^Project,v:^View,key:i32)->bool {
    if v.field<0 || v.field>4 {return false}
    cells:=pattern_cells(d,int(v.order))
    if len(cells)==0 {return false}
    c:=&cells[int(v.row)*d.score.lanes+int(v.lane)]
    previous:=c^
    if !comp.stamp(c,int(v.field),int(key),int(v.instrument),int(v.instruments)) {return false}
    if d.graph==nil {return true}
    span:=comp.span(&d.xm,comp.pattern(&d.xm,int(v.order)))
    next:=importer.xm_write(d.xm.data,span,cells)
    c^=previous
    defer delete(next)
    return len(next)>0 && load_xm(d,next)
}

sample_grid :: proc(d:^Project,w:p.Window,target:p.Painter) {
    if len(d.xm.data)==0 {
        target.emit(target.target,w.width/2,w.height/2,0,0,palette.ink,d.module.title)
        target.emit(target.target,w.width/2,w.height/2+24,0,0,palette.dim,"Playback bank (read only)")
        return
    }
    cells:=pattern_cells(d,w.order)
    if len(cells)==0 {return}
    p.draw_tracker(target,w,&d.score,palette,cells[w.first*d.score.lanes:])
}
