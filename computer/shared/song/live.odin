package playback
import le "core:encoding/endian"

import "base:intrinsics"
import "core:slice"

// Single document producer, single renderer. New immutable pattern tables
// take effect at a row boundary. Sample storage and active voices never move.
Tables :: struct {patterns,cells:Table}
Live :: struct {
    pending,current,retired:^Tables,
    muted,tempo:u32,
    scopes:^Scopes,
}

// Audio and UI each own one page. Only the mailbox page changes hands.
// A slow display skips stale pages without ever blocking the renderer.
SCOPE_FRAMES :: 512
Scopes :: struct {
    pages:[3][MAX_TRACKS][SCOPE_FRAMES]f32,
    writer,reader,mailbox:u32,
    filled:int,
}

@(private)
FRESH :: u32(4)

// Attach or reset only while stopped.
attach_scopes :: proc(l:^Live,s:^Scopes) {
    s^={reader=1,writer=2}
    l.scopes=s
}

@(private)
advance_scopes :: proc(s:^Scopes,n:int) {
    s.filled+=n
    if s.filled==SCOPE_FRAMES {
        s.writer=intrinsics.atomic_exchange(&s.mailbox,s.writer|FRESH)&~FRESH
        s.filled=0
    }
}

// Called by the single UI reader once before drawing all visible lanes.
acquire_scopes :: proc(s:^Scopes) {
    if intrinsics.atomic_load(&s.mailbox)&FRESH!=0 {
        s.reader=intrinsics.atomic_exchange(&s.mailbox,s.reader)&~FRESH
    }
}

free_tables :: proc(t:^Tables) {
    if t==nil {return}
    delete(t.patterns.data)
    delete(t.cells.data)
    free(t)
}

queue :: proc(l:^Live,d:^Document) {
    t:=new(Tables)
    t.patterns,t.cells=d.im.t[.Patterns],d.im.t[.Cells]
    t.patterns.data=slice.clone(t.patterns.data)
    t.cells.data=slice.clone(t.cells.data)
    free_tables(intrinsics.atomic_exchange(&l.pending,t))
    free_tables(intrinsics.atomic_exchange(&l.retired,nil))
}

apply_live :: proc(p:^Graph) {
    l:=p.live
    if intrinsics.atomic_load(&l.retired)!=nil {return}
    t:=intrinsics.atomic_exchange(&l.pending,nil)
    if t==nil {return}
    p.im.t[.Patterns],p.im.t[.Cells]=t.patterns,t.cells
    intrinsics.atomic_store(&l.retired,l.current)
    l.current=t
    p.period,p.intro=0,0
}

// Called with the audio consumer stopped.
clear_edits :: proc(l:^Live) {
    free_tables(l.current)
    free_tables(l.pending)
    free_tables(l.retired)
    l.current,l.pending,l.retired=nil,nil,nil
}


// Pattern-only replacement for the PCM bank produced by the canonical writer.
// Build new sparse indices privately. Validate notes, ordering and jumps before
// exposing anything. The original bank continues to own all instrument data.
replace_pattern :: proc(d:^Document,owned:^^Tables,index:int,cells:[]Cell)->bool {
    pt,ct:=d.im.t[.Patterns],d.im.t[.Cells]
    if index<0 || index>=pt.count || ct.stride!=size_of(Cell) {return false}
    row:=at(pt,index)
    old:=int(read32(row,8))
    start:=int(read32(row,4))
    delta:=len(cells)-old
    if ct.count+delta>65535 {return false}
    pt.data=slice.clone(pt.data)
    ct.count+=delta
    data:=make([]byte,ct.count*ct.stride)
    offset:=copy(data,ct.data[:start*ct.stride])
    offset+=copy(data[offset:],slice.reinterpret([]byte,cells))
    copy(data[offset:],ct.data[(start+old)*ct.stride:])
    ct.data=data
    le.put_u32(at(pt,index)[8:],.Little,u32(len(cells)))
    for i in index+1..<pt.count {
        r:=at(pt,i)
        le.put_u32(r[4:],.Little,u32(int(read32(r,4))+delta))
    }
    im:=d.im
    im.t[.Patterns],im.t[.Cells]=pt,ct
    if sequence(&im)!="" {delete(pt.data);delete(ct.data);return false}
    free_tables(owned^)
    owned^=new(Tables)
    owned^^={pt,ct}
    d.im=im
    return true
}
