// Preserve comments, spelling, ordering and unknown fields outside the
// edited spans. A splice is always assembled in the other text bank.
package simulation

import layout "engine:layout"

import kv "computer:kv3"
import fe "computer:posix"

find_item :: proc(id: u32) -> ^kv.Item {
    if id == 0 || doc.list == nil { return nil }
    for it := doc.list.items; it != nil; it = it.next {
        if item_id(it.value) == id { return it }
    }
    return nil
}

Change :: struct { name, value: string }

update_object :: proc(it: ^kv.Item, changes: []Change, duplicate := false, parent: ^kv.Field = nil) -> bool {
    if it == nil || busy() || (duplicate && parent != nil) { return false }
    target := parent == nil ? it.value : parent.value
    end := parent == nil ? it.end : parent.end
    s := source()
    if target.kind != .Object || end == 0 || end > doc.size || s[end-1] != '}' { return false }
    id := item_id(it.value)
    out := kv.buffer(doc.draft)
    at: u32
    if duplicate {
        id = doc.highest+1
        if id == 0 { return false }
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
    return stage(&out, id, item=duplicate ? nil : it)
}

set_field :: proc(key, value: string) -> bool {
    return update_object(find_item(doc.selected), []Change{{key, value}})
}

numeric :: proc(k: kv.Kind) -> bool { return k == .Int || k == .Float }

// Only a named generator override can introduce missing intermediate objects.
// Validate a single typed value in
// scratch before it can replace a span in the still-live document.
modify_field :: proc(id: u32, path, value: string, plain: bool) -> bool {
    it := find_item(id)
    if it == nil || busy() { return false }
    doc.selected = id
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
            if n >= 127 || !(c >= 'a' && c <= 'z' || c == '_' || n > 0 && c >= '0' && c <= '9') { return false }
            n += 1
        }
        part := key[:n]
        if n == 0 || part == "id" || part == "kind" { return false }
        f = kv.field(target, part) if depth==0 else nil
        if n == len(key) { break }
        if f == nil && override {
            if depth==len(missing) { return false }
            missing[depth] = part
            depth += 1
            key = key[n+1:]
            continue
        }
        if f == nil || f.value.kind != .Object { return false }
        parent, target, key = f, f.value, key[n+1:]
    }
    bytes: [1050]u8
    out := kv.buffer(bytes[:])
    x: f32
    literal := value
    if (f != nil && f.value.kind == .String) ||
       (f == nil && (key == "label" || key == "text" ||
        (plain && !(override && (key=="offset" || key=="color")) && !parse_number(value, &x) && value != "true" && value != "false"))) {
        kv.quote(&out, value)
        if out.overflow { return false }
        literal = kv.written(&out)
    } else {
        kv.append(&out, "{ v = ")
        kv.append(&out, value)
        kv.append(&out, " }")
        root := kv.parse(kv.written(&out), scratch())
        if root == nil || root.fields == nil || root.fields.next != nil || kv.view(root.fields.key) != "v" { return false }
        kind := root.fields.value.kind
        if f != nil && f.value.kind != kind && !(numeric(kind) && numeric(f.value.kind)) { return false }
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
        if object.overflow { return false }
        key,literal = missing[0],kv.written(&object)
    }
    return update_object(it, []Change{{key, literal}}, parent=parent)
}

after_item :: proc(it: ^kv.Item) -> u32 {
    k := it.end
    s := source()
    for k < doc.tail && (s[k] == ' ' || s[k] == '\t') { k += 1 }
    if k < doc.tail && (s[k] == ',' || s[k] == ';') { k += 1 }
    return k
}

remove_item :: proc(id: u32) -> bool {
    it := find_item(id)
    if it == nil || busy() { return false }
    out := kv.buffer(doc.draft)
    kv.append(&out, string(doc.source[:it.begin]))
    kv.append(&out, string(source()[after_item(it):]))
    return stage(&out, 0)
}

create_item :: proc(kind: string, p, size: Vec, props: ^kv.Buffer) -> bool {
    id := doc.highest+1
    if busy() || id == 0 || props.overflow { return false }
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
    kv.append(&out, string(source()[doc.tail:]))
    return stage(&out, id)
}

