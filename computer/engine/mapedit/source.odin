package mapedit

import "engine:mapdata"
import kv "computer:kv3"

// A candidate describes the caller's draft bank. Its optional range refers
// to the original source and bounds the work needed to find the changed bytes.
Candidate :: struct {
    used, id, begin, end: u32,
}

Source :: struct {
    source, draft, pool, work: []u8,
    size, tail, selected, highest: u32,
    index: Index,
    root, list: ^kv.Value,
}

// Return overflow separately so malformed input cannot trigger arena growth.
mount :: proc(doc: ^Source, data: []byte) -> (ok, overflow: bool) {
    used: int
    root := kv.parse(string(data),doc.pool,&overflow,&used)
    if root==nil { return false,overflow }
    idx,valid := index_brushes(root,doc.pool[used:],&overflow)
    if !valid { return false,overflow }
    f := kv.field(root,"brushes")
    if f.end==0 || int(f.end)>len(data) || data[f.end-1]!=']' { return false,false }
    highest:u32
    for &b in idx.brushes {
        if b.item.begin>=b.item.end || b.item.end>=f.end { return false,false }
        highest=max(highest,b.id)
    }
    doc.index,doc.root,doc.list,doc.tail,doc.highest=idx,root,idx.list,f.end-1,highest
    return true,false
}

// Only fixed-size scalar and vector tokens survive scratch reuse. Structural
// changes (including a newly authored default) go through a full mount.
Token_Edit :: struct {
    field: ^kv.Field,
    begin, end: u32,
    value: kv.Value,
}
Brush_Edit :: struct {
    item: ^kv.Item,
    tokens: [2]Token_Edit,
    fixture: ^Fixture,
    spec: mapdata.Light,
    count: int,
}

brush_edit :: proc(doc: ^Source, next: []u8, first, stop: int) -> Brush_Edit {
    if doc.list == nil { return {} }
    for it := doc.list.items; it != nil; it = it.next {
        if int(it.end) <= first { continue }
        end := int(it.end)+len(next)-int(doc.size)
        if first <= int(it.begin) || stop >= int(it.end) || end <= int(it.begin) { return {} }
        obj := kv.parse(string(next[it.begin:end]), doc.work)
        if obj == nil || obj.kind != .Object { return {} }
        edit := Brush_Edit{item=it}
        a, b := it.begin, it.begin
        old := it.value.fields
        for f := obj.fields; f != nil; f = f.next {
            if old == nil || kv.view(old.key) != kv.view(f.key) { return {} }
            begin, finish := it.begin+f.begin, it.begin+f.end
            if string(doc.source[old.begin:old.end]) != string(next[begin:finish]) {
                if old.value.kind!=.Vec3 || f.value.kind!=.Vec3 {
                    key:=kv.view(f.key)
                    if key=="color" {
                        if old.value.kind!=.Color || f.value.kind!=.Color { return {} }
                    } else if key=="energy" || key=="range" {
                        if !numeric(old.value.kind) || !numeric(f.value.kind) { return {} }
                    } else { return {} }
                    if edit.fixture==nil {
                        if kind_of(it.value)!="light" { return {} }
                        for &fixture in doc.index.fixtures {
                            if fixture.id==item_id(it.value) { edit.fixture=&fixture; break }
                        }
                        if edit.fixture==nil { return {} }
                        spec,err:=mapdata.read_light(obj,field)
                        if err!="" { return {} }
                        edit.spec=spec
                    }
                }
                if edit.count == len(edit.tokens) ||
                   string(doc.source[a:old.begin]) != string(next[b:begin]) { return {} }
                v:=f.value
                edit.tokens[edit.count] = {old,begin,finish,{
                    kind=v.kind,magnitude=v.magnitude,negative=v.negative,hex=v.hex,numeric=v.numeric,vec=v.vec,
                }}
                edit.count += 1
                a, b = old.end, finish
            }
            old = old.next
        }
        if old != nil || edit.count == 0 || string(doc.source[a:it.end]) != string(next[b:end]) { return {} }
        return edit
    }
    return {}
}

// Keep the byte ranges of nested fields valid when a coordinate gains a digit.
shift_children :: proc(v: ^kv.Value, delta: int) {
    if delta == 0 { return }
    for f := v.fields; f != nil; f = f.next {
        f.begin, f.end = u32(int(f.begin)+delta), u32(int(f.end)+delta)
        shift_children(f.value,delta)
    }
    for it := v.items; it != nil; it = it.next {
        it.begin, it.end = u32(int(it.begin)+delta), u32(int(it.end)+delta)
        shift_children(it.value,delta)
    }
}

install_brush :: proc(doc: ^Source, edit: ^Brush_Edit) {
    if edit.fixture!=nil { edit.fixture.spec=edit.spec }
    it := edit.item
    delta, i := 0, 0
    for f := it.value.fields; f != nil; f = f.next {
        if i < edit.count && f == edit.tokens[i].field {
            change := edit.tokens[i]
            delta = int(change.end)-int(f.end)
            f.begin, f.end, f.value^ = change.begin, change.end, change.value
            i += 1
        } else if delta != 0 {
            f.begin, f.end = u32(int(f.begin)+delta), u32(int(f.end)+delta)
            shift_children(f.value,delta)
        }
    }
    if b := find(doc.index,item_id(it.value)); b != nil { refresh(b) }
    if delta == 0 { return }
    it.end = u32(int(it.end)+delta)
    for after := it.next; after != nil; after = after.next {
        after.begin, after.end = u32(int(after.begin)+delta), u32(int(after.end)+delta)
        shift_children(after.value,delta)
    }
    list := kv.field(doc.root, "brushes")
    list.end = u32(int(list.end)+delta)
    doc.tail = list.end-1
    for f := list.next; f != nil; f = f.next {
        f.begin, f.end = u32(int(f.begin)+delta), u32(int(f.end)+delta)
        shift_children(f.value,delta)
    }
}
