package mapedit

import kv "computer:kv3"

Row :: struct {
    value:string,
    present, children: bool,
}

row :: proc(doc:^Source,f:^kv.Field) -> Row {
    s:=kv.text(f.value) if f.value.kind==.String else string(doc.source[f.begin:f.end])
    return {s,true,f.value.kind==.Object && f.value.fields!=nil}
}

inspect_params :: proc(doc:^Source,id:u32) -> bool {
    obj:=item_value(doc,id)
    return kv.get(obj,"name")==nil && kv.get(obj,"params")!=nil
}

copy_word :: proc(buf: []u8, s: string) -> int {
    n := copy(buf[:len(buf)-1], s)
    buf[n] = 0
    return n
}

// Show the whole object followed by its immediate properties.
inspect :: proc(doc:^Source,id:u32,index_wanted: u32, name: []u8 = nil) -> Row {
    if len(name) > 0 { name[0] = 0 }
    obj := item_value(doc,id)
    if obj == nil { return {} }
    index := u32(0)
    for f := obj.fields; f != nil; f = f.next {
        key := kv.view(f.key)
        if key == "id" { continue }
        if index_wanted == index {
            if len(key) < len(name) { copy_word(name, key) }
            return row(doc,f)
        }
        index += 1
        if f.value.kind != .Object { continue }
        for sub := f.value.fields; sub != nil; sub = sub.next {
            if index_wanted == index {
                leaf := kv.view(sub.key)
                if len(key)+1+len(leaf) < len(name) {
                    n := copy(name, key)
                    name[n] = '.'
                    copy_word(name[n+1:], leaf)
                }
                return row(doc,sub)
            }
            index += 1
        }
    }
    return {}
}
