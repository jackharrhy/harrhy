package stitch

import documents "shared:documents"
import "computer:canvas"
import fe "computer:posix"
import "computer:draw"

// Keep confirmed rows intact. Only replaceable fields go through this path.
// Creation, deletion, connections and physical actions remain ordered events.
preview_change :: proc(c,base:canvas.Change) -> bool {
    i:=documents.find_prediction(shared.moves[:shared.moving],c)
    if i<0 {
        i=shared.moving
        // Reconciliation retires entries without shrinking the arena. Grow
        // only when the simultaneous predictions exhaust the reusable slots.
        if i>=len(shared.moves) && !extend(&shared.moves,max(i+1,2*len(shared.moves))) { return false }
        shared.moves[i]={base=base}
        shared.moving+=1
    }
    track_edit(c,base)
    documents.predict(&shared.moves[i],c)
    return true
}

reconcile :: proc() {
    keep:=0
    for p in shared.moves[:shared.moving] {
        if !field_exists(p.target) { continue }
        if documents.pending(p,shared.ack) || held(p.target) {
            shared.moves[keep]=p
            keep+=1
            // A structural rebuild may have reloaded the confirmed position.
            if p.target.kind==canvas.PROPERTY { _=receive_control(p.target) }
        } else if p.base!=p.target {
            // Another writer won, or the authority refused our proposal.
            forget_field(p.target)
            apply_preview(p.base)
        }
    }
    shared.moving=keep
}

flush_predictions :: proc() -> bool {
    paired:=false
    for &p in shared.moves[:shared.moving] {
        // If a player holds still until the last acknowledgment, the release
        // may have no motion delta. Submit that final position once.
        if !p.unsent && !documents.pending(p,shared.ack) && !held(p.target) { p.unsent=true }
        if !p.unsent { continue }
        // Send the first change and release immediately. Only coalesce
        // intermediate values, starting the interval at the first send.
        if held(p.target) {
            if p.serial==0 { shared.elapsed=SAMPLE_US }
            else if shared.elapsed<SAMPLE_US { continue }
        }
        if location(p.target) && canvas.same_field(shared.history.active.after,p.target) { paired=true }
        if !append_change(p.target) { return false }
        p.serial=shared.serial+1
        p.unsent=false
    }
    if !send_presence(paired) || !finish_gesture() { return false }
    shared.elapsed%=SAMPLE_US
    return true
}

// Test-only display instrumentation enabled by the native fixture mount.
// Measure the same hit rectangles produced by node_card in this draw.
trace_cards :: proc(r:draw.Ring) -> fe.Error {
    local:=[10]u32le{0x31544353,u32le(shared.seat),28,max(u32le),transmute(u32le)mouse_x,transmute(u32le)mouse_y,
        u32le(shared.history.at),u32le(shared.history.count),u32le(shared.elapsed),u32le(tick_count)}
    record:=transmute([size_of(local)]byte)local
    draw.submit(r,.World_Event,record[:]) or_return
    for p in shared.peers[:shared.peer_count] {
        if !p.drawn { continue }
        event:=[10]u32le{0x31544353,u32le(p.seat),28,0,transmute(u32le)p.screen.x,transmute(u32le)p.screen.y,
            u32le(p.tick),u32le(p.motion_tick),u32le(p.motion.node),u32le(p.age)}
        bytes:=transmute([size_of(event)]byte)event
        draw.submit(r,.World_Event,bytes[:]) or_return
    }
    for h in hits[:hit_count] {
        if h.kind!=HIT_FIELD_TITLE && h.kind!=HIT_TRACK && h.kind!=HIT_WIN_TITLE &&
           h.kind!=HIT_WIN_CONTENT && h.kind!=HIT_ROOM_AUDIO && h.kind!=HIT_ROOM_CUT &&
           h.kind!=HIT_APPS_BTN && h.kind!=HIT_RIO_ACT && h.kind!=HIT_PIN_IN &&
           h.kind!=HIT_PIN_OUT && h.kind!=HIT_GROUP && h.kind!=HIT_FIT_BTN && h.kind!=HIT_WIRE_DEL {continue}
        id:=h.a
        if h.kind==HIT_FIELD_TITLE { id=doc.nodes[h.a].id }
        event:=[10]u32le{0x31544353,u32le(id),28,u32le(h.kind),transmute(u32le)h.x0,transmute(u32le)h.y0,
            transmute(u32le)h.x1,transmute(u32le)h.y1,u32le(shared.moving),u32le(shared.ack)}
        if h.kind!=HIT_FIELD_TITLE && h.kind!=HIT_TRACK {
            event[8]=u32le(h.b)
            if h.a<u32(len(shared.panes)) {event[9]=u32le(shared.panes[h.a].id)}
        }
        bytes:=transmute([size_of(event)]byte)event
        draw.submit(r,.World_Event,bytes[:]) or_return
    }
    return .None
}
