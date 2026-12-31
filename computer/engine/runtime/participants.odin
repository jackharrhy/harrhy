// Default controls and snapshot for projects that only need walking and shared
// editing. Simulation runs in connection order independently of the camera.
package simulation

import cfg "direct:cart/config"
import "computer:actions"
import "computer:draw"
import kv "computer:kv3"
import fe "computer:posix"

Participant :: struct {
    body: Body,
    home: Vec,
    yaw, pitch: f32,
    keys: [256]u8,
    buttons, cooldown: u32,
    brush: Coat_Brush,
    finish: Finish_Picker,
}

Party :: struct {
    count, viewer, sender, result: u32,
    tick: u64,
    others: []Participant,
    visible: []byte,
}
party: Party

party_options :: proc(options: ^kv.Value) -> bool {
    party = {count=1, viewer=1}
    n, v := kv.get(options,"players"), kv.get(options,"viewer")
    if n != nil || v != nil {
        if n==nil || v==nil || n.kind!=.Int || v.kind!=.Int || n.negative || v.negative ||
           v.magnitude<1 || v.magnitude>n.magnitude { return false }
        party.count,party.viewer = n.magnitude,v.magnitude
    }
    replication = {control=party_control, receive=party_receive, publish=party_publish,
                   switch_view=party_camera, carry_pose=party_pose}
    if hosted := kv.get(options,"hosted"); hosted != nil {
        if hosted.kind != .Bool { return false }
        replication.hosted = bool(hosted.boolean)
    }
    return true
}

party_room :: proc(fresh: bool) -> bool {
    if fresh {
        for &cord,i in workspace_rig.cords {
            cord.socket,cord.selected,cord.held=i,0,0
        }
    }
    n:=party.count
    if !grow_index(&party.others,n-1) || !grow_index(&party.visible,n) || !grow_index(&card_seats,n) { return false }
    party.others,party.visible,card_seats=party.others[:n-1],party.visible[:n],card_seats[:n]
    for &p,i in party.others {
        m,ok:=start_for("player","",u32(i)+1)
        if !ok { return false }
        m.centre.y=m.floor
        p={home=m.centre, body={p=m.centre}, yaw=m.yaw}
    }
    for &c in card_seats { c={} }
    for &v in party.visible { v=0 }
    return true
}

party_exchange :: proc(id:u32) {
    if id==1 { return }
    p:=&party.others[id-2]
    work_seat=1 if work_seat==id else id
    player,p.body=p.body,player
    session.heading,p.yaw=p.yaw,session.heading
    session.pitch,p.pitch=p.pitch,session.pitch
    session.keys,p.keys=p.keys,session.keys
    session.gate_cooldown,p.cooldown=p.cooldown,session.gate_cooldown
    picker,p.finish=p.finish,picker
    brush_tool,p.brush=p.brush,brush_tool
    pointer_buttons,p.buttons=p.buttons,pointer_buttons
}

party_camera :: proc() { party_exchange(party.viewer) }
party_control :: proc(event:^Input_Event) {
    party_camera()
    defer party_camera()
    apply_control(event)
}

party_pose :: proc(id:u32) -> (Vec,Vec,f32) {
    at:=work_seat if id==1 else id
    if at<2 || at>party.count { return {},{},0 }
    p:=&party.others[at-2]
    eye:=cfg.MOVE_EYE
    if p.body.duck { eye*=cfg.MOVE_DUCK/cfg.MOVE_STAND }
    return p.body.p+Vec{0,eye,0}, facing(p.yaw)*sine(HALF_PI+p.pitch)+Vec{0,sine(p.pitch),0}, p.yaw
}

party_step :: proc(w:^Actor_World, before:^Body) {
    for &p,i in party.others {
        prev:=p.body
        cmd:=movement_input(&p.keys,p.yaw,p.pitch)
        p.yaw,p.pitch=cmd.yaw,cmd.pitch
        movement_step(&p.body,cmd,&w.scene)
        if fell_from_world(&p.body,p.home) { p.body={p=p.home} }
        triggers(w.actors,&p.body,&p.yaw,&p.cooldown,false,&prev)
        if p.brush.button!=0 {
            party_exchange(u32(i)+2)
            coat_sample()
            party_exchange(u32(i)+2)
        }
    }
}

