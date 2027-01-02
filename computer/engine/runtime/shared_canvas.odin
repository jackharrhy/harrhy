package simulation

import "computer:canvas"
import comp "shared:composition"
import binding "computer:controls"
import cp "computer:checkpoint"
import "computer:pins"
import "core:math"
import "shared:studio"
import documents "shared:documents"
import "computer:audio"
import "computer:draw"
import fe "computer:posix"

Writer :: struct {
    board:u32,
    tray:audio.Hand,
    tick:u64,
}
Workspace_State :: struct {
    fields:[]canvas.Entry,
    launches:[]int,
    pending_launches:u32,
    links:[]canvas.Change,
    slots:[]u32,
    incoming,asset:[]byte,
    writers:[]Writer,
    buses: []Performance_Bus,
    bus_count: u32,
    count,outlets:u32,
    revision,sent,visible:u32,
    extent: [3]u32le,
    attenuation:u32,
    digest:u32,
    // Each display numbers its board's rows densely on first sight.
    ordinal,changed:[]u32,
    shown,dirty:u32,
    decisions:[]byte,
    gestures:u32,
    focus,pointer_socket:u32,
    inspecting:bool,
    local_serial:u32,
}
workspace: Workspace_State

outlet :: proc(board:u32,create:=false) -> ^Writer {
    for &w in workspace.writers[:workspace.outlets] { if w.board==board { return &w } }
    if !create || !grow_index(&workspace.writers,workspace.outlets+1) { return nil }
    w:=&workspace.writers[workspace.outlets]
    w^={board=board}
    workspace.outlets+=1
    return w
}

screen_center :: proc(a:^Actor) -> Vec {
    return image_face(a).centre
}

// Disconnecting scanout must never tear down the running computer.
display_connected :: proc(a:^Actor) -> bool {
    rig:=&workspace_rig
    if rig.project=="" || rig.project!=string(a.name) {return true}
    i:=len(rig.cords)-1
    return i>=0 && rig.cords[i].pin==.Display && rig.cords[i].socket==i
}

rig_jack :: proc(a:^Actor, i:int, parked:bool) -> Vec {
    pos:=screen_center(a)+workspace_rig.mounts[i]
    if parked {pos+=Vec{0,-0.37,0.09}}
    return pos
}

// Use the ordered world action and the acting player's pose. No client
// supplies a port index or needs a desktop lease to touch the hardware.
rig_target :: proc(eye,ray:Vec,held:int) -> (int,bool) {
    rig:=&workspace_rig
    if len(rig.cords)==0 {return -1,false}
    scene:=live_scene()
    for ref in live_room.actors {
        a:=actor_at(ref)
        if a.gone || a.kind!=.Workspace || string(a.name)!=rig.project {continue}
        // At a grazing angle several jacks can be within reach of the aim
        // ray. Pick the nearest to the crosshair, independent of port order.
        best,loose,score:=-1,false,f32(1e10)
        for c,i in rig.cords {
            if held>=0 && c.pin!=rig.cords[held].pin {continue}
            for parked in ([2]bool{false,true}) {
                if parked && (held>=0 || c.socket>=0 || c.held!=0) {continue}
                d:=rig_jack(a,i,parked)-eye
                t:=dot(d,ray)
                hit:Hit
                miss:=length(d-ray*t)
                if t<=0 || t>3.2 || miss>(0.19 if held>=0 else 0.15) || miss/t>=score || trace(&scene,eye,d,&hit) {continue}
                best,loose,score=i,parked,miss/t
            }
        }
        if best>=0 {return best,loose}
    }
    return -1,false
}

rig_action :: proc(eye,ray:Vec,press:bool) -> cstring {
    cords:=workspace_rig.cords
    held:=pins.holding(cords,work_seat)
    best,loose:=rig_target(eye,ray,held)
    if held>=0 {return "Release to connect" if best>=0 else "Release to park plug"}
    msg:=pins.patch_cord(cords,best,work_seat,loose,press)
    if press && msg!=nil {workspace.revision+=1}
    return msg
}

