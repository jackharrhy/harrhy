package main

import "base:intrinsics"
import "core:mem/virtual"
import "core:slice"
import importer "../../core/media/song"
import song "../../shared/song"
import "../../shared/chip"
import p "../../sdk/odin/pattern"

// Compile on the document thread. Only the validated FBS1 bank survives.
load_xm :: proc(d:^Project,src:[]byte)->bool {
    arena:virtual.Arena
    defer virtual.arena_destroy(&arena)
    owner:=context.allocator
    context.allocator=virtual.arena_allocator(&arena)
    context.temp_allocator=context.allocator
    spans,indexed:=importer.xm_index(src)
    if !indexed || len(spans)==0 {return false}
    if len(d.source)>0 {
        // Undo and redo are pattern edits only. Refuse a different bank,
        // order list or topology while the live mixer borrows its samples.
        if len(d.spans)!=len(spans) || string(d.source[:d.spans[0].header])!=string(src[:spans[0].header]) ||
           string(d.source[d.spans[len(spans)-1].end:])!=string(src[spans[len(spans)-1].end:]) {return false}
        changed:= -1
        for span,i in spans {
            prev:=d.spans[i]
            if span.rows!=prev.rows {return false}
            if string(src[span.header:span.end])!=string(d.source[prev.header:prev.end]) {
                if changed>=0 {changed= -2;continue}
                if changed== -1 {changed=i}
            }
        }
        if changed== -1 {return true}
        if changed>=0 {
            span:=spans[changed]
            cells,ok:=importer.xm_compile_pattern(src[span.header:span.end],d.score.lanes)
            if !ok {return false}
            context.allocator=owner
            if !song.replace_pattern(&d.module,&d.tables,changed,cells) {return false}
            song.queue(&d.live,&d.module)
            copy(d.spans,spans)
            next:=slice.clone(src)
            delete(d.source)
            d.source=next
            return true
        }
    }
    xm,why:=importer.read_xm(src)
    if why!="" || len(xm.orders)!=int(src[64])+256*int(src[65]) {return false}

    packed:=importer.pack(&xm,.Pcm16)
    if packed.err!="" {return false}
    bank:=slice.clone(packed.data,owner)
    scratch:[song.SCRATCH_BYTES]byte
    doc,issue:=song.open_document(bank,scratch[:])
    if issue!="" {delete(bank,owner);return false}
    context.allocator=owner
    if len(d.source)>0 {song.queue(&d.live,&doc)}
    delete(d.source)
    delete(d.spans)
    song.free_tables(d.tables)
    d.tables=nil
    delete(d.module.data)
    d.source,d.spans=slice.clone(src),slice.clone(spans)
    d.module=doc
    d.score.orders=song.orders(&d.module)
    d.score.lanes=doc.im.tracks
    d.score.instruments=doc.im.t[.Instruments].count
    return true
}

@(export)
st_sampled :: proc "c"(d:^Project)->i32 {
    return i32(len(d.module.data)>0)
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
    d.score.rows=song.rows(doc,int(v.order))
    v.rows=i32(d.score.rows)
    v.lanes=i32(d.score.lanes)
    v.instruments=i32(d.score.instruments)
    v.lane=clamp(v.lane,0,v.lanes-1)
    v.bank=clamp(v.bank,0,v.lanes-1)
    v.first=clamp(v.first,0,v.rows-1)
    v.row=clamp(v.row,0,v.rows-1)
    v.playing=v.order*v.rows+i32(current) if current>=0 else -1
    v.instrument=clamp(v.instrument,0,max(0,v.instruments-1))
    v.bpm=i32(doc.im.bpm/100)
    if t:=intrinsics.atomic_load(&d.live.tempo);t!=0 {v.bpm=i32(t>>8)}
}

pattern_cells :: proc(d:^Project,order:int)->([]importer.XM_Cell,importer.XM_Span) {
    span:=d.spans[song.pattern_number(&d.module,order)]
    cells:=make([]importer.XM_Cell,span.rows*d.score.lanes)
    if !importer.xm_cells(d.source,span,cells) {delete(cells);return nil,span}
    return cells,span
}

xm_edit :: proc(d:^Project,v:^View,key:i32)->bool {
    if v.field<0 || v.field>4 {return false}
    cells,span:=pattern_cells(d,int(v.order))
    defer delete(cells)
    if len(cells)==0 {return false}
    c:=&cells[int(v.row)*d.score.lanes+int(v.lane)]
    old:=c^
    switch key {
    case -3: c[v.field]=0
    case -2: c[0]=97
    case -1:
        if v.field==0 {c[0]=1+c[0]%96}
        else if v.field==1 {c[1]=u8((i32(c[1])+1)%(v.instruments+1))}
        else {c[v.field]+=1}
    case:
        if v.field==0 {
            if key<60 || key>155 {return false}
            c[0],c[1]=u8(key-59),u8(v.instrument+1)
        } else {
            if key<0 || key>255 || v.field==1 && key>v.instruments {return false}
            c[v.field]=u8(key)
        }
    }
    if old==c^ {return false}
    next:=importer.xm_write(d.source,span,cells)
    defer delete(next)
    return len(next)>0 && load_xm(d,next)
}

sample_grid :: proc(d:^Project,w:p.Window,target:p.Painter) {
    cells,_:=pattern_cells(d,w.order)
    defer delete(cells)
    if len(cells)==0 {return}
    p.draw_tracker(target,w,&d.score,cells[w.first*d.score.lanes:])
}
