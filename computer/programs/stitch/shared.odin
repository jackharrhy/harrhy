package stitch

import "programs:tracker"


import "computer:canvas"
import documents "shared:documents"
import "computer:draw"
import fe "computer:posix"
import v "computer:vector"

// A Canvas owns the document. Camera, hover, drag capture, text focus,
// clipboard and application execution belong to this display.
// Saved Canvas content lives here. A tool edits the ordinary data model.
// Player state, selection, file handles and other process state stay private.
Canvas_Patch :: tracker.Canvas_Patch

Canvas_Session :: struct {
    patch: Canvas_Patch,
    playing: bool,
    material: Shared_Material,
    out: []byte,
    used: int,
    moves: []documents.Prediction,
    moving: int,
    serial,ack: u32,
    tracing: bool,
    panes: []Pane_Record,
    panels: []Panel_Control,
    bindings:[]Field_View,
    field_revision:u32,
    reports,asset: []byte,
    sequence:u32,
    receiving:bool,
    next_note: u32,
    board, seat, last: u32,
    pointer_socket:u32,
    refresh, full: bool,
    bytes: []byte,
    rows: []canvas.Entry,
    pending_wire: []bool,
    binding: bool,
    count: int,
    pointer: [2]f32,
    elapsed, frame_us, audio_fraction: u32,
    peers:[]Presence,
    peer_count:int,
    history:History,
    previous: []Note,
}
shared: Canvas_Session

share :: proc(r: draw.Ring, kind,node,property,x,y:u32) -> bool {
    return append_change({u32le(shared.board),u32le(kind),u32le(node),u32le(property),u32le(x),u32le(y)})
}

append_change :: proc(c:canvas.Change) -> bool {
    at:=16+shared.used
    if at+size_of(canvas.Change)>len(shared.out) && !extend(&shared.out,2*(at+size_of(canvas.Change))) { return false }
    bytes:=transmute([size_of(canvas.Change)]byte)c
    shared.used+=copy(shared.out[at:],bytes[:])
    return true
}

point :: proc(c:canvas.Change) -> [2]f32 {
    return {transmute(f32)u32(c.x),transmute(f32)u32(c.y)}
}

MAX_NOTE_TEXT :: canvas.TEXT_CHUNKS*8

// Local storage order is independent of creation order on another screen.
apply_change :: proc(c:canvas.Change) {
    if c.kind==canvas.CURSOR { return }
    if !canvas.note_op(c.kind) && c.kind!=canvas.CONTENT {
        apply_field(c)
        return
    }
    creator,serial:=u32(c.node),u32(c.property)
    if c.kind==canvas.CONTENT { serial/=canvas.TEXT_CHUNKS }
    if creator==shared.seat { shared.next_note=max(shared.next_note,serial+1) }
    index:=-1
    for &n,i in notes {
        if n.used && n.creator==creator && n.serial==serial { index=i; break }
    }
    if index<0 {
        if c.kind!=canvas.NOTE { return }
        index=free_note()
        if index<0 { return }
        notes[index]={used=true,creator=creator,serial=serial,ww=260,wh=112}
    }
    n:=&notes[index]
    switch c.kind {
    case canvas.DELETE_NOTE:
        n^={}
        if edit_note_idx==index { edit_note_idx= -1 }
        if cap_kind==CAP_NOTE_DRAG && cap_target==u32(index) { cap_kind=CAP_NONE }
    case canvas.NOTE:
        p:=point(c)
        n.wx,n.wy=p.x,p.y
    case canvas.CONTENT:
        text:=transmute([8]byte)([2]u32le{c.x,c.y})
        for ch in text { if ch!=0 && (ch<32 || ch>126) { return } }
        copy(n.text[(u32(c.property)%canvas.TEXT_CHUNKS)*8:],text[:])
        n.len=0
        for n.len+1<MAX_NOTE_TEXT && n.text[n.len]!=0 { n.len+=1 }
    }
    shared.previous[index]=n^
}

read_canvas :: proc(h:fe.Host) {
    if !shared.refresh { return }
    // Do not accept the snapshot until its template can resolve every
    // installed application. Subsequent journal rows refer to those panes.
    if shared.board==0 && catalog_expected>catalog_count { return }
    shared.refresh=false
    if shared.board==0 {
        _,err:=fe.file_size(h,"mnt/canvas.trace")
        shared.tracing=err==.None
    }
    ack:[4]byte
    if b,e:=fe.read_file(h,"mnt/canvas.ack",ack[:]); e==.None && len(b)==4 { shared.ack=word(b,0) }
    // A projection can miss intermediate refreshes while it is paused.
    // Only consume a patch based on our last applied tick, otherwise read
    // the retained image once to resynchronize.
    if shared.board!=0 {
        if size,issue:=fe.file_size(h,"mnt/canvas.patch"); issue==.None &&
           size>=size_of(canvas.View)+4 && extend(&shared.bytes,int(size)*2) {
            if data,e:=fe.read_file(h,"mnt/canvas.patch",shared.bytes[:size]); e==.None &&
               word(data,size_of(canvas.View))==shared.last && consume_canvas(data,true) { return }
        }
    }
    n,err:=fe.file_size(h,"mnt/canvas")
    if err!=.None || n<size_of(canvas.View) || !extend(&shared.bytes,int(n)*2) { return }
    data,e:=fe.read_file(h,"mnt/canvas",shared.bytes[:n])
    if e==.None { _=consume_canvas(data,false) }
}