rig_grab :: proc(eye,ray:Vec) -> bool {
    best,loose:=rig_target(eye,ray,-1)
    if !pins.grab(workspace_rig.cords,best,loose,work_seat) {return false}
    workspace.revision+=1
    return true
}

rig_drop :: proc(cancel:bool) {
    cords:=workspace_rig.cords
    held:=pins.holding(cords,work_seat)
    if held<0 {return}
    target:=-1
    if !cancel {target,_=rig_target(player_eye(),player_gaze(),held)}
    pins.release(cords,work_seat,target)
    workspace.revision+=1
}

at_board :: proc(id,board:u32) -> bool {
    if id==0 || int(id)>len(card_seats) { return false }
    scene:=live_scene()
    eye:=player_eye()
    if id!=work_seat {
        if replication.carry_pose==nil { return false }
        eye,_,_=replication.carry_pose(id)
    }
    for ref in live_room.actors {
        a:=actor_at(ref)
        if a.id!=board || a.kind!=.Workspace || a.gone { continue }
        if !display_connected(a) {return false}
        delta:=screen_center(a)-eye
        hit:Hit
        return delta.z<0 && length(delta)<3.8 && !trace(&scene,eye,delta,&hit)
    }
    return false
}

// Edits target bytes of a single opaque byte-array checkpoint only.
// An import replaces its header and invalidates edits from the old document.
asset_entry :: proc(c:canvas.Change,chunk:u32le)->(canvas.Entry,bool) {
    key:=canvas.Change{c.board,canvas.ASSET,c.node,chunk,0,0}
    if workspace.count==0 {return {},false}
    at,_:=documents.lookup(workspace.slots,workspace.fields[:workspace.count],key)
    if at>=int(workspace.count) {return {},false}
    return workspace.fields[at],true
}

// Read only header words and the targeted byte from the compacted canvas.
// An edit cannot reach instrument data, padding or a neighbouring pattern.
asset_byte :: proc(c:canvas.Change,i:int)->u8 {
    row,ok:=asset_entry(c,u32le(1+i/8))
    if !ok {return 0}
    bytes:=transmute([8]byte)([2]u32le{row.change.x,row.change.y})
    return bytes[i%8]
}

asset_xm :: proc(c:canvas.Change)->bool {
    row,ok:=asset_entry(c,10)
    return ok && row.change.x==0x65747845 && row.change.y==0x6465646e
}

resolve_cell :: proc(c:canvas.Change)->(canvas.Change,bool) {
    h,ok:=asset_entry(c,0)
    if !ok || h.tick!=c.x || !asset_xm(c) {return {},false}
    a:=comp.address(u32(c.property))
    tracks:=int(asset_byte(c,72+68))
    if a.track>=tracks || a.pattern>=int(asset_byte(c,142))+256*int(asset_byte(c,143)) {return {},false}
    if a.field==0 && c.y&255>97 || a.field==1 && c.y&255>u32le(asset_byte(c,144)) {return {},false}
    pos:=132
    for j in 0..<4 {pos+=int(asset_byte(c,132+j))<<uint(8*j)}
    for i in 0..=a.pattern {
        if pos<132 || pos>int(h.change.y)-9 {return {},false}
        start:=pos
        for j in 0..<4 {start+=int(asset_byte(c,pos+j))<<uint(8*j)}
        size:=int(asset_byte(c,pos+7))+256*int(asset_byte(c,pos+8))
        if start<pos+9 || start>int(h.change.y)-size {return {},false}
        if i==a.pattern {
            n:=5*(a.row*tracks+a.track)+a.field
            if n>=size || u32le(asset_byte(c,start+n))!=c.y>>8 {return {},false}
            return {c.board,canvas.ASSET_EDIT,c.node,u32le(start+n),c.x,c.y&255},true
        }
        pos=start+size
    }
    return {},false
}

