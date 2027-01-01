package stitch

import "shared:studio"

import "computer:canvas"
import documents "shared:documents"

// A gesture is local history for one keyed field. Intermediate packets
// and other authors' changes never create undo entries on this display.
Gesture :: struct { before, after: canvas.Change, gesture,epoch:u32 }
History :: struct {
    active: Gesture,
    entries: []Gesture,
    at, count: int,
}

capture_field :: proc() -> canvas.Change {
    board:=shared.board
    switch cap_kind {
    case CAP_WIN_DRAG,CAP_WIN_RESIZE:
        if cap_target<u32(len(shared.panes)) {
            kind:=u32(canvas.ORIGIN) if cap_kind==CAP_WIN_DRAG else u32(canvas.BOUNDS)
            return {board=u32le(board),kind=u32le(kind),node=u32le(shared.panes[cap_target].id)}
        }
    case CAP_NOTE_DRAG:
        if cap_target<u32(len(notes)) { return note_location(notes[cap_target]) }
    case CAP_TRACK:
        if drag.i>=EXTRA { return documents.property(board,extra(drag.i).id,studio.LOCATION,0) }
        return documents.property(board,u32(drag.i),MODULE_POS,0)
    case CAP_FADER:
        if drag.i>=EXTRA { return documents.property(board,extra(drag.i).id,studio.AMOUNT,0) }
        switch drag.i {
        case 5: return documents.property(board,0,CUTOFF,0)
        case 6: return documents.property(board,0,FEEDBACK,0)
        case studio.LIGHT: return documents.property(board,0,studio.LEVEL_TRIM,0)
        case 7: return documents.property(board,0,GAIN,0)
        case: return documents.property(board,u32(drag.i-1),LEVEL,0)
        }
    case CAP_FIELD,CAP_SLIDER:
        if drag.i>0 && drag.i<doc.n {
            return documents.property(board,doc.nodes[drag.i].id,cap_kind==CAP_FIELD ? PLACE : CONTROL,0)
        }
    }
    return {}
}

held :: proc(c:canvas.Change) -> bool {
    return canvas.same_field(c,capture_field())
}

local_target :: proc(c:canvas.Change) -> bool {
    return documents.find_prediction(shared.moves[:shared.moving],c)>=0
}

track_edit :: proc(c,base:canvas.Change) {
    g:=&shared.history.active
    if !canvas.same_field(g.after,c) { return }
    if g.before.kind==0 { g.before=base }
    g.after=c
}

finish_gesture :: proc() -> bool {
    h:=&shared.history
    g:=h.active
    if g.after.kind==0 || held(g.after) { return true }
    if g.before.kind!=0 && g.before!=g.after {
        if !extend(&h.entries,max(2*h.at,h.at+1)) { return false }
        h.entries[h.at]=g
        h.at+=1
        h.count=h.at
    }
    h.active={}
    return true
}

field_exists :: proc(c:canvas.Change) -> bool {
    if c.kind==canvas.PROPERTY && (c.property==PLACE || c.property==CONTROL) {
        return doc.n>=2 && find_node(doc.nodes[:doc.n],u32(c.node))!=0
    }
    if c.kind==canvas.CELL_EDIT {
        at:=pane_at(u32(c.node))
        if at>=u32(len(shared.panels)) {return false}
        panel:=&shared.panels[at]
        return panel.generation==c.x
    }
    if c.kind==canvas.FIELD {
        at:=pane_at(u32(c.node))
        return at!=NO_WINDOW && shared.panes[at].app==u32(c.x)
    }
    if c.kind==canvas.PANEL || c.kind==canvas.ORIGIN || c.kind==canvas.BOUNDS { return pane_at(u32(c.node))!=NO_WINDOW }
    if c.kind==canvas.CONTENT {
        note:=c
        note.kind=canvas.NOTE
        note.property/=canvas.TEXT_CHUNKS
        return field_exists(note)
    }
    if c.kind==canvas.NOTE {
        for n in notes { if n.used && canvas.same_field(c,note_location(n)) { return true } }
        return false
    }
    return true
}

// Once another player owns a field, an inverse for our old version
// cannot safely be used. Keep every unrelated undo and redo.
forget_field :: proc(c:canvas.Change) {
    h:=&shared.history
    keep,at:=0,0
    for g,i in h.entries[:h.count] {
        if canvas.same_field(g.after,c) { continue }
        if keep!=i { h.entries[keep]=g }
        keep+=1
        if i<h.at { at+=1 }
    }
    h.count,h.at=keep,at
}

apply_preview :: proc(c:canvas.Change) {
    if c.kind==canvas.FIELD && field_exists(c) {
        deliver_control(&wins[pane_at(u32(c.node))],c)
        for &v in shared.bindings {if canvas.same_field(v.delivered,c) {v.delivered=c}}
    } else if !receive_control(c) { apply_change(c) }
    dirty=true
}

history_available :: proc(redo:bool) -> bool {
    h:=&shared.history
    return h.at<h.count if redo else h.at>0
}

history_action :: proc(redo:bool) {
    if cap_kind!=CAP_NONE { return }
    h:=&shared.history
    g:Gesture
    for {
        i:=h.at if redo else h.at-1
        if i<0 || i>=h.count { return }
        g=h.entries[i]
        if field_exists(g.after) { break }
        forget_field(g.after)
    }
    // A pad can author both axes in a single pointer gesture.
    for {
        target,base:=g.before,g.after
        if redo { target,base=base,target }
        if target.kind==canvas.CELL_EDIT {
            // Submitted inverses compare the current byte at the authority.
            // A collaborator's edit to the same field always wins over undo.
            if !append_change(target) { full_notice(); return }
        } else {
            if !preview_change(target,base) { full_notice(); return }
            apply_preview(target)
        }
        h.at+=redo ? 1 : -1
        if g.after.kind!=canvas.FIELD && g.after.kind!=canvas.CELL_EDIT || !history_available(redo) {return}
        next:=h.entries[h.at if redo else h.at-1]
        if next.epoch!=g.epoch || next.gesture!=g.gesture || next.after.node!=g.after.node ||
           next.after.kind!=g.after.kind || !field_exists(next.after) {return}
        g=next
    }
}
