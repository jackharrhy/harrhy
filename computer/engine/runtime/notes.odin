package simulation

import fe "computer:posix"
import "computer:actions"

review: struct {
    walking, composing, pending, failed, suppress: bool,
    looking: b32,
    tag, caret: u32,
    text: [956]byte,
    record: [1024]byte,
    saved: int,
}

note_toggle :: proc() {
    if !replication.journal { toggle_console(); return }
    drawer.open,drawer.dirty=!drawer.open,true
    session.looking=false
}

note_input :: proc(e: ^Input_Event, rx: [^]byte) -> bool {
    r := &review
    key,down := e.u[0],e.tag == .Key && e.u[1]==1
    if !r.composing {
        if !down || drawer.open || session.using_screen { return false }
        if key==actions.Use_Key && e.u[2]&1!=0 {
            if session.editing { toggle_editor(false); r.walking=false }
            else { r.walking = !r.walking }
            return true
        }
        if !replication.journal && e.u[2]&10!=0 && key==actions.Undo_Key { doc_undo(e.u[2]&1!=0); return true }
        if r.walking && !session.editing && key>=79 && key<=82 {
            if !replication.journal { world_edit(key | ((e.u[2]&1)<<8) | ((e.u[2]&4)<<7),0) }
            return true
        }
        if key!=actions.Note_Key && !(key==40 && e.u[2]&1!=0) { return false }
        cam,_ := camera_pose(&live_room)
        ray := facing(cam.yaw)*sine(cam.pitch+HALF_PI)+Vec{0,sine(cam.pitch),0}
        w := frame_world()
        hit: Hit
        p := cam.pos+ray*5
        if trace(&w.scene,cam.pos,ray*cam.far_z,&hit) { p=hit.p }
        r.record = {}
        copy(r.record[:32],string(room_name(room)))
        values := [8]f32{p.x,p.y,p.z,cam.pos.x,cam.pos.y,cam.pos.z,cam.yaw,cam.pitch}
        for x,i in values {
            bytes := transmute([4]byte)f32le(x)
            copy(r.record[32+i*4:],bytes[:])
        }
        r.composing,r.suppress,r.looking,r.failed=true,key==actions.Note_Key,session.looking,false
        note_toggle()
        return true
    }
    if r.pending { return true }
    if r.suppress && e.tag==.Text {
        r.suppress=false
        t:=string(rx[e.off:e.off+e.len])
        if t=="n" || t=="N" { return true }
    }
    if e.tag==.Key { r.suppress=false }
    drawer.dirty=true
    if down {
        switch key {
        case 41: end_note()
        case 43: r.tag=(r.tag+1)%4
        case 40,88: r.pending=r.text[0]!=0
        }
    }
    replace:b32
    if r.composing && (e.tag==.Text || (e.tag==.Key && e.u[1]!=0)) { edit_line(r.text[:],&r.caret,e,rx,&replace) }
    return true
}

end_note :: proc() {
    review.composing,review.text,review.caret=false,{},0
    note_toggle()
    session.looking=review.looking
}

submit_note :: proc(h: fe.Host) {
    r:=&review
    if !r.pending { return }
    r.pending=false
    r.record[68]=byte(r.tag)
    n:=copy(r.record[69:],line_text(r.text[:]))
    r.failed=fe.append_record(h,r.record[:69+n])==0
    if !r.failed { end_note(); r.saved=120 }
}