asset_edit_valid :: proc(c:canvas.Change)->bool {
    h,ok:=asset_entry(c,0)
    if !ok || h.tick!=c.x || c.property>=h.change.y {return false}
    desc,d:=asset_entry(c,5)
    shape,s:=asset_entry(c,6)
    allocation,a:=asset_entry(c,9)
    if !d || !s || !a || !canvas.byte_asset(u32(h.change.y),u32(desc.change.x),u32(desc.change.y),
        u32(shape.change.y),u32(allocation.change.x),u32(allocation.change.y)) {return false}
    _,present:=asset_entry(c,1+c.property/8)
    return present
}

workspace_commit :: proc(id:u32,bytes:[]byte) -> bool {
    document_edit:=canvas.batch(bytes)
    if !document_edit && len(bytes)==size_of(audio.Eject) {
        buf:[size_of(audio.Eject)]byte
        copy(buf[:],bytes)
        e:=transmute(audio.Eject)buf
        if !audio.valid_eject(e) || !at_board(id,u32(e.board)) { return false }
        w:=outlet(u32(e.board),true)
        if w==nil || w.tray.occupied { return false }
        // Capture the authority's revision, never a client's partial preview.
        b:=performance_bus(u32(e.board),true)
        if b==nil { return false }
        hand:=audio.Hand{occupied=true,card={kind=int(e.kind),data=audio.initial()}}
        if e.kind==0 { hand.card.data.song=b.live.song }
        else {
            if !prepare_performance(b) { return false }
            hand.image=studio.freeze(&b.program,&b.live,int(e.kind),audio_memory)
            if len(hand.image)==0 { return false }
        }
        w.tray=hand
        w.tick=studio_tick
        workspace.revision+=1
        return true
    }
    if !document_edit || !at_board(id,u32(canvas.record(bytes).board)) { return false }
    topology,rewiring:=false,false
    importing,editing:=false,false
    // Check the complete gesture before any of it becomes visible.
    for at:=0;at<len(bytes);at+=size_of(canvas.Change) {
        c:=canvas.record(bytes[at:])
        if c.kind==canvas.REQUIRE_EMPTY {
            next:=at+size_of(canvas.Change)
            if next>=len(bytes) || !documents.asset_available(workspace.slots,
                workspace.fields[:workspace.count],c,canvas.record(bytes[next:])) {return false}
            continue
        }
        if c.kind==canvas.CELL_EDIT {
            op,ok:=resolve_cell(c)
            if importing || !ok || !asset_edit_valid(op) {return false}
            // Resolve before installing the batch. On failure only this private
            // scratch buffer has been touched, never the journal or document.
            encoded:=transmute([size_of(canvas.Change)]byte)op
            copy(bytes[at:],encoded[:])
            editing=true
            continue
        }
        if c.kind==canvas.ASSET_EDIT {
            if importing || asset_xm(c) || !asset_edit_valid(c) {return false}
            editing=true
            continue
        }
        if c.kind==canvas.ASSET {
            if editing {return false}
            importing=true
            n:=canvas.asset_size(c,(len(bytes)-at)/size_of(canvas.Change)-1)
            if n==0 || !grow_index(&workspace.asset,u32(n)) ||
               !canvas.read_asset(bytes[at:],workspace.asset[:n]) || !cp.valid(workspace.asset[:n]) {return false}
            if n>72 && comp.is_xm(workspace.asset[72:n]) {
                if _,size:=comp.scan(workspace.asset[72:n],dense=true);size==0 {return false}
            }
            at+=((n+7)/8)*size_of(canvas.Change)
            continue
        }
        if c.kind==canvas.WIRE || c.kind==canvas.UNWIRE || c.kind==canvas.PANE && c.y==0 {rewiring=true}
        if !declared_edit(c,bytes) || !performance_row(c) { return false }
        if c.kind==canvas.PROPERTY && (u32(c.property)&studio.WIRE!=0 || c.property==studio.MODULE || c.property==studio.BUS) { topology=true }
        if !canvas.note_op(c.kind) && c.kind!=canvas.CONTENT { continue }
        serial:=c.property
        if c.kind==canvas.CONTENT { serial/=canvas.TEXT_CHUNKS }
        found:=false
        if workspace.count!=0 {
            note:=canvas.Change{c.board,canvas.NOTE,c.node,serial,0,0}
            i,_:=documents.lookup(workspace.slots,workspace.fields[:workspace.count],note)
            if i<int(workspace.count) {
                if workspace.fields[i].change.kind==canvas.DELETE_NOTE { return false }
                found=true
            }
        }
        for prev:=0;prev<at;prev+=size_of(canvas.Change) {
            k:=canvas.record(bytes[prev:])
            if k.node==c.node && k.property==serial && canvas.note_op(k.kind) {
                if k.kind==canvas.DELETE_NOTE { return false }
                found=true
            }
        }
        if !found && (c.kind!=canvas.NOTE || c.node!=u32le(id)) { return false }
    }
    if rewiring && !valid_wiring(bytes) {return false}
    if topology && !valid_patch(u32(canvas.record(bytes).board),bytes) { return false }
    return install_fields(id,bytes)
}

