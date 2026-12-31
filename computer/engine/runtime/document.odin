// The accepted source stays intact until both compilation and room loading
// succeed. The two text banks, history and parser arena live with the room.
package simulation

import cfg "direct:cart/config"

import "engine:history"

import kv "computer:kv3"
import "engine:archive"
import "computer:vector/faceplate"
import fe "computer:posix"

Operation :: enum { Idle, Edit, Undo, Redo, Shape, Drag, Cancel }
Recall :: enum { None, Original, Saved }
Document :: struct {
    source, draft, pool, work: []u8,
    snapshot_bytes, pool_end: u32,
    size, used, tail, selected, target, highest: u32,
    root, list: ^kv.Value,
    history: history.History,
    edit: Brush_Edit,
    first, stop, end: int,
    pending: Operation,
    recall: Recall,
    cursor, request: int,
    receiving: bool,
    saving, transient, approved: bool,
    projected: Vec,
}
doc: Document

// The source editor borrows packaged-room storage while a document is active.
scratch :: proc() -> []u8 { return doc.work }
source :: proc() -> []u8 { return doc.source[:doc.size] }
busy :: proc() -> bool { return doc.pending != .Idle || doc.saving || doc.recall != .None }
unsaved :: proc() -> bool { return doc.history.revision != doc.history.saved }

parse_document :: proc(data: []u8) -> bool {
    // A mounted map can be much larger than any room in the game pack.
    // Only retry a parser allocation failure. Existing room allocations stay
    // live until an edit is accepted, including when the new tree grows.
    root: ^kv.Value
    mark := arena.used
    for {
        if len(doc.pool)>0 {
            overflow: bool
            root = kv.parse(string(data),doc.pool,&overflow)
            if !overflow { break }
        }
        size := max(u64(len(data)),2*u64(len(doc.pool)),65536)
        if size>u64(max(u32)) { return false }
        arena.used = mark
        mem := cast([^]u8)room_memory(u32(size))
        if mem==nil { return false }
        doc.pool,doc.pool_end = mem[:int(size)],arena.used
    }
    f := kv.field(root, "brushes")
    if f == nil || f.value.kind != .Array || f.end == 0 ||
       int(f.end) > len(data) || data[f.end-1] != ']' { return false }
    highest: u32
    for it := f.value.items; it != nil; it = it.next {
        if it.value.kind != .Object || it.begin >= it.end || it.end >= f.end { return false }
        highest = max(highest, item_id(it.value))
    }
    doc.root, doc.list, doc.tail, doc.highest = root, f.value, f.end-1, highest
    return true
}

// Only replace complete numeric vector tokens inside one brush. Keys and
// strings belong to the parser arena. No pointer into scratch may survive.
Vector_Edit :: struct {
    field: ^kv.Field,
    begin, end: u32,
    value: [4]f64,
}
Brush_Edit :: struct {
    item: ^kv.Item,
    vectors: [2]Vector_Edit,
    count: int,
}

