package stitch

import "shared:studio"

import "computer:audio"
import "computer:canvas"
import "computer:draw"
import fe "computer:posix"

// A pane's document identity follows its content. Ports, handles and epochs
// may differ across displays. Only the isolated local catalogue can launch.
Pane_Record :: struct {
    id, app: u32,
    pos, size:[2]f32,
}

app_key :: proc(app:u32) -> u32 {
    key:=u32(2166136261)
    for b in transmute([]byte)catalog_id(app) { key=(key~u32(b))*16777619 }
    return key
}

pane_at :: proc(id:u32) -> u32 {
    for &p,i in shared.panes { if p.id==id { return u32(i) } }
    return NO_WINDOW
}

new_pane_id :: proc() -> u32 {
    for {
        shared.sequence+=1
        k:=shared.seat*0x9e3779b9+shared.sequence
        if k==0 || pane_at(k)!=NO_WINDOW { continue }
        taken:=false
        for entry in shared.rows[:shared.count] {
            if entry.change.kind==canvas.PANE && u32(entry.change.node)==k { taken=true; break }
        }
        if !taken { return k }
    }
}

apply_pane :: proc(c:canvas.Change) {
    id:=u32(c.node)
    port:=pane_at(id)
    if c.kind==canvas.PANE {
        if c.y==0 {
            if port!=NO_WINDOW { close_window(port); shared.panes[port]={} }
            return
        }
        if port!=NO_WINDOW { return }
        for _,i in catalog[:catalog_count] {
            a:=u32(i)
            if app_key(a)!=u32(c.x) || catalog_id(a)=="world" { continue }
            p:=find_free_port()
            if p>=u32(len(wins)) || !extend(&shared.panes,len(wins)) { return }
            focus:=focused_port
            spawn_window_at(p,a)
            focused_port=focus
            sync_audio_focus()
            w:=&wins[p]
            if w.used { shared.panes[p]={id,u32(c.x),{w.cx,w.cy},{w.cw,w.ch}} }
            return
        }
        return
    }
    if port==NO_WINDOW { return }
    w:=&wins[port]
    if c.kind==canvas.ORIGIN {
        shared.panes[port].pos=point(c)
        w.cx,w.cy=point(c).x,point(c).y
    } else {
        shared.panes[port].size=point(c)
        w.cw,w.ch=point(c).x,point(c).y
    }
}

apply_field :: proc(c:canvas.Change) {
    i:=u32(c.node)
    switch c.kind {
    case canvas.ASSET:
        if at:=pane_at(i);at!=NO_WINDOW && extend(&shared.panels,len(wins)) {
            shared.panels[at].restore=true
        }
    case canvas.PANEL:
        if at:=pane_at(i);at!=NO_WINDOW && extend(&shared.panels,len(wins)) && u32(c.property)==shared.panes[at].app {
            shared.panels[at].target=c
        }
    case canvas.PANE,canvas.ORIGIN,canvas.BOUNDS:
        apply_pane(c)
    case canvas.WIRE,canvas.UNWIRE:
        if c.kind==canvas.UNWIRE {
            for w,j in wires[:wire_count] {
                if link_match(c,w) { wire_del_idx(u32(j)); break }
            }
        }
    case canvas.VISIBLE:
        if c.x!=0 && !score.visible { open_music(); shared.patch=score.patch }
    case canvas.POSITION:
        if i<len(score.pos) { score.pos[i]=point(c); shared.patch.pos[i]=score.pos[i] }
    case canvas.PROPERTY:
        if studio.unit_key(u32(c.property)) {
            if !studio.edit(&network,i,u32(c.property),u32(c.x),u32(c.y),patch_memory) { full_notice() }
            return
        }
        switch u32(c.property)&0xff000000 {
        case AUDIO_KEY: receive_audio(c)
        case studio.PATCH_KEY:
            _=studio.set(&score.route,u32(c.property),u32(c.x))
            _=studio.set(&shared.patch.route,u32(c.property),u32(c.x))
        case MATERIAL_KEY: shared.material.incoming=true
        }
    case canvas.PARAMETER:
        // Read older SCD1 compositions. New edits always use semantic properties.
        offset:=u32(c.property)
        if i!=0 || offset>=size_of(score.live) { return }
        candidate:=score.live
        (cast([^]byte)&candidate)[offset]=u8(c.x)
        if audio.valid(candidate) {
            score.live=candidate
            (cast([^]byte)&shared.patch.live)[offset]=u8(c.x)
        }
    case canvas.TRANSPORT:
        score.running=c.x!=0
        shared.playing=score.running
        if !score.running { synth_reset=true; score.player.row,score.player.peak=0,{} }
    }
}