// Replace one row's contribution without rescanning the rest of the board.
entry_hash :: proc(index:int,entry:canvas.Entry) -> u32 {
    raw:=transmute([size_of(entry)]byte)entry
    h:=u32(2166136261)~u32(index)
    for b in raw { h=(h~u32(b))*16777619 }
    return documents.mix(h)
}

install_fields :: proc(id:u32,bytes:[]byte) -> bool {
    n:=u32(len(bytes)/size_of(canvas.Change))
    // Restores can contain more than one board, unlike a live gesture.
    if id==0 {
        for at:=0;at<len(bytes);at+=size_of(canvas.Change) {
            c:=canvas.record(bytes[at:])
            if c.kind==canvas.ASSET {continue}
            if !performance_row(c) { return false }
        }
    }
    bus:^Performance_Bus
    if n>max(u32)-workspace.count || !grow_index(&workspace.fields,workspace.count+n) { return false }
    if workspace.visible!=0 && (!grow_index(&workspace.ordinal,workspace.count+n) ||
       n>max(u32)-workspace.dirty || !grow_index(&workspace.changed,workspace.dirty+n)) { return false }
    required:=documents.capacity(int(workspace.count+n))
    if required==0 { return false }
    if required>len(workspace.slots) {
        if !grow_index(&workspace.slots,u32(required)) { return false }
        workspace.slots=workspace.slots[:required]
        documents.reindex(workspace.slots,workspace.fields[:workspace.count])
    }
    for at:=0;at<len(bytes);at+=size_of(canvas.Change) {
        c:=canvas.record(bytes[at:])
        if c.kind==canvas.REQUIRE_EMPTY {continue}
        if c.kind==canvas.ASSET_EDIT {
            row,ok:=asset_entry(c,1+c.property/8)
            if !ok || id==0 {return false}
            c=canvas.asset_edit(row.change,c)
        }
        if c.kind==canvas.CURSOR { c.node=u32le(id) }
        if c.kind==canvas.TRANSPORT || c.kind==canvas.PROPERTY && (studio.unit_key(u32(c.property)) || c.property&0xff000000==studio.AUDIO_KEY || c.property&0xff000000==studio.PATCH_KEY) {
            if bus==nil || bus.board!=u32(c.board) {
                bus=performance_bus(u32(c.board),true)
                if bus==nil { return false }
            }
            if !performance_edit(bus,c) { return false }
        }
        index,slot:=documents.lookup(workspace.slots,workspace.fields[:workspace.count],c)
        if id==0 && c.kind==canvas.UNWIRE && index<int(workspace.count) {
            old:=workspace.fields[index].change
            if old.x!=c.x || old.property!=c.property {continue}
        }
        if index<int(workspace.count) { workspace.digest~=entry_hash(index,workspace.fields[index]) }
        if c.kind==canvas.FIELD && u32(c.property)==binding.transport_key() {
            old:=u32(binding.TRANSPORT_INITIAL)
            if index<int(workspace.count) {old=u32(workspace.fields[index].change.y)}
            c.y=u32le(binding.retime(old,u32(c.y),max(studio_tick,1)-1))
        }
        if c.kind==canvas.FIELD && u32(c.property)==binding.cue_key() {
            if !schedule_launch(&c,index,id==0) {return false}
        }
        workspace.fields[index]={c,u32le(id),u32le(studio_tick)}
        workspace.digest~=entry_hash(index,workspace.fields[index])
        if workspace.visible!=0 && workspace.visible==u32(c.board) {
            if index==int(workspace.count) {
                workspace.ordinal[index]=workspace.shown
                workspace.shown+=1
            }
            workspace.changed[workspace.dirty]=u32(index)
            workspace.dirty+=1
        }
        if index==int(workspace.count) {
            workspace.count+=1
            workspace.slots[slot]=workspace.count
        }
    }
    workspace.revision+=1
    return true
}