// FBO1 requests are transient. Only the subsequent compiled map enters history.
shape_request :: proc(op: u32, a, b: Vec) -> bool {
    if busy() || find_item(doc.selected) == nil || len(doc.draft)-len(source()) < 28 {
        notice("Select a solid first.")
        return false
    }
    copy(doc.draft, "FBO1")
    p := raw_data(doc.draft)
    put_word(p, 4, op)
    put_word(p, 8, doc.selected)
    plane := [4]f32{a.x, a.z, b.x, b.z}
    for x, i in plane { put_word(p, 12+4*u32(i), transmute(u32)x) }
    copy(doc.draft[28:], source())
    doc.used, doc.cursor, doc.pending = doc.size+28, 0, .Shape
    return true
}

apply_shape :: proc(h: fe.Host) -> bool {
    reply, err := fe.read_file(h, "mnt/preview", scratch())
    if err != .None || len(reply) < 8 { return false }
    out := kv.buffer(doc.draft)
    at, selected: u32
    for it := doc.list.items; it != nil && len(reply) >= 8; it = it.next {
        id := word_at(raw_data(reply))
        if item_id(it.value) != id { continue }
        n := word_at(raw_data(reply), 4)
        reply = reply[8:]
        if n > u32(len(reply)) || it.begin < at { return false }
        kv.append(&out, string(doc.source[at:it.begin]))
        kv.append(&out, string(reply[:n]))
        if n != 0 && (selected == 0 || id == doc.selected) { selected = id }
        reply = reply[n:]
        at = n == 0 ? after_item(it) : it.end
    }
    if len(reply) != 0 { return false }
    kv.append(&out, string(source()[at:]))
    return stage(&out, selected)
}

// A generator may expose finish alternatives beside its editable parameters.
// Use the ordinary document transaction so undo and save see the same change.
finish_label: Label
finish_ticks: int

Finish_Picker :: layout.Finish_Picker
picker: Finish_Picker
finish_names := [?]string{"wall","floor","ceiling","mat"}

finish_key :: proc(key:u32, press:bool) -> bool {
    if picker.id!=0 {
        if key==41 { picker={} ; return true }
        if key!=20 { return false }
        if !press { finish_apply() }
        return true
    }
    if key==41 && brush_tool.mode!=0 { coat_cancel(true); return true }
    if key!=20 || !press || !in_document() || doc.list==nil || busy() { return false }
    if brush_tool.mode!=0 {
        if brush_tool.button==0 {
            picker={id=brush_tool.id,brush=true,opened=view_clock,count=len(brush_dials),hover=-1}
            studio.refresh=true
        }
        return true
    }
    w:=frame_world()
    hit:Hit
    found:=trace(&w.scene,player_eye(),player_gaze()*100,&hit)
    if pick_fixture(length(hit.p-player_eye())+0.02 if found else 100) { return true }
    if !found { return false }
    for it:=doc.list.items; it!=nil; it=it.next {
        choices:=kv.get(it.value,"finishes")
        if choices==nil || choices.items==nil { continue }
        if kind_of(it.value)=="convex" {
            distance:=length(hit.p-player_eye())
            d,_,valid:=prism_hit(it.value,player_eye(),player_gaze(),distance+1)
            if valid && abs(distance-d)<0.005 {
                return open_palette(it.value,3,kv.text(kv.get(it.value,"mat")))
            }
            continue
        }
        if kind_of(it.value)=="box" {
            obj:=it.value
            lo,hi:Vec
            if !object_box(obj,&lo,&hi) { continue }
            mid:=(lo+hi)*0.5
            p:=mid+rotate_brush(hit.p-mid,rotation_of(obj),true)
            inside:=true
            edge:=false
            for x,j in p {
                inside=inside && x>=lo[j]-0.005 && x<=hi[j]+0.005
                edge=edge || abs(x-lo[j])<0.005 || abs(x-hi[j])<0.005
            }
            if !inside || !edge { continue }
            return open_palette(obj,3,kv.text(kv.get(obj,"mat")))
        }
        params:=kv.get(it.value,"params")
        p:=hit.p-kv.point(kv.get(it.value,"pos"))
        x:=f32(kv.number(kv.get(params,"width"),0))*0.5
        z:=f32(kv.number(kv.get(params,"length"),0))*0.5
        h:=f32(kv.number(kv.get(params,"height"),0))
        epsilon :: 0.005
        if abs(p.x)>x+epsilon || abs(p.z)>z+epsilon || p.y < -epsilon || p.y>h+epsilon { continue }
        face:u32
        if abs(p.y)<epsilon { face=1 }
        else if kv.text(kv.get(it.value,"finish_profile"))=="barrel" {
            // The deck clips the liner below its axis. Use the polygon's
            // apothem for the inner edge so grazing hits still select a band.
            dy:=p.y-(h-x)
            radius2:=p.x*p.x+dy*dy
            band:=f32(kv.number(kv.get(params,"band"),0))
            segments:=f32(kv.number(kv.get(params,"segments"),0))
            if segments<3 || band<0 || band>=x { continue }
            inner:=(x-band)*sine(HALF_PI-PI/segments)
            if abs(abs(p.z)-z)<epsilon { face=0 }
            else if radius2<(inner-epsilon)*(inner-epsilon) { continue }
            else if band>0 && radius2<(x-band*0.5)*(x-band*0.5) { face=2 }
        }
        else if abs(p.y-h)<epsilon { face=2 }
        else if abs(abs(p.x)-x)>epsilon && abs(abs(p.z)-z)>epsilon { continue }
        current:=kv.text(kv.get(params,finish_names[face]))
        if current=="" { continue }
        return open_palette(it.value,face,current)
    }
    return false
}