consume_canvas :: proc(data:[]byte,patch:bool) -> bool {
    old_count:=rack.n
    shared.receiving=true
    defer {shared.receiving=false}
    if len(data)<size_of(canvas.View)+(4 if patch else 0) {return false}
    head:[size_of(canvas.View)]byte
    copy(head[:],data)
    header:=transmute(canvas.View)head
    if header.tag!=(canvas.PATCH if patch else canvas.VIEW) || header.board==0 || header.viewer==0 { return false }
    body:=data[len(head):]
    if patch { body=body[4:] }
    count_io:=int(header.sockets)
    if count_io<0 || count_io>len(body)/size_of(canvas.Socket) || !extend(&world_io,count_io) {return false}
    if u32(header.pointer_socket)>u32(count_io) {return false}
    shared.pointer_socket=u32(header.pointer_socket)
    world_count=count_io
    for &s,i in world_io[:world_count] {s=canvas.socket_at(body,i)}
    body=body[count_io*size_of(canvas.Socket):]
    if shared.board==0 {
        enter_hosted()
        shared.board,shared.seat=u32(header.board),u32(header.viewer)
        boot_spawned=true
        project.origin=1900
        select_view(VIEW_CANVAS)
        notes,edit_note_idx={},-1
        nbytes:=0
        for nbytes<len(header.project) && header.project[nbytes]!=0 { nbytes+=1 }
        name:=string(header.project[:nbytes])
        if name=="music" {open_music()}
        for preset in rack_presets {
            if len(preset.route)==len("/canvas/")+len(name) && preset.route[len("/canvas/"):]==name {
                rack,rack_requested=preset.plan,true
                start_rack()
                if rack_loaded {
                    seed_project()
                    if world_count>0 {fit_canvas_camera()}
                    for w in wins {if w.used {project.origin=max(project.origin,w.cx+w.cw+1800)}}
                }
                break
            }
        }
        score.card=2
        shared.patch=score.patch
    }
    if shared.board!=u32(header.board) || shared.seat!=u32(header.viewer) { return false }
    shared.full=header.occupied!=0
    stride:=size_of(canvas.Entry)+(4 if patch else 0)
    if len(body)%stride!=0 { return false }
    count:=len(body)/stride
    for j in 0..<count {
        row:=body[j*stride:][:stride]
        i:=j
        if patch {
            index:=word(row,0)
            if index>u32(shared.count) { return false }
            i=int(index)
            row=row[4:]
        }
        if i>=len(shared.rows) && !extend(&shared.rows,max(2*(i+1),count)) { return false }
        if i>=len(shared.pending_wire) && !extend(&shared.pending_wire,len(shared.rows)) { return false }
        raw:[size_of(canvas.Entry)]byte
        copy(raw[:],row)
        entry:=transmute(canvas.Entry)raw
        if entry.change.board!=header.board || !canvas.valid(entry.change) { return false }
        if i>=shared.count || shared.rows[i]!=entry {
            if patch || shared.last!=0 {
                old:=shared.rows[i].change if i<shared.count else canvas.Change{}
                observe_peer(entry,old)
            }
            if patch && entry.change.kind==canvas.FIELD {shared.field_revision+=1}
            shared.rows[i]=entry
            if entry.author!=u32le(shared.seat) && entry.change.kind!=canvas.CURSOR && shared.history.count>0 {
                forget_field(entry.change)
            }
            shared.pending_wire[i]=entry.change.kind==canvas.WIRE
            if shared.pending_wire[i] { shared.binding=true }
            // The private undo buffer holds whole graphs. Never replay it
            // over another author's changes.
            if entry.change.kind==canvas.PROPERTY && u32(entry.change.property)&0xff000000==MATERIAL_KEY &&
               u32(entry.author)!=shared.seat {
                doc.before,doc.after=0,0
            }
            k:=documents.find_prediction(shared.moves[:shared.moving],entry.change)
            if k>=0 && entry.change.kind!=canvas.DELETE_NOTE {
                shared.moves[k].base=entry.change
            } else if !patch || i>=shared.count || !receive_control(entry.change) { apply_change(entry.change) }
            shared.count=max(shared.count,i+1)
        }
    }
    if !patch { shared.count=count; shared.field_revision+=1 }
    if shared.material.incoming { receive_material() }
    if rack.n>old_count {fit_canvas_camera()}
    reconcile()
    shared.last=u32(header.tick)
    dirty=true
    return true
}