// Only the authority can frame several authenticated authors in one tick.
workspace_input :: proc(h:fe.Host,id,size,gestures:u32) -> bool {
    if !grow_index(&workspace.incoming,size) { return false }
    data:=workspace.incoming[:size]
    if read_chunks(h,"mnt/net/studio",data)!=i32(size) { return false }
    if id==0 {
        if gestures==0 || gestures>size/(8+size_of(canvas.Change)) || !grow_index(&workspace.decisions,gestures) { return false }
        rest:=data
        for i in 0..<gestures {
            if len(rest)<8 { return false }
            author,n:=word_at(raw_data(rest)),word_at(raw_data(rest),4)
            rest=rest[8:]
            if author==0 || n>u32(len(rest)) || !canvas.batch(rest[:n]) { return false }
            workspace.decisions[i]=byte(workspace_commit(author,rest[:n]))
            rest=rest[n:]
        }
        workspace.gestures=gestures
        return len(rest)==0
    }
    if size==size_of(audio.Transfer) {
        raw:[size_of(audio.Transfer)]byte
        copy(raw[:],data)
        return commit_studio(id,transmute(audio.Transfer)raw)
    }
    return workspace_commit(id,data)
}

// A projected display is leased to the nearest workstation. The ordinary
// desktop elsewhere on the island keeps its own mesh and input mapping.
workspace_screen :: proc(actors:[]Thing_Id) -> ^Actor {
    nearest:^Actor
    best:=f32(1e10)
    if session.workspace && session.display!=0 {
        for ref in actors {
            a:=actor_at(ref)
            if a.kind!=.Workspace || a.gone { continue }
            d:=length(screen_center(a)-player_eye())
            if d<best && d<max(24,6*(a.hi.x-a.lo.x)) { nearest,best=a,d }
        }
    }
    if workspace.focus==0 || nearest==nil || nearest.id!=workspace.focus || replication.journal {workspace.inspecting=false}
    if nearest==nil || (workspace.focus!=0 && best>3.8 && !workspace.inspecting) {
        workspace.focus=0
        return nil
    }
    if !display_connected(nearest) {workspace.focus=0}
    return nearest
}

