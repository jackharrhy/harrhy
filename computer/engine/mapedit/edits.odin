package mapedit

import kv "computer:kv3"

import "engine:mapdata"

find_item :: proc(doc: ^Source, id: u32) -> ^kv.Item {
    b := find(doc.index,id)
    return b.item if b!=nil else nil
}

update_object :: proc(doc: ^Source, it: ^kv.Item, changes: []Change, duplicate := false, parent: ^kv.Field = nil) -> Candidate {
    if it == nil || (duplicate && parent != nil) { return {} }
    target := parent == nil ? it.value : parent.value
    end := parent == nil ? it.end : parent.end
    s := doc.source[:doc.size]
    if target.kind != .Object || end == 0 || end > doc.size || s[end-1] != '}' { return {} }
    id := item_id(it.value)
    out := kv.buffer(doc.draft)
    at: u32
    if duplicate {
        id = doc.highest+1
        if id == 0 { return {} }
        kv.append(&out, string(s[:doc.tail]))
        kv.append(&out, "\n\t\t")
        at = it.begin
    }
    for f := target.fields; f != nil; f = f.next {
        key := kv.view(f.key)
        if duplicate && key == "id" {
            kv.append(&out, string(s[at:f.begin]))
            kv.integer(&out, id)
            at = f.end
            continue
        }
        for change in changes {
            if change.name != key { continue }
            kv.append(&out, string(s[at:f.begin]))
            kv.append(&out, change.value)
            at = f.end
            break
        }
    }
    kv.append(&out, string(s[at:end-1]))
    for change in changes {
        if kv.field(target, change.name) != nil { continue }
        kv.append(&out, " ")
        kv.append(&out, change.name)
        kv.append(&out, " = ")
        kv.append(&out, change.value)
    }
    at = end-1
    if duplicate {
        kv.append(&out, " }\n\t")
        at = doc.tail
    }
    kv.append(&out, string(s[at:]))
    if out.overflow { return {} }
    if duplicate { return {used=out.used,id=id} }
    return {out.used,id,it.begin,it.end}
}

set_field :: proc(doc: ^Source, key, value: string) -> Candidate {
    return update_object(doc,find_item(doc,doc.selected), []Change{{key, value}})
}

numeric :: proc(k: kv.Kind) -> bool { return k == .Int || k == .Float }

// Only a named generator override can introduce missing intermediate objects.
// Parse one literal in scratch before it can replace a live source span.
modify_field :: proc(doc: ^Source, id: u32, path, value: string, plain, decimal: bool) -> Candidate {
    it := find_item(doc,id)
    if it == nil { return {} }
    target := it.value
    parent, f: ^kv.Field
    key := path
    override := len(path)>10 && path[:10]=="overrides." && kind_of(target)=="gen"
    missing: [2]string
    depth := 0
    for {
        n := 0
        for n < len(key) && key[n] != '.' {
            c := key[n]
            if n >= 127 || !(c >= 'a' && c <= 'z' || c == '_' || n > 0 && c >= '0' && c <= '9') { return {} }
            n += 1
        }
        part := key[:n]
        if n == 0 || part == "id" || part == "kind" { return {} }
        f = kv.field(target, part) if depth==0 else nil
        if n == len(key) { break }
        if f == nil && override {
            if depth==len(missing) { return {} }
            missing[depth] = part
            depth += 1
            key = key[n+1:]
            continue
        }
        if f == nil || f.value.kind != .Object { return {} }
        parent, target, key = f, f.value, key[n+1:]
    }
    bytes: [1050]u8
    out := kv.buffer(bytes[:])
    literal := value
    if (f != nil && f.value.kind == .String) ||
       (f == nil && (key == "label" || key == "text" ||
        (plain && !(override && (key=="offset" || key=="color")) && !decimal && value != "true" && value != "false"))) {
        kv.quote(&out, value)
        if out.overflow { return {} }
        literal = kv.written(&out)
    } else {
        kv.append(&out, "{ v = ")
        kv.append(&out, value)
        kv.append(&out, " }")
        root := kv.parse(kv.written(&out), doc.work)
        if root == nil || root.fields == nil || root.fields.next != nil || kv.view(root.fields.key) != "v" { return {} }
        kind := root.fields.value.kind
        if f != nil && f.value.kind != kind && !(numeric(kind) && numeric(f.value.kind)) { return {} }
    }
    nested: [1344]u8
    if depth>0 {
        object := kv.buffer(nested[:])
        for i in 1..=depth {
            kv.append(&object,"{ ")
            kv.append(&object,key if i==depth else missing[i])
            kv.append(&object," = ")
        }
        kv.append(&object,literal)
        for _ in 0..<depth { kv.append(&object," }") }
        if object.overflow { return {} }
        key,literal = missing[0],kv.written(&object)
    }
    return update_object(doc,it, []Change{{key, literal}}, parent=parent)
}

