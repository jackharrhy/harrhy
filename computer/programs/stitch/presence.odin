package stitch

import "computer:canvas"
import "shared:studio"
import fe "computer:posix"
import "computer:draw"

// Sample gestures independently of redraw rate. Allow half a sample interval
// of arrival jitter before settling exactly at the authoritative point.
SAMPLE_US :: 1_000_000 / 30
BLEND_US :: SAMPLE_US + SAMPLE_US / 2
SETTLED_US :: BLEND_US + BLEND_US / 2
EXPIRE_US :: 5_000_000
REQUEST_FRAME :: 0x31464353 // SCF1
Presence :: struct {
    seat, tick, motion_tick: u32,
    from, to: [2]f32,
    motion: canvas.Change,
    offset, shown_offset: [2]f32,
    age: u32,
    visible, drawn: bool,
    screen: [2]f32,
}

location :: proc(c:canvas.Change) -> bool {
    if c.kind==canvas.ORIGIN || c.kind==canvas.NOTE { return true }
    if c.kind!=canvas.PROPERTY || (c.property!=PLACE && c.property!=MODULE_POS && c.property!=studio.LOCATION) { return false }
    pos:=point(c)
    return abs(pos.x)<=1e7 && abs(pos.y)<=1e7
}

pointer_position :: proc(p:Presence) -> [2]f32 {
    // Keep the initial speed. A quadratic tail reaches the last known
    // position at zero velocity if the next packet is late.
    if p.age>=SETTLED_US { return p.to }
    t:=f32(p.age)/BLEND_US
    remain:=1-t if t<=0.5 else 0.5*(1.5-t)*(1.5-t)
    delta:=p.offset if p.tick==p.motion_tick else p.from-p.to
    return p.to+delta*remain
}

advance_presence :: proc(r:draw.Ring,dt:u32) -> fe.Error {
    shared.elapsed+=min(dt,SAMPLE_US)
    animate:=false
    for &p in shared.peers[:shared.peer_count] {
        if !p.visible { continue }
        if p.age<SETTLED_US { dirty=true }
        p.age+=min(dt,EXPIRE_US)
        if p.age>=EXPIRE_US { p.visible,dirty=false,true }
        if p.age<SETTLED_US && (p.from!=p.to || p.tick==p.motion_tick && p.offset!=[2]f32{}) { animate=true }
        p.shown_offset={}
        if p.visible && p.tick==p.motion_tick { p.shown_offset=pointer_position(p)-p.to }
    }
    if animate {
        event:=[3]u32le{REQUEST_FRAME,u32le(shared.board),0}
        bytes:=transmute([size_of(event)]byte)event
        draw.submit(r,.World_Event,bytes[:]) or_return
    }
    return .None
}

// Cursor and placement arrive in one gesture. Match by server-stamped
// author and tick, including when the receiver reads the rows in reverse.
// Only the view interpolates. The actual document always has the latest value.
observe_peer :: proc(row:canvas.Entry,old:canvas.Change) {
    c:=row.change
    if row.author==u32le(shared.seat) || row.author==0 || (c.kind!=canvas.CURSOR && !location(c)) { return }
    i:=0
    for i<shared.peer_count && shared.peers[i].seat!=u32(row.author) { i+=1 }
    if i==shared.peer_count {
        if !extend(&shared.peers,max(i+1,2*i)) { return }
        shared.peers[i]={seat=u32(row.author)}
        shared.peer_count+=1
    }
    p:=&shared.peers[i]
    if c.kind==canvas.CURSOR {
        p.from=pointer_position(p^)
        p.to=point(c)
        if !p.visible || p.age>3*SAMPLE_US { p.from=p.to }
        p.tick,p.age,p.visible=u32(row.tick),0,true
    } else {
        // Start from the last displayed node, never the old mouse location.
        // The pointer may have travelled across the screen before pressing.
        p.offset={}
        if canvas.same_field(old,c) && location(old) {
            p.offset=point(old)-point(c)
            if p.motion==old { p.offset+=p.shown_offset }
        } else if c.kind==canvas.PROPERTY && c.property==MODULE_POS && u32(c.node)<len(score.pos) {
            // Built-in modules have a visible default placement before their first edit.
            p.offset=score.pos[c.node]-point(c)
        }
        p.motion,p.motion_tick=c,u32(row.tick)
    }
}

display_position :: proc(c:canvas.Change) -> [2]f32 {
    pos:=point(c)
    if shared.board==0 { return pos }
    for p in shared.peers[:shared.peer_count] {
        if p.visible && p.tick==p.motion_tick && p.motion==c && p.age<SETTLED_US &&
           !held(c) && !local_target(c) {
            return pos+p.shown_offset
        }
    }
    return pos
}

display_node :: proc(id,key:u32,pos:[2]f32) -> [2]f32 {
    return display_position({u32le(shared.board),canvas.PROPERTY,u32le(id),u32le(key),transmute(u32le)pos.x,transmute(u32le)pos.y})
}

display_pane :: proc(port:u32,pos:[2]f32) -> [2]f32 {
    if port>=u32(len(shared.panes)) { return pos }
    return display_position({u32le(shared.board),canvas.ORIGIN,u32le(shared.panes[port].id),0,transmute(u32le)pos.x,transmute(u32le)pos.y})
}

note_location :: proc(n:Note) -> canvas.Change {
    return {u32le(shared.board),canvas.NOTE,u32le(n.creator),u32le(n.serial),transmute(u32le)n.wx,transmute(u32le)n.wy}
}

send_presence :: proc(force:bool) -> bool {
    if !force && (shared.elapsed<SAMPLE_US || mouse_y<=topbar_h()) { return true }
    pos:=[2]f32{mouse_x/cam_zoom+cam_x,(mouse_y-topbar_h())/cam_zoom+cam_y}
    if !force && shared.pointer==pos { return true }
    shared.pointer=pos
    return append_change({u32le(shared.board),canvas.CURSOR,0,0,transmute(u32le)pos.x,transmute(u32le)pos.y})
}