link_match :: proc(c:canvas.Change,w:Wire) -> bool {
    return w.from_port<u32(len(shared.panes)) && w.to_port<u32(len(shared.panes)) &&
        shared.panes[w.from_port].id==u32(c.property) && shared.panes[w.to_port].id==u32(c.node) &&
        w.from_pin==u32(c.x) && w.to_pin==u32(c.y)
}

// Rebind document edges only when both local leases are ready.
restore_links :: proc() {
    shared.binding=false
    for entry,i in shared.rows[:shared.count] {
        if !shared.pending_wire[i] { continue }
        c:=entry.change
        a,b:=pane_at(u32(c.property)),pane_at(u32(c.node))
        if a==NO_WINDOW || b==NO_WINDOW { shared.pending_wire[i]=false; continue }
        if wins[a].state!=STITCH_PORT_LIVE || wins[b].state!=STITCH_PORT_LIVE {
            shared.binding=true
            continue
        }
        shared.pending_wire[i]=false
        connect_pins(a,b,u32(c.x),u32(c.y))
    }
}

place_pane :: proc(id,kind:u32,p,prev:[2]f32,fresh:bool) -> bool {
    c:=canvas.Change{u32le(shared.board),u32le(kind),u32le(id),0,transmute(u32le)p.x,transmute(u32le)p.y}
    if fresh { return append_change(c) }
    base:=c
    base.x,base.y=transmute(u32le)prev.x,transmute(u32le)prev.y
    return preview_change(c,base)
}

publish_layout :: proc(r:draw.Ring) -> fe.Error {
    if !extend(&shared.panes,len(wins)) { return .Overflow }
    for &w,i in wins {
        old:=&shared.panes[i]
        if old.id!=0 && (!w.used || app_key(w.app_idx)!=old.app) {
            if !share(r,canvas.PANE,old.id,0,old.app,0) { return .Overflow }
            old^={}
        }
        if !w.used || catalog_id(w.app_idx)=="world" { continue }
        fresh:=old.id==0
        if fresh {
            old.id,old.app=new_pane_id(),app_key(w.app_idx)
            if catalog_id(w.app_idx)=="finish" && pane_at(old.app)==NO_WINDOW { old.id=old.app }
            if !share(r,canvas.PANE,old.id,0,old.app,1) { return .Overflow }
        }
        pos,size:=[2]f32{w.cx,w.cy},[2]f32{w.cw,w.ch}
        if (fresh || old.pos!=pos) && !place_pane(old.id,canvas.ORIGIN,pos,old.pos,fresh) { return .Overflow }
        if (fresh || old.size!=size) && !place_pane(old.id,canvas.BOUNDS,size,old.size,fresh) { return .Overflow }
        old.pos,old.size=pos,size
    }
    if !extend(&shared.links,int(wire_count)+shared.linked) { return .Overflow }
    at:=shared.linked
    for w in wires[:wire_count] {
        dst,src:=shared.panes[w.to_port].id,shared.panes[w.from_port].id
        if dst==0 || src==0 { continue }
        link:=canvas.Change{u32le(shared.board),canvas.WIRE,u32le(dst),u32le(src),u32le(w.from_pin),u32le(w.to_pin)}
        known:=false
        for old in shared.links[:shared.linked] { if old==link { known=true; break } }
        if !known {
            for base in shared.defaults { if base==link { known=true; break } }
            for row in shared.rows[:shared.count] {
                if canvas.same_field(row.change,link) {known=row.change==link;break}
            }
            if !known && !share(r,canvas.WIRE,dst,src,w.from_pin,w.to_pin) { return .Overflow }
        }
        shared.links[at]=link
        at+=1
    }
    for old in shared.links[:shared.linked] {
        present:=false
        for cur in shared.links[shared.linked:at] { if cur==old { present=true; break } }
        if present { continue }
        for row in shared.rows[:shared.count] {
            if row.change.kind==canvas.UNWIRE && canvas.same_field(row.change,old) { present=true; break }
        }
        if !present && !share(r,canvas.UNWIRE,u32(old.node),u32(old.property),u32(old.x),u32(old.y)) { return .Overflow }
    }
    shared.linked=copy(shared.links,shared.links[shared.linked:at])
    return .None
}