open_palette :: proc(obj:^kv.Value,face:u32,current:string) -> bool {
    picker={id=item_id(obj),revision=doc.history.revision,surface=face,hover=-1,opened=view_clock}
    for c:=kv.get(obj,"finishes").items; c!=nil; c=c.next {
        if kv.text(c.value)==current { picker.index=picker.count }
        picker.count+=1
    }
    picker.materials=picker.count
    if c,_,ok:=coat_hit(); ok && c.brush==picker.id { picker.count+=len(coat_tools) }
    studio.refresh=true
    return true
}

finish_selected :: proc() -> u32 {
    return (picker.index+u32(max(0,picker.hover)))%picker.count
}

finish_pointer :: proc(e:^Input_Event) -> bool {
    switch e.u[1] {
    case 0:
        picker.cursor += [2]f32{e.f[2],e.f[3]}
        x,y := picker.cursor.x,picker.cursor.y
        radius := sqrt(x*x+y*y)
        if radius>155 { picker.cursor *= 155/radius }
        hover := sector(x,y,min(PAGE_SIZE,picker.count)) if radius>=42 else i32(-1)
        if hover!=picker.hover {
            picker.hover=hover
            studio.refresh=true
        }
    case 4: picker={}; return false
    case 1: if e.u[0]&1!=0 { finish_apply() } else { picker={} }
    case 3:
        if e.f[5]!=0 {
            if picker.brush { adjust_brush(e.f[5]); return true }
            if picker.lamp.mount!=0 { adjust_lamp(e.f[5]);return true }
            step:=picker.count-1 if e.f[5]>0 else u32(1)
            picker.index=(picker.index+step)%picker.count
            studio.refresh=true
        }
    }
    return true
}

finish_at :: proc(index:u32) -> string {
    if picker.revision!=doc.history.revision { return "" }
    if index>=picker.materials && index<picker.count { return coat_tools[index-picker.materials] }
    it:=find_item(picker.id)
    if it==nil { return "" }
    choices:=kv.get(it.value,"finishes")
    if choices==nil { return "" }
    i:=index
    for c:=choices.items; c!=nil; c=c.next {
        if i==0 { return kv.text(c.value) }
        i-=1
    }
    return ""
}

finish_apply :: proc() {
    defer picker={}
    if picker.brush { return }
    if picker.lamp.mount!=0 { apply_lamp();return }
    next:=finish_at(finish_selected())
    if next=="" || busy() { return }
    if index:=finish_selected(); index>=picker.materials {
        brush_tool.mode=index-picker.materials+1
        brush_tool.id=picker.id
        if brush_tool.radius==0 {
            brush_tool.radius=0.32
            brush_tool.profile={0.35,1,1}
        }
        return
    }
    name:=finish_names[picker.surface]
    obj:=find_item(picker.id).value
    path:Label
    if name!="mat" { obj=kv.get(obj,"params"); put(&path,"params.") }
    if next==kv.text(kv.get(obj,name)) { return }
    put(&path,name)
    if modify_field(picker.id,text(&path),next,true) {
        finish_label={}
        put(&finish_label,name)
        put(&finish_label,"   ")
        put(&finish_label,next)
        finish_ticks=240
        console_log(text(&finish_label))
    }
}