// Use projected edges, including perspective at oblique angles. On approach,
// spend at most one drawable across the longer projected axis. Focus matches
// the actual camera fit. Stepped density with hysteresis avoids resize churn.
screen_extent :: proc(a:^Actor,cam:^draw.Camera,fraction:f32) -> [3]u32le {
    face:=image_face(a)
    span:=[2]f32{length(face.right),length(face.down)}
    h:=math.round(a.high if a.high>0 else span.y*200)
    w:=math.round(h*span.x/span.y)
    s:=&session
    pixels:=f32(fraction)*s.width
    if fraction==0 {
        right,up,fwd:=scene_camera_basis(cam)
        focal:=0.5*s.height/math.tan(cam.fov_deg*(math.PI/360))
        centre:=screen_center(a)-cam.pos
        corners:[4][2]f32
        for &p,i in corners {
            v:=centre+face.right*(f32(i&1)-0.5)+face.down*(f32(i>>1)-0.5)
            z:=max(cam.near_z,dot(fwd,v))
            p={dot(right,v)*focal/z,dot(up,v)*focal/z}
        }
        for i in 0..<4 {
            horizontal:=corners[i]-corners[i~1]
            vertical:=(corners[i]-corners[i~2])*(w/h)
            pixels=max(pixels,math.sqrt(horizontal.x*horizontal.x+horizontal.y*horizontal.y),
                       math.sqrt(vertical.x*vertical.x+vertical.y*vertical.y))
        }
        if dot(centre,fwd)<=0 { pixels=0 }
        pixels=min(pixels,max(s.width,s.height*w/h))
    }
    density:=100*pixels*s.pixel_ratio/w
    if fraction==0 {
        prev:=f32(workspace.extent.z)
        if workspace.visible==a.id && density<=prev && density>prev-20 {
            density=prev
        } else { density=math.ceil(density/10)*10 }
    }
    limit:=math.floor(100*s.texture_edge/max(w,h))
    return {u32le(w),u32le(h),u32le(clamp(math.round(density),25,max(25,min(800,limit))))}
}