after_item :: proc(doc: ^Source, it: ^kv.Item) -> u32 {
    k := it.end
    s := doc.source[:doc.size]
    for k < doc.tail && (s[k] == ' ' || s[k] == '\t') { k += 1 }
    if k < doc.tail && (s[k] == ',' || s[k] == ';') { k += 1 }
    return k
}

remove_item :: proc(doc: ^Source, id: u32) -> Candidate {
    it := find_item(doc,id)
    if it == nil { return {} }
    out := kv.buffer(doc.draft)
    kv.append(&out, string(doc.source[:it.begin]))
    kv.append(&out, string(doc.source[:doc.size][after_item(doc,it):]))
    return candidate(&out,0)
}

create_item :: proc(doc: ^Source, kind: string, p, size: Vec, props: ^kv.Buffer) -> Candidate {
    id := doc.highest+1
    if id == 0 || props.overflow { return {} }
    out := kv.buffer(doc.draft)
    kv.append(&out, string(doc.source[:doc.tail]))
    kv.append(&out, "\n\t\t{ id = ")
    kv.integer(&out, id)
    kv.append(&out, " kind = ")
    kv.quote(&out, kind)
    switch kind {
    case "convex", "surf_curve": // The properties already contain world-space points.
    case "light", "ent", "device", "spawn":
        kv.append(&out, " pos = ")
        put_point(&out, p)
    case:
        kv.append(&out, " min = ")
        put_point(&out, p-size*0.5)
        kv.append(&out, " max = ")
        put_point(&out, p+size*0.5)
    }
    kv.append(&out, " ")
    kv.append(&out, kv.written(props))
    kv.append(&out, " }\n\t")
    kv.append(&out, string(doc.source[:doc.size][doc.tail:]))
    return candidate(&out,id)
}

item_value :: proc(doc: ^Source, id: u32) -> ^kv.Value {
    it := find_item(doc,id)
    return it == nil ? nil : it.value
}

kind_of :: proc(obj: ^kv.Value) -> string { return kv.text(kv.get(obj, "kind")) }
item_id :: proc(obj: ^kv.Value) -> u32 { return kv.unsigned(kv.get(obj, "id")) }
rotation_of :: proc(obj: ^kv.Value) -> Vec { return kv.point(kv.get(obj, "rot")) }

candidate :: proc(out:^kv.Buffer,id:u32) -> Candidate {
    if out.overflow { return {} }
    return {used=out.used,id=id}
}

lamp :: proc(doc:^Source,id:u32,spec:mapdata.Light,field:mapdata.Light_Field) -> Candidate {
    b:=find(doc.index,id)
    if b==nil || b.kind!="light" { return {} }
    storage:[128]byte
    change,ok:=light_change(spec,field,storage[:])
    if !ok { return {} }
    return update_object(doc,b.item,[]Change{change})
}
shape :: proc(doc: ^Source, data: []byte) -> Candidate {
    reply:=data
    out := kv.buffer(doc.draft)
    at, selected: u32
    for it := doc.list.items; it != nil && len(reply) >= 8; it = it.next {
        id := u32(transmute(u32le)(cast(^[4]u8)&reply[0])^)
        if item_id(it.value) != id { continue }
        n := u32(transmute(u32le)(cast(^[4]u8)&reply[4])^)
        reply = reply[8:]
        if n > u32(len(reply)) || it.begin < at { return {} }
        kv.append(&out, string(doc.source[at:it.begin]))
        kv.append(&out, string(reply[:n]))
        if n != 0 && (selected == 0 || id == doc.selected) { selected = id }
        reply = reply[n:]
        at = n == 0 ? after_item(doc,it) : it.end
    }
    if len(reply) != 0 { return {} }
    kv.append(&out, string(doc.source[:doc.size][at:]))
    return candidate(&out,selected)
}
