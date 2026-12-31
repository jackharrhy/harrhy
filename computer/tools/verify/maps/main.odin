// Run with node tools/verify/maps/bench.mjs from computer/.
package main

import "core:fmt"
import "core:mem"
import "core:time"
import "core:slice"
import "core:bytes"
import le "core:encoding/endian"
import "engine:archive"
import "engine:irradiance"
import "engine:mapedit"
import "engine:mapdata"
import kv "computer:kv3"

pool: [1<<20]byte

decode :: #force_no_inline proc(src:string) -> (mapedit.Index, int) {
    context.allocator=mem.panic_allocator()
    context.temp_allocator=context.allocator
    used: int
    overflow: bool
    root := kv.parse(src,pool[:],&overflow,&used)
    assert(root!=nil)
    idx,ok := mapedit.index_brushes(root,pool[used:],&overflow)
    assert(ok)
    return idx,used
}

// Match the old picker’s kind scan and linked parent search. The same digest
// must come from the indexed fixtures, including lights without a housing.
scan :: #force_no_inline proc(list: ^kv.Value, seed:u32) -> u32 {
    v:=seed
    for it:=list.items;it!=nil;it=it.next {
        if kv.text(kv.get(it.value,"kind"))!="light" { continue }
        mount:=kv.unsigned(kv.get(it.value,"move_with"))
        if mount!=0 {
            p:=list.items
            for p!=nil && kv.unsigned(kv.get(p.value,"id"))!=mount { p=p.next }
            if p==nil || kv.get(p.value,"pick_half")==nil { continue }
        }
        v=v*31+mount+kv.unsigned(kv.get(it.value,"id"))
    }
    return v
}
indexed :: #force_no_inline proc(idx:mapedit.Index,seed:u32)->u32 {
    v:=seed
    for &f in idx.fixtures {
        b:=mapedit.find(idx,f.id)
        if b.parent!=0 {
            p:=mapedit.find(idx,b.parent)
            if p==nil || !p.pickable { continue }
        }
        v=v*31+b.parent+b.id
    }
    return v
}

bench :: proc(name,src:string) {
    idx,used:=decode(src)
    assert(indexed(idx,1)==scan(idx.list,1))
    fmt.println(name,"brushes",len(idx.brushes),"lights",len(idx.fixtures),"parser",used,
                "index payload",idx.bytes)
    expected:u32
    for mode in 0..<4 {
        idx,_=decode(src)
        times:[21]i64
        sum:u32
        n:=100 if mode<2 else 5000
        for &t in times {
            start:=time.tick_now()
            for _ in 0..<n {
                switch mode {
                case 0: sum+=kv.get(kv.parse(src,pool[:]),"brushes").count
                case 1:
                    fresh,_:=decode(src)
                    sum+=u32(len(fresh.brushes))
                case 2: sum=scan(idx.list,sum)
                case 3: sum=indexed(idx,sum)
                }
            }
            t=i64(time.tick_since(start))/i64(n)
        }
        if mode%2==0 { expected=sum } else { assert(sum==expected) }
        slice.sort(times[:])
        labels:=[4]string{"parse","parse + index","scan","indexed"}
        fmt.println(labels[mode],"median ns",times[10],"check",sum)
    }
}
// Compare accepted local edits only. Neither loop includes compiler or network time.
edit_lamp :: proc(doc:^mapedit.Source,energy:f64,full:bool) {
    context.allocator=mem.panic_allocator()
    context.temp_allocator=context.allocator
    light:=doc.index.fixtures[0]
    light.spec.energy=energy
    change:=mapedit.lamp(doc,light.id,light.spec,.energy)
    assert(change.used!=0)
    next:=doc.draft[:change.used]
    if full {
        ok,_:=mapedit.mount(doc,next)
        assert(ok)
    } else {
        first,stop:=int(change.begin),int(change.end)
        end:=stop+len(next)-int(doc.size)
        for first<min(stop,end) && doc.source[first]==next[first] { first+=1 }
        for first<min(stop,end) && doc.source[stop-1]==next[end-1] { stop-=1;end-=1 }
        edit:=mapedit.brush_edit(doc,next,first,stop)
        assert(edit.fixture!=nil)
        mapedit.install_brush(doc,&edit)
    }
    doc.source,doc.draft=doc.draft,doc.source
    doc.size=change.used
    assert(doc.index.fixtures[0].spec.energy==energy)
}