workspace_view :: proc(r:draw.Ring,a:^Actor,cam:^draw.Camera,fraction:f32) -> bool {
    if a==nil {
        if workspace.visible!=0 {
            event: [3]u32le={canvas.VIEW,0,0}
            bytes:=transmute([12]byte)event
            if draw.submit(r,.World_Event,bytes[:])!=.None { return false }
        }
        workspace.visible,workspace.dirty=0,0
        return true
    }
    // Listener-local, never written to the replicated project. Use the
    // mounting point even while the UI occupies the player's full view.
    rig:=&workspace_rig
    sound:=screen_center(a)
    speaker:=rig_active && rig.speaker!=""
    if speaker {sound.y=a.lo.y}
    offset:=sound-cam.pos
    right,_,_:=scene_camera_basis(cam)
    distance:=max(0.01,length(offset))
    pan:=clamp(dot(right,offset)/distance,-1,1)
    gain:=min(1,3/distance)
    loss:=[2]f32{1,1}-[2]f32{math.sqrt(1-max(0,pan)),math.sqrt(1+min(0,pan))}*gain
    attenuation:=u32(math.round(loss.x*255))*257 | (u32(math.round(loss.y*255))*257)<<16
    extent:=screen_extent(a,cam,fraction)
    pointer_socket:u32
    if fraction>0 && workspace.focus==a.id && display_connected(a) {
        _,pointer_socket=image_binding(image_face(a).source)
    }
    if workspace.pointer_socket==pointer_socket && workspace.visible==a.id && workspace.sent==workspace.revision && workspace.extent==extent && workspace.attenuation==attenuation { return true }
    count_sockets:=len(rig.sources)+len(rig.sinks)+int(speaker)+int(rig.stream!="") if rig_active else 0
    header:=canvas.View{pointer_socket=u32le(pointer_socket),sockets=u32le(count_sockets),tag=canvas.VIEW,board=u32le(a.id),viewer=u32le(work_seat),tick=u32le(studio_tick),
                        width=extent.x,height=extent.y,density=extent.z,attenuation=u32le(attenuation)}
    if w:=outlet(a.id); w!=nil { header.occupied=u32le(w.tray.occupied) }
    copy(header.project[:],string(a.name))
    patch:=workspace.visible==a.id && workspace.extent.x!=0
    if patch { header.tag=canvas.PATCH }
    bytes:=transmute([size_of(header)]byte)header
    buf,_:=draw.tail(r)
    if len(buf)<12+len(bytes)+count_sockets*size_of(canvas.Socket) { return false }
    n:=12+copy(buf[12:],bytes[:])
    for i in 0..<count_sockets {
        s:canvas.Socket
        name:string
        target:Vec
        if i<len(rig.sources) {
            name,target=rig.sources[i].name,rig.sources[i].camera.pos
            s.pin=pins.IMAGE
            if device:=pins.attached(rig.cords,i); device>=0 {
                s.image=u32le(optics_cameras[device].tex_id)
            }
        } else if i<len(rig.sources)+len(rig.sinks) {
            s.pin=pins.IMAGE+1
            output:=rig.sinks[i-len(rig.sources)]
            name=output.name
            target=output.emitter.pos+normal(output.emitter.forward)*length(a.hi-a.lo)
        } else if rig.stream!="" && i==count_sockets-1 {
            name,target,s.pin=rig.stream,sound,pins.IMAGE
            target.x+=(a.hi.x-a.lo.x)*0.32
        } else {
            name,target,s.pin=rig.speaker,sound,pins.SPEAKER
        }
        if name=="" || copy(s.name[:],name)!=len(name) {return false}
        // Project the lens or direction of the illuminated spot into the
        // monitor's local XY plane. One axis always lands on the bezel.
        delta:=target-screen_center(a)
        span:=a.hi-a.lo
        x,y:=2*delta.x/max(span.x,0.01),-2*delta.y/max(span.y,0.01)
        radius:=max(abs(x),abs(y))
        if radius<0.001 {x,radius=-1,1}
        s.x,s.y=f32le(x/radius),f32le(y/radius)
        data:=transmute([size_of(canvas.Socket)]byte)s
        n+=copy(buf[n:],data[:])
    }
    if !patch {
        if workspace.count>0 && !grow_index(&workspace.ordinal,workspace.count) { return false }
        workspace.shown=0
    }
    count:=workspace.dirty if patch else workspace.count
    for i in 0..<count {
        index:=workspace.changed[i] if patch else i
        row:=workspace.fields[index]
        if u32(row.change.board)!=a.id { continue }
        if patch {
            if n+4>len(buf) { return false }
            put_word(raw_data(buf[n:]),0,workspace.ordinal[index])
            n+=4
        } else {
            workspace.ordinal[index]=workspace.shown
            workspace.shown+=1
        }
        data:=transmute([size_of(row)]byte)row
        if n+len(data)>len(buf) { return false }
        n+=copy(buf[n:],data[:])
    }
    p:=raw_data(buf)
    put_word(p,0,canvas.VIEW)
    put_word(p,4,a.id)
    put_word(p,8,u32(n-12))
    if draw.submit(r,.World_Event,buf[:n])!=.None { return false }
    workspace.pointer_socket=pointer_socket
    workspace.extent,workspace.attenuation=extent,attenuation
    workspace.visible,workspace.sent,workspace.dirty=a.id,workspace.revision,0
    return true
}

tray_center :: proc(a:^Actor) -> Vec {
    return screen_center(a)+Vec{0,-(a.hi.y-a.lo.y)*0.5-0.135,0.096}
}

take_output :: proc(eye,ray:Vec,press:bool) -> cstring {
    scene:=live_scene()
    if work_seat==0 || int(work_seat)>len(card_seats) { return nil }
    for ref in live_room.actors {
        a:=actor_at(ref)
        if a.kind!=.Workspace || a.gone { continue }
        w:=outlet(a.id)
        if w==nil || !w.tray.occupied { continue }
        d:=tray_center(a)-eye
        t:=dot(d,ray)
        hit:Hit
        if t<=0 || t>2.9 || length(d-ray*t)>0.21 || trace(&scene,eye,d,&hit) { continue }
        held:=&card_seats[work_seat-1]
        if held.occupied { return "Hand already full" }
        if studio_tick-w.tick<24 { return "Ejecting cartridge" }
        if press {
            held^=w.tray
            w.tray={}
            workspace.revision+=1
        }
        return "E   Take cartridge"
    }
    return nil
}