publish_canvas :: proc(r:draw.Ring) -> fe.Error {
    if shared.board==0 { return .None }
    for &n,i in notes {
        old:=&shared.previous[i]
        if n.used!=old.used || n.wx!=old.wx || n.wy!=old.wy {
            if !n.used {
                if !share(r,canvas.DELETE_NOTE,old.creator,old.serial,0,0) { return .Overflow }
            } else if old.used && n.creator==old.creator && n.serial==old.serial {
                if !preview_change(note_location(n),note_location(old^)) { return .Overflow }
            } else if !share(r,canvas.NOTE,n.creator,n.serial,transmute(u32)n.wx,transmute(u32)n.wy) { return .Overflow }
        }
        if n.used && (n.len!=old.len || n.text!=old.text) {
            for j in 0..<MAX_NOTE_TEXT/8 {
                text,prev:[8]byte
                for k in 0..<8 {
                    at:=j*8+k
                    if u32(at)<n.len { text[k]=n.text[at] }
                    if u32(at)<old.len { prev[k]=old.text[at] }
                }
                if text!=prev {
                    v:=transmute([2]u32le)text
                    // A prior chunk can arrive while the next character is
                    // already on screen. Reconcile by receipt like a drag.
                    next:=canvas.Change{u32le(shared.board),canvas.CONTENT,u32le(n.creator),
                                       u32le(n.serial*canvas.TEXT_CHUNKS+u32(j)),v.x,v.y}
                    base:=next
                    prior:=transmute([2]u32le)prev
                    base.x,base.y=prior.x,prior.y
                    if !preview_change(next,base) { return .Overflow }
                }
            }
        }
        old^=n
    }
    publish_layout(r) or_return
    publish_patch(r) or_return
    if !flush_predictions() { return .Overflow }
    if shared.used==0 { return .None }
    // A single gesture has one ordering point, even for a multi-cell edit.
    shared.serial+=1
    put(shared.out,0,canvas.PROPOSE)
    put(shared.out,4,shared.board)
    put(shared.out,8,u32(shared.used)+4)
    put(shared.out,12,shared.serial)
    draw.submit(r,.World_Event,shared.out[:16+shared.used]) or_return
    shared.used=0
    return .None
}

seat_colour :: proc(seat:u32) -> u32 {
    colours:=[5]u32{0xff73ceff,0xffe9b78b,0xffaddeb2,0xffa1a1fc,0xfff6a4dd}
    return colours[(seat-1)%5]
}

draw_peers :: proc(b:v.Canvas,t:^v.Theme) {
    for &peer in shared.peers[:shared.peer_count] {
        peer.drawn=false
        if !peer.visible { continue }
        p:=(pointer_position(peer)-[2]f32{cam_x,cam_y})*cam_zoom
        p.y+=topbar_h()
        c:=seat_colour(peer.seat)
        if p.x<0 || p.x>f32(vp_w) || p.y<topbar_h() || p.y>f32(vp_h) { continue }
        peer.drawn,peer.screen=true,p
        v.rect(b,p.x,p.y,3,13,c)
        v.rect(b,p.x,p.y,13,3,c)
        v.rect(b,p.x+8,p.y+8,58,18,c)
        text_run(b,.Mono_Bold,11,p.x+13,p.y+21,"P",0xff19181a)
        digits(b,p.x+23,p.y+21,int(peer.seat),0xff19181a,1)
    }
}

draw_shared_bar :: proc(b:v.Canvas,t:^v.Theme,width,y:f32) {
    ink:=seat_colour(shared.seat)
    text_run(b,.Bold,12,42,y+14,"Shared",t.ink_primary)
    text_run(b,.Mono_Bold,11,107,y+14,"P",ink)
    digits(b,117,y+14,int(shared.seat),ink,1)
    text_run(b,.UI,11,160,y+14,"Esc to step away",t.ink_muted)
    if !editing() {
        for name,i in ([2]string{"Undo","Redo"}) {
            x:=width-255+60*f32(i)
            history_ink:=t.ink_primary if history_available(i==1) else t.ink_muted
            button(b,x,y,54,20,t.bg_control,t.border_subtle,history_ink,.UI,name,11,HIT_HISTORY,u32(i))
        }
    }
    button(b,width-133,y,70,20,t.bg_control,t.border_subtle,t.ink_primary,.UI,"+ Note",11,HIT_ADD_NOTE_BTN)
    button(b,width-56,y,46,20,t.bg_control,t.border_subtle,t.ink_primary,.UI,"Fit",11,HIT_FIT_BTN)
}

world_io:[]canvas.Socket
world_count:int

world_terminal :: proc(p:u32) -> int {
    if shared.board==0 || p>=u32(len(wins)) {return -1}
    name:=wins[p].terminal
    if name!="" {
        for &s,i in world_io[:world_count] {
            if canvas.socket_name(&s)==name {return i}
        }
    }
    return -1
}

world_socket :: proc(p:u32) -> ^canvas.Socket {
    i:=world_terminal(p)
    if i<0 {return nil}
    return &world_io[i]
}