brush_edit :: proc(next: []u8, first, stop: int) -> Brush_Edit {
    if doc.list == nil { return {} }
    for it := doc.list.items; it != nil; it = it.next {
        if int(it.end) <= first { continue }
        end := int(it.end)+len(next)-int(doc.size)
        if first <= int(it.begin) || stop >= int(it.end) || end <= int(it.begin) { return {} }
        obj := kv.parse(string(next[it.begin:end]), scratch())
        if obj == nil || obj.kind != .Object { return {} }
        edit := Brush_Edit{item=it}
        a, b := it.begin, it.begin
        old := it.value.fields
        for f := obj.fields; f != nil; f = f.next {
            if old == nil || kv.view(old.key) != kv.view(f.key) { return {} }
            begin, finish := it.begin+f.begin, it.begin+f.end
            if old.value.kind == .Vec3 && f.value.kind == .Vec3 &&
               string(doc.source[old.begin:old.end]) != string(next[begin:finish]) {
                if edit.count == len(edit.vectors) ||
                   string(doc.source[a:old.begin]) != string(next[b:begin]) { return {} }
                edit.vectors[edit.count] = {old,begin,finish,f.value.vec}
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

install_brush :: proc(edit: ^Brush_Edit) {
    it := edit.item
    delta, i := 0, 0
    for f := it.value.fields; f != nil; f = f.next {
        if i < edit.count && f == edit.vectors[i].field {
            change := edit.vectors[i]
            delta = int(change.end)-int(f.end)
            f.begin, f.end, f.value.vec = change.begin, change.end, change.value
            i += 1
        } else if delta != 0 {
            f.begin, f.end = u32(int(f.begin)+delta), u32(int(f.end)+delta)
            shift_children(f.value,delta)
        }
    }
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

discard_draft :: proc() {
    if doc.edit.item == nil { parse_document(source()) }
}

stage :: proc(out: ^kv.Buffer, id: u32, op: Operation = .Edit, item: ^kv.Item = nil) -> bool {
    if out.overflow || out.used == 0 { notice("Invalid edit. Kept previous map."); return false }
    next := doc.draft[:out.used]
    if item != nil {
        a,b := int(item.begin), int(item.end)
        start,stop,end := difference(source()[a:b],next[a:b+len(next)-int(doc.size)])
        doc.first, doc.stop, doc.end = a+start,a+stop,a+end
    } else if op == .Undo || op == .Redo {
        r := doc.history.steps[doc.history.cursor-(op == .Undo ? 1 : 0)]
        doc.first = r.start
        doc.stop = r.start + (op == .Undo ? r.new_size : r.old_size)
        doc.end  = r.start + (op == .Undo ? r.old_size : r.new_size)
    } else {
        doc.first, doc.stop, doc.end = difference(source(),next)
    }
    doc.edit = brush_edit(next,doc.first,doc.stop)
    if doc.edit.item == nil && !parse_document(next) {
        discard_draft()
        notice("Invalid edit. Kept previous map.")
        return false
    }
    doc.approved, doc.pending, doc.target = false, op, id
    doc.used, doc.cursor = out.used, 0
    return true
}

doc_undo :: proc(redo: bool) -> bool {
    if busy() { return false }
    out := kv.buffer(doc.draft)
    id, ok := history.replay_change(&doc.history, source(), &out, redo)
    if !ok { notice("End of edit history."); return true }
    return stage(&out, id, redo ? .Redo : .Undo)
}

commit_document :: proc() {
    h := &doc.history
    switch doc.pending {
    case .Undo:
        h.cursor -= 1
        h.revision = h.steps[h.cursor].rev
    case .Redo:
        h.revision = h.steps[h.cursor].next
        h.cursor += 1
    case .Edit:
        history.store_change(h, source(), doc.draft[:doc.used], doc.selected, doc.target,doc.first,doc.stop,doc.end)
    case .Idle, .Shape, .Drag, .Cancel:
        return
    }
    if doc.edit.item != nil { install_brush(&doc.edit) }
    doc.edit = {}
    doc.selected, doc.size = doc.target, doc.used
    doc.source, doc.draft = doc.draft, doc.source
    if preview != nil { preview.origin = preview.shown }
    doc.pending, doc.transient, doc.approved = .Idle, false, false
    notice("")
}

end_drag :: proc(delta: Vec, mode: Transform) {
    if doc.transient && doc.approved && delta == doc.projected &&
       (doc.edit.item != nil || parse_document(doc.draft[:doc.used])) {
        doc.pending = .Edit
        commit_document()
        return
    }
    transform_item(doc.selected, delta, mode)
}

CHUNKS_PER_TICK :: 32
PREVIEW_BYTES :: CHUNKS_PER_TICK * fe.DOCUMENT_PAYLOAD

// Sample at most once per snapped change. A gesture must finish uploading in
// one tick so a long transfer cannot swallow the mouse release.
preview_drag :: proc(editing: bool) {
    if doc.pending != .Idle || doc.recall != .None { return }
    if editing && !drawer.open && !doc.saving &&
       (studio.mode == .Move || studio.mode == .Resize) && (studio.drag != Vec{}) {
        if doc.transient && doc.approved && studio.drag == doc.projected { return }
        doc.approved = false
        if transform_item(doc.selected, studio.drag, studio.mode == .Resize ? .Resize : .Move) {
            if doc.end-doc.first+20 <= PREVIEW_BYTES {
                doc.projected, doc.pending = studio.drag, .Drag
                return
            }
            doc.pending = .Idle
            discard_draft()
        }
    }
    if doc.transient {
        doc.approved, doc.pending = false, .Cancel
        doc.used, doc.cursor = u32(copy(doc.draft, source())), 0
        doc.first, doc.stop, doc.end = int(doc.size),int(doc.size),int(doc.size)
    }
}

recall_document :: proc(h: fe.Host) -> bool {
    path: cstring = doc.recall == .Original ? "mnt/source" : "mnt/document"
    doc.recall = .None
    n := read_chunks(h, path, doc.draft)
    if n == 0 { n = read_chunks(h, "mnt/source", doc.draft) }
    if n <= 0 { notice("Cannot reopen map."); return false }
    out := kv.buffer(doc.draft)
    out.used = u32(n)
    return stage(&out, doc.selected)
}

transfer_document :: proc(h: fe.Host) {
    if doc.receiving { receive_preview(h); return }
    if doc.recall != .None && !recall_document(h) { drawer.startup[0] = 0; return }
    if doc.saving && doc.pending == .Idle && doc.cursor == 0 && !stage_patch() {
        doc.saving = false
        drawer.startup[0] = 0
        notice("Could not encode rack. Kept previous map.")
        return
    }
    preview := doc.pending != .Idle
    if !preview && !doc.saving { return }
    data := preview ? doc.draft[:doc.used] : source()
    if !preview && doc.snapshot_bytes != 0 { data = doc.draft[:doc.snapshot_bytes] }
    if preview && doc.pending != .Shape {
        data = edit_request(data)
        if len(data) == 0 || len(data) > cfg.RESPONSE_BYTES {
            doc.pending, doc.saving, doc.cursor = .Idle, false, 0
            discard_draft()
            drawer.startup[0] = 0
            notice("Edit exceeds document transfer. Kept previous map.")
            return
        }
    }
    op: fe.Document_Op = preview ? .Preview : .Replace
    if fe.write_document(h, op, data, &doc.cursor, CHUNKS_PER_TICK) != .None {
        doc.pending, doc.saving, doc.cursor = .Idle, false, 0
        if preview { discard_draft() }
        drawer.startup[0] = 0
        notice(preview ? "Edit refused. Kept previous map." : "Save refused. Check for external edits.")
        return
    }
    if doc.cursor != len(data) { return }
    doc.cursor = 0
    if !preview {
        doc.saving = false
        doc.history.saved = doc.history.revision
        notice("Saved .fmap")
        return
    }
    if doc.pending == .Shape {
        doc.pending = .Idle
        if !apply_shape(h) { drawer.startup[0] = 0; doc.saving = false; notice("Shape operation failed.") }
        return
    }
    receive_preview(h)
}

receive_preview :: proc(h: fe.Host) {
    status := stage_delta(h)
    doc.receiving = status == .Reading
    if doc.receiving { return }
    if status == .Failed || !load_room(h,room,true) {
        doc.pending, doc.saving = .Idle, false
        discard_draft()
        drawer.startup[0] = 0
        notice("Could not load preview.")
        return
    }
    // Contacts follow the rendered preview. Every sample uses the same
    // original source, even after a hundred intermediate frames.
    doc.transient = doc.pending == .Drag
    doc.approved = doc.transient
    if doc.transient || doc.pending == .Cancel {
        doc.pending = .Idle
        discard_draft()
        notice("")
        return
    }
    commit_document()
}

document_tick :: proc(h: fe.Host, editing: b32) -> b32 {
    preview_drag(bool(editing))
    transfer_document(h)
    return b32(doc.pending == .Idle && !doc.transient)
}

// A room slot can change when the editor inserts a brush. Only authored
// brush IDs and physical socket numbers cross the .fmap boundary.
Route :: struct { source, tap, level, master: u32 }

route :: proc(actors: []Thing_Id, a: ^Actor, inlet: int) -> (r: Route) {
    src,tap := a.split_from,a.split_tap
    if inlet!=0 {
        p := input_at(a,inlet-1)
        if p.patch_source==0 { return {} }
        src,tap = p.via==0 ? p.patch_source : p.via,p.tap
        if a.flags & archive.PANEL_SUM!=0 {
            values := &boards[a.port].bus.values
            first :: faceplate.MIX_START
            r.level = u32(faceplate.value(first+inlet-1,values[first+inlet-1]))
            r.master = u32(faceplate.value(first+4,values[first+4]))
        }
    }
    if src!=0 { r.source,r.tap = actor_at(actors[src-1]).id,tap }
    return
}

patch_device :: proc(id: u32) -> ^Actor {
    for ref in live_room.actors {
        a := actor_at(ref)
        if a.id == id && studio_device(a) { return a }
    }
    return nil
}

write_patch :: proc(out: ^kv.Buffer,dst: ^Actor,r: Route,inlet: int) {
    kv.append(out,"\n        { id = \"patch_")
    kv.integer(out,dst.id)
    kv.append(out,"_")
    kv.integer(out,u32(inlet))
    kv.append(out,"\" mode = \"patch\" from_brush = ")
    kv.integer(out,r.source)
    kv.append(out," tap = ")
    kv.integer(out,r.tap)
    kv.append(out," to_brush = ")
    kv.integer(out,dst.id)
    kv.append(out," inlet = ")
    kv.integer(out,u32(inlet))
    if inlet > 0 && dst.flags & archive.PANEL_SUM != 0 {
        kv.append(out," level = ")
        kv.integer(out,r.level)
        kv.append(out," master = ")
        kv.integer(out,r.master)
    }
    kv.append(out," }")
}

// Keep bench anchors fixed. The sleeve and the insert can travel separately.
restore_racks :: proc(actors: []Thing_Id) {
    if doc.list == nil { return }
    for it := doc.list.items; it != nil; it = it.next {
        placements := kv.get(it.value,"rack_offsets")
        if placements == nil || placements.kind != .Array || placements.count != 2 { continue }
        for ref in actors {
            a := actor_at(ref)
            if !rackable(a) || a.id != item_id(it.value) { continue }
            a.bay = kv.point(placements.items.value)
            a.offset = kv.point(placements.items.next.value)
            break
        }
    }
}

// Replace only the studio connections, preserving machine and lift wiring.
// Freeze live routing for this save. Keep compiler source offsets unchanged.
stage_patch :: proc() -> bool {
    doc.snapshot_bytes = 0
    f := kv.field(doc.root,"wires")
    found := false
    for ref in live_room.actors { if studio_device(actor_at(ref)) { found = true; break } }
    if !found { return true }
    data := source()
    out := kv.buffer(doc.draft)
    cursor: u32
    // Keep a held assembly at its last committed location in the save.
    for it := doc.list.items; it != nil; it = it.next {
        if kind_of(it.value) != "device" { continue }
        for ref in live_room.actors {
            a := actor_at(ref)
            if !studio_device(a) || a.id != item_id(it.value) { continue }
            delta := a.offset
            if a.lifting { delta -= hand.shift }
            if rackable(a) {
                bay := a.bay
                if a.lifting_bay { bay -= hand.shift }
                pose := kv.field(it.value,"rack_offsets")
                if pose == nil && length(delta)<0.0001 && length(bay)<0.0001 { break }
                start,end := it.end-1,it.end-1
                if pose != nil { start,end = pose.begin,pose.end }
                if start<cursor || end>doc.size || (f!=nil && end>f.begin) { return false }
                kv.append(&out,string(data[cursor:start]))
                if pose == nil { kv.append(&out," rack_offsets = ") }
                kv.append(&out,"[")
                kv.vector(&out,f64(bay.x),f64(bay.y),f64(bay.z))
                kv.append(&out," ")
                kv.vector(&out,f64(delta.x),f64(delta.y),f64(delta.z))
                kv.append(&out,"]")
                cursor = end
                break
            }
            if length(delta) < 0.0001 { break }
            field := kv.field(it.value,"pos")
            if field == nil || field.begin < cursor || field.end > doc.size ||
               (f != nil && field.end > f.begin) { return false }
            kv.append(&out,string(data[cursor:field.begin]))
            xyz := kv.point(field.value)+delta
            kv.vector(&out,f64(xyz.x),f64(xyz.y),f64(xyz.z))
            cursor = field.end
            break
        }
    }
    changed := false
    for ref in live_room.actors {
        a := actor_at(ref)
        if !studio_device(a) { continue }
        for inlet in 0..=input_count(a) {
            if route(live_room.actors,a,inlet)!=boards[a.port].authored_patch[inlet] { changed=true; break }
        }
        if changed { break }
    }
    if !changed {
        if cursor==0 { return true }
        kv.append(&out,string(data[cursor:]))
        if out.overflow { return false }
        doc.snapshot_bytes = out.used
        return true
    }
    last := doc.size
    if f != nil {
        if f.value.kind != .Array || f.end > doc.size || f.end == 0 || data[f.end-1] != ']' { return false }
        last = f.end-1
        for it := f.value.items; it != nil; it = it.next {
            mode := kv.text(kv.get(it.value,"mode"))
            if mode != "patch" && mode != "bus" { continue }
            dst := patch_device(kv.unsigned(kv.get(it.value,"to_brush")))
            if dst==nil || patch_device(kv.unsigned(kv.get(it.value,"from_brush")))==nil { continue }
            inlet := 1 if mode=="bus" else int(kv.unsigned(kv.get(it.value,"inlet")))
            if inlet<0 || inlet>input_count(dst) || route(live_room.actors,dst,inlet)==boards[dst.port].authored_patch[inlet] { continue }
            start := it.begin
            for start > cursor && data[start-1] <= ' ' { start -= 1 }
            kv.append(&out,string(data[cursor:start]))
            cursor = it.end
        }
    } else {
        for last > 0 && data[last-1] <= ' ' { last -= 1 }
        if last == 0 || data[last-1] != '}' { return false }
        last -= 1
    }
    trim := last
    for trim > cursor && data[trim-1] <= ' ' { trim -= 1 }
    kv.append(&out,string(data[cursor:trim]))
    if f == nil { kv.append(&out,"\n    wires = [") }
    for ref in live_room.actors {
        a := actor_at(ref)
        if !studio_device(a) { continue }
        for inlet in 0..=input_count(a) {
            current := route(live_room.actors,a,inlet)
            if current.source!=0 && current!=boards[a.port].authored_patch[inlet] {
                write_patch(&out,a,current,inlet)
            }
        }
    }
    kv.append(&out,"\n    ")
    if f == nil { kv.append(&out,"]\n") }
    kv.append(&out,string(data[last:]))
    if out.overflow { return false }
    doc.snapshot_bytes = out.used
    return true
}