draw_outputs :: proc(r:draw.Ring,id:u32,options:draw.Options) -> bool {
    for ref in live_room.actors {
        a:=actor_at(ref)
        if a.kind!=.Workspace || a.gone { continue }
        if !draw_work_light(r,id,options,a) { return false }
        w:=outlet(a.id)
        if w==nil || !w.tray.occupied { continue }
        t:=min(1,f32(studio_tick-w.tick)/24)
        p:=tray_center(a)-Vec{0,0,0.22*(1-t)*(1-t)}
        if !draw_card(r,id,options,w.tray.card.kind,p,{0,0,1},false) { return false }
    }
    return true
}

launch_clock :: proc(grid:canvas.Change)->(bar:u32,running:bool) {
    node:=clock_source(grid)
    if node==0 {return 0,false}
    word:=u32(binding.TRANSPORT_INITIAL)
    if workspace.count>0 {
        input:=canvas.Change{grid.board,canvas.FIELD,node,u32le(binding.transport_key()),u32le(contract(grid.board,node,nil).app),0}
        i,_:=documents.lookup(workspace.slots,workspace.fields[:workspace.count],input)
        if i<int(workspace.count) {word=u32(workspace.fields[i].change.y)}
    }
    return u32(binding.position(word,max(studio_tick,1)-1)/binding.BAR),binding.transport_rate(word)>0
}

schedule_launch :: proc(c:^canvas.Change,index:int,restore:bool)->bool {
    old:u32
    if index<int(workspace.count) {old=u32(workspace.fields[index].change.y)}
    bar,running:=launch_clock(c^)
    cue:=binding.queue(old,u32(c.y),bar,running && !restore)
    c.y=u32le(cue)
    if cue&binding.CUE_PENDING==0 {return true}
    for i in workspace.launches[:workspace.pending_launches] {if i==index {return true}}
    if !grow_index(&workspace.launches,workspace.pending_launches+1) {return false}
    workspace.launches[workspace.pending_launches]=index
    workspace.pending_launches+=1
    return true
}

// The audio processor already switches on the exact clock sample. Publish
// the settled field for later joins so old cues cannot recur at clock wrap.
settle_launches :: proc()->bool {
    i:=u32(0)
    for i<workspace.pending_launches {
        index:=workspace.launches[i]
        c:=workspace.fields[index].change
        cue:=u32(c.y)
        if cue&binding.CUE_PENDING!=0 {
            bar,running:=launch_clock(c)
            if running && binding.playing(cue,bar)!=binding.destination(cue) {
                i+=1
                continue
            }
            c.y=u32le(binding.destination(cue))
            bytes:=transmute([size_of(canvas.Change)]byte)c
            if !install_fields(0,bytes[:]) {return false}
        }
        workspace.pending_launches-=1
        workspace.launches[i]=workspace.launches[workspace.pending_launches]
    }
    return true
}

// Only an already bound field can be changed through a local inspector.
// Network rooms always submit through the authority.
local_control :: proc(h:fe.Host) {
    packet:[4+size_of(canvas.Change)]byte
    if read_chunks(h,"mnt/desktop/control",packet[:])!=len(packet) {return}
    serial:=word_at(&packet[0])
    if serial==workspace.local_serial {return}
    workspace.local_serial=serial
    c:=canvas.record(packet[4:])
    if c.kind!=canvas.FIELD || c.board!=u32le(workspace.focus) || !canvas.valid(c) || !declared_edit(c,nil) {return}
    if workspace.count==0 {return}
    index,_:=documents.lookup(workspace.slots,workspace.fields[:workspace.count],c)
    if index>=int(workspace.count) || workspace.fields[index].change.x!=c.x {return}
    install_fields(work_seat,packet[4:])
}