bench_edits :: proc(src:string) {
    banks:[3][32768]byte
    for full in ([2]bool{true,false}) {
        doc:=mapedit.Source{source=banks[0][:],draft=banks[1][:],pool=pool[:],work=banks[2][:]}
        doc.size=u32(copy(doc.source,src))
        ok,_:=mapedit.mount(&doc,doc.source[:doc.size])
        assert(ok)
        samples:[21]i64
        for &elapsed in samples {
            start:=time.tick_now()
            for i in 0..<100 { edit_lamp(&doc,10.25 if i%2==0 else 4,full) }
            elapsed=i64(time.tick_since(start))/100
        }
        slice.sort(samples[:])
        fmt.println("lamp edit", "full" if full else "incremental","median ns",samples[10])
        edit_lamp(&doc,4.8,full)
        assert(string(doc.source[:doc.size])==src)
    }
}

// Workshop has no baked patch wires. Exercise the actual editor writer and
// indexer with a fan-out fixture, excluding device simulation and DSP.
bench_cables :: proc() {
    blank := `{brushes=[]}`
    draft: [32768]byte
    doc := mapedit.Source{source = transmute([]byte)blank, size = u32(len(blank)),
                         pool = pool[:], draft = draft[:]}
    ok, _ := mapedit.mount(&doc, doc.source)
    assert(ok)
    count :: 128
    save := mapedit.patch_begin(&doc)
    assert(mapedit.patch_list(&doc, &save))
    for i in 0..<count {
        mapedit.write_patch(&save, u32(i+2), {source=1, tap=2, level=33, master=77}, 1, true)
    }
    n, valid := mapedit.patch_end(&doc, &save)
    assert(valid)
    src := string(draft[:n])
    idx, _ := decode(src)
    assert(len(idx.connections) == count)
    for &c, i in idx.connections { assert(c.from == 1 && c.to == u32(i+2) && c.inlet == 1) }
    samples: [21]i64
    for &elapsed in samples {
        start := time.tick_now()
        for _ in 0..<50 {
            fresh, _ := decode(src)
            assert(len(fresh.connections) == count)
        }
        elapsed = i64(time.tick_since(start))/50
    }
    slice.sort(samples[:])
    fmt.println("patch cables", count, "source bytes", n, "index payload", idx.bytes,
                "parse + index median ns", samples[10])
}

// Match the room reader's little-endian copy and validation. Exclude archive
// expansion, arena reservation, and the diagnostic search for the section.
read_packet :: #force_no_inline proc(src: []byte, dst: []f64) -> bool {
    context.allocator = mem.panic_allocator()
    context.temp_allocator = context.allocator
    for &x, i in dst { x = le.get_f64(src[8*i:], .Little) or_return }
    return irradiance.valid_packet(dst)
}

bench_room :: proc(room: []byte) {
    size := len(room)
    if room[27]&0x10 != 0 {
        size += int(le.unchecked_get_u32le(room[archive.HEADER+4:])) -
                int(le.unchecked_get_u32le(room[archive.HEADER:]))
    }
    bank := make([]byte, size)
    defer delete(bank)
    copy(bank, room)
    assert(archive.unpack(bank, u32(len(room)), pool[:]) == i32(size))
    tag := transmute([]byte)string("FBL1")
    at := bytes.index(bank, tag)
    assert(at >= 0 && bytes.index(bank[at+4:], tag) < 0)
    n := int(le.unchecked_get_u32le(bank[at+4:]))
    src := bank[at+8:][:8*n]
    dst := make([]f64, n)
    defer delete(dst)
    assert(read_packet(src, dst))
    fmt.println("Workshop FBL1 bytes", 8+len(src), "lights", int(dst[0]), "BVH bytes", 8*int(dst[1]),
                "wire bytes", int(le.unchecked_get_u32le(bank[32:]))*archive.WIRE_BYTES)
    samples: [21]i64
    for &elapsed in samples {
        start := time.tick_now()
        for _ in 0..<20 { assert(read_packet(src, dst)) }
        elapsed = i64(time.tick_since(start))/20
    }
    slice.sort(samples[:])
    fmt.println("FBL1 read + validate median ns", samples[10])
    dst[26] = 8
    assert(!irradiance.valid_packet(dst))
}

main :: proc() {
    room :: #config(WORKSHOP_FBR, "")
    when room != "" { bench_room(#load(room)) }
    bench_cables()
    bench("workshop",#load("../../../../games/world/data/maps/workshop/map.fmap",string))
    bench("loft",#load("../../../../games/world/data/maps/loft/map.fmap",string))
    bench_edits(#load("../../../../games/world/data/maps/workshop/map.fmap",string))
    assert(kv.parse(`{ kind="box" "kind"="light" }`,pool[:])==nil)
    idx,_:=decode(`{brushes=[{id=3 kind="light" light_type="spot" pos=vec3(1,2,3)}]}`)
    l:=idx.fixtures[0].spec
    assert(l.range==12 && l.energy==1.5)
    buf:[128]byte
    for f in mapdata.Light_Field {
        c,ok:=mapedit.light_change(l,f,buf[:])
        assert(ok && len(c.name)>0 && len(c.value)>0)
    }
}
