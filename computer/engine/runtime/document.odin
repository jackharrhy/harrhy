// The accepted source stays intact until both compilation and room loading
// succeed. The two text banks, history and parser arena live with the room.
package simulation

import cfg "direct:cart/config"

import "engine:history"
import "engine:mapedit"

import "engine:archive"
import "computer:vector/faceplate"
import fe "computer:posix"

Operation :: enum { Idle, Edit, Undo, Redo, Shape, Drag, Cancel }
Recall :: enum { None, Original, Saved }
Document :: struct {
    using text: mapedit.Source,
    snapshot_bytes, pool_end, used, target: u32,
    history: history.History,
    edit: mapedit.Brush_Edit,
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
    mark := arena.used
    for {
        if len(doc.pool)>0 {
            ok,overflow := mapedit.mount(&doc.text,data)
            if !overflow { return ok }
        }
        size := max(u64(len(data)),2*u64(len(doc.pool)),65536)
        if size>u64(max(u32)) { return false }
        arena.used = mark
        mem := cast([^]u8)room_memory(u32(size))
        if mem==nil { return false }
        doc.pool,doc.pool_end = mem[:int(size)],arena.used
    }
}

discard_draft :: proc() {
    if doc.edit.item == nil { parse_document(source()) }
}

stage :: proc(change: mapedit.Candidate, op: Operation = .Edit) -> bool {
    if change.used==0 { return false }
    next := doc.draft[:change.used]
    if change.end!=0 {
        a,b := int(change.begin),int(change.end)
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
    doc.edit = mapedit.brush_edit(&doc.text,next,doc.first,doc.stop)
    if doc.edit.item == nil && !parse_document(next) {
        discard_draft()
        notice("Invalid edit. Kept previous map.")
        return false
    }
    doc.approved, doc.pending, doc.target = false, op, change.id
    doc.used, doc.cursor = change.used, 0
    return true
}

doc_undo :: proc(redo: bool) -> bool {
    if busy() { return false }
    id, count, ok := history.replay_change(&doc.history, source(), doc.draft, redo)
    if !ok { notice("End of edit history."); return true }
    return stage({used=count,id=id}, redo ? .Redo : .Undo)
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
    if doc.edit.item != nil { mapedit.install_brush(&doc.text,&doc.edit) }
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
    return stage({used=u32(n),id=doc.selected})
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
Route :: mapedit.Route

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

restore_racks :: proc(actors: []Thing_Id) {
    for ref in actors {
        a:=actor_at(ref)
        if !rackable(a) { continue }
        b:=mapedit.find(doc.index,a.id)
        if b==nil || b.rack==nil { continue }
        a.bay,a.offset=b.rack[0],b.rack[1]
    }
}

// Save the last committed location of a held assembly. Never persist drag previews.
stage_patch :: proc() -> bool {
    doc.snapshot_bytes=0
    save:=mapedit.patch_begin(&doc.text)
    for &b in doc.index.brushes {
        if b.kind!="device" { continue }
        a:=patch_device(b.id)
        if a==nil { continue }
        bay,delta:=a.bay,a.offset
        if a.lifting { delta-=hand.shift }
        if a.lifting_bay { bay-=hand.shift }
        rack:=rackable(a)
        if length(delta)<0.0001 && (!rack || (b.rack==nil && length(bay)<0.0001)) { continue }
        if !mapedit.position(&doc.text,&save,&b,bay,delta,rack) { return false }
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
    if changed {
        for c in doc.index.connections {
            dst:=patch_device(c.to)
            if dst==nil || patch_device(c.from)==nil || c.inlet>u32(input_count(dst)) { continue }
            if route(live_room.actors,dst,int(c.inlet))==boards[dst.port].authored_patch[c.inlet] { continue }
            if !mapedit.disconnect(&doc.text,&save,c) { return false }
        }
        if !mapedit.patch_list(&doc.text,&save) { return false }
        for ref in live_room.actors {
            a:=actor_at(ref)
            if !studio_device(a) { continue }
            for inlet in 0..=input_count(a) {
                current:=route(live_room.actors,a,inlet)
                if current.source!=0 && current!=boards[a.port].authored_patch[inlet] {
                    mapedit.write_patch(&save,a.id,current,inlet,a.flags & archive.PANEL_SUM!=0)
                }
            }
        }
    }
    ok:bool
    doc.snapshot_bytes,ok=mapedit.patch_end(&doc.text,&save)
    return ok
}