Journal_Action :: enum u32 {
    Idle, Walk, Stop, Face, Recall, Kick, Move_X, Move_Y, Move_Z, Undo, Redo,
    Control, Look, Pointer, Document, Finish, Studio,
}
party_receive :: proc(h:fe.Host) -> bool {
    party.tick+=1
    studio_tick=party.tick
    workspace.gestures=0
    defer performance_tick()
    party.result,party.sender=0,0
    if !replication.journal { return true }
    if read_chunks(h,"mnt/net/presence",party.visible)!=i32(party.count) {
        for &v in party.visible { v=0 }
    }
    row:[7]u32
    if read_chunks(h,"mnt/net/input",(cast([^]byte)&row)[:size_of(row)])!=size_of(row) { return false }
    if (u64(row[1])<<32 | u64(row[0]))!=party.tick || row[2]>party.count || row[3]>u32(Journal_Action.Studio) { return false }
    party.sender=row[2]
    op,arg,id,base:=Journal_Action(row[3]),row[4],row[5],row[6]
    if op==.Idle { return true }
    if op==.Studio {
        if party.sender==0 && id==0 { return false }
        if !workspace_input(h,party.sender,arg,id) {
            if party.sender==0 { return false }
            party.result=1
        }
        return true
    }
    if party.sender==0 { return false }
    party_exchange(party.sender)
    defer party_exchange(party.sender)
    if (op==.Document || op==.Finish) && base!=doc.history.revision {
        party.result=3
        return true
    }
    #partial switch op {
    case .Walk,.Stop: session.keys[actions.Forward_Key]=u8(op==.Walk)
    case .Face: session.heading=wrap(f32(i32(arg)%360000)*PI/180000)
    case .Control:
        action:=arg&65535
        key:=actions.slot(action)
        if arg==0 || action==actions.Cancel {
            rig_drop(true)
            pointer_buttons=0
            session.keys={}
            picker={}
            coat_cancel(true)
        } else if key==0 || arg>>16>1 {
            party.result=4
        } else {
            event:=Input_Event{tag=.Key}
            event.u[0],event.u[1]=key,arg>>16
            apply_control(&event)
        }
    case .Look,.Pointer:
        event:=Input_Event{tag=.Pointer}
        if op==.Look {
            event.f[2]=f32(clamp(i32(arg),-8192,8192))
            event.f[3]=f32(clamp(i32(id),-8192,8192))
        } else {
            if arg<1 || arg>3 { party.result=4; return true }
            event.u[0],event.u[1],event.f[5]=id,arg,f32(i32(id))
        }
        was:=session.looking
        session.looking=true
        apply_control(&event)
        session.looking=was
    case .Document:
        if !world_edit(actions.edit_slot(arg&255) | (arg &~ 255),id) { party.result=1 }
    case .Finish:
        if !apply_shared_finish(h,arg) { party.result=1 }
        else if id==1 { doc.saving=true }
    case: party.result=1
    }
    return true
}

// Publish contact in the same tick as the committed bodies. The authority
// owns entry edges, so replaying old contacts never transfers a late joiner.
portal_contacts :: proc(r: draw.Ring, count: u32, body_at: proc(id: u32) -> ^Body) -> bool {
    for ref in live_room.actors {
        gate := actor_at(ref)
        if gate.kind != .Travel { continue }
        name := string(gate.name)
        if len(name) == 0 { continue }
        for i in 0..<count {
            body := body_at(i)
            if !overlaps(gate,body,gate.offset) { continue }
            row,_ := draw.tail(r)
            if len(row) < 12+len(name) { return false }
            p := raw_data(row)
            put_word(p,0,0x5452564c) // TRVL
            put_word(p,4,i+1)
            put_word(p,8,u32(len(name)))
            copy(row[12:],name)
            if draw.submit(r,.World_Event,row[:12+len(name)]) != .None { return false }
        }
    }
    return true
}

// FBS1 header and motion rows are little endian on all supported targets.
// Only negotiated state enters the replay digest. Presence is view-local.
party_publish :: proc(r:draw.Ring) -> bool {
    if !board_io.granted { return true }
    if replication.hosted && !portal_contacts(r, party.count, proc(i:u32) -> ^Body {
        if i == 0 { return &player }
        return &party.others[i-1].body
    }) { return false }
    data,_:=draw.tail(r)
    bytes:=52+40*u64(party.count)
    if workspace.count!=0 { bytes+=12 }
    bytes+=u64(workspace.gestures)
    if bytes>u64(len(data)) || bytes>u64(max(u32)) { return false }
    header:=[13]u32{0x31534246,0,u32(bytes)-12,u32(party.tick),u32(party.tick>>32),
                    party.sender,party.result,room,doc.history.revision,0,0,party.count,0}
    p:=raw_data(data)
    for x,i in header { put_word(p,u32(i*4),x) }
    at:=u32(52)
    for i in 0..<party.count {
        b,yaw:=&player,session.heading
        if i!=0 { b,yaw=&party.others[i-1].body,party.others[i-1].yaw }
        put_word(p,at,i+1)
        put_word(p,at+4,0)
        put_word(p,at+8,0)
        put_word(p,at+12,transmute(u32)yaw)
        for k in 0..<3 {
            put_word(p,at+16+u32(k*4),transmute(u32)b.p[k])
            put_word(p,at+28+u32(k*4),transmute(u32)b.v[k])
        }
        at+=40
    }
    if workspace.count!=0 {
        put_word(p,at,0x31444353)
        put_word(p,at+4,workspace.count)
        put_word(p,at+8,workspace.digest)
        at+=12
    }
    copy(data[at:bytes],workspace.decisions[:workspace.gestures])
    return draw.submit(r,.World_Event,data[:bytes])==.None && send_finish(r) && send_studio(r)
}
