package simulation

import cfg "direct:cart/config"

import "engine:archive"
import "computer:audio"
import "shared:studio"
import "computer:draw"
import "core:math/linalg"

// The local pin transport may only propose actions. Only a committed
// transfer can change a seat or the shared monitor line.
card_seats: []audio.Hand
studio_pending: []audio.Transfer
studio_count,monitor_owner: u32
studio_tick: u64

studio_packet :: proc(data:[]byte) -> bool {
    packet:audio.Transfer
    if !audio.assemble(&studio_return,data,&packet) { return false }
    if packet.mode==0 { return true }
    if !replication.journal {
        commit_studio(work_seat,packet)
        return true
    }
    if !grow_index(&studio_pending,studio_count+1) { notice("No memory for card transfer"); return true }
    studio_pending[studio_count]=packet
    studio_count+=1
    return true
}

commit_studio :: proc(id:u32,t:audio.Transfer) -> bool {
    if id==0 || int(id)>len(card_seats) || !audio.valid_transfer(t) { return false }
    if t.mode<69 {
        playing:=(t.mode-65)&1!=0
        if !playing && monitor_owner!=id { return false }
        monitor_owner=playing ? id : 0
    }
    audio.apply_transfer(&studio_return,t,&card_seats[id-1])
    return true
}

send_studio :: proc(r:draw.Ring) -> bool {
    for t in studio_pending[:studio_count] {
        msg:struct { tag,seat,size:u32le, body:audio.Transfer }
        msg.tag,msg.size,msg.body=0x31434d46,size_of(audio.Transfer),t
        bytes:=transmute([size_of(msg)]byte)msg
        if draw.submit(r,.World_Event,bytes[:12+size_of(audio.Transfer)])!=.None { return false }
    }
    studio_count=0
    return true
}

// A handoff is one ordered Use. Resolve the player from the acting
// seat's eye and the current scene, never a client-supplied recipient.
give_card :: proc(w:^Actor_World,eye,ray:Vec,press:bool) -> cstring {
    if replication.carry_pose==nil || work_seat==0 || int(work_seat)>len(card_seats) { return nil }
    src:=&card_seats[work_seat-1]
    if !src.occupied { return nil }
    best:=f32(2.9)
    dst:^audio.Hand
    for &candidate,i in card_seats {
        if u32(i+1)==work_seat { continue }
        target,_,_:=replication.carry_pose(u32(i+1))
        delta:=target-eye
        delta.y-=0.43
        t:=dot(delta,ray)
        miss:=delta-ray*t
        if t<=0 || t>=best || length(delta)>2.9 || abs(miss.y)>0.75 ||
           miss.x*miss.x+miss.z*miss.z>cfg.MOVE_RADIUS*cfg.MOVE_RADIUS { continue }
        hit:Hit
        if trace(&w.scene,eye,delta,&hit) { continue }
        best,dst=t,&candidate
    }
    if dst==nil { return nil }
    if dst.occupied { return "Their hand already holds a cartridge" }
    if press { dst^=src^; src^={} }
    return "E   Hand over cartridge"
}

// Only a populated reader needs a synth and delay line. Each socket keeps
// its own transport. The case and its inserted cards move with the mixer.
Card_Deck :: struct {
    bay: [3]audio.Hand,
    patch: audio.Performance,
    defaults:studio.Network,
    program:studio.Program,
    player:studio.Synth,
    playing: bool,
    started:u64,
}

has_deck :: proc(a:^Actor) -> bool {
    return a.kind==.Board && a.flags & archive.PANEL_SUM!=0 && a.flags & archive.STITCH_RETURN!=0
}

seat_card :: proc(deck:^Card_Deck,k:int,held:^audio.Hand) {
    held^,deck.bay[k]=deck.bay[k],held^
    deck.playing=false
    deck.started=studio_tick
    deck.patch=audio.initial()
    // A performance supplies a full patch. Independent cards override
    // only their own track data or voices until physically pulled out.
    from_image:=false
    for i in ([3]int{2,0,1}) {
        bay:=&deck.bay[i]
        if !bay.occupied { continue }
        if len(bay.image)!=0 {
            if !studio.thaw(bay.image,i,&deck.program,&deck.patch,audio_memory) { return }
            from_image=true
        } else {
            audio.load_card(&deck.patch,bay.card)
            if i!=0 { from_image=false }
        }
    }
    if !from_image {
        if !studio.compile(&deck.defaults,deck.patch.instrument,&deck.program,audio_memory) { return }
    }
    if !studio.ready(&deck.player,&deck.program,true,audio_memory) { return }
    deck.playing=deck.bay[0].occupied || deck.bay[2].occupied
}

deck_origin :: proc(a:^Actor) -> Vec {
    return rack_center(a)+a.offset+a.axis*0.095+Vec{0,0.81,0}
}

deck_action :: proc(a:^Actor,eye,ray:Vec,press:bool) -> cstring {
    if !has_deck(a) || hand.active || lead!=0 || work_seat==0 || int(work_seat)>len(card_seats) { return nil }
    carried_card:=&card_seats[work_seat-1]
    b:=boards[a.port]
    right:=Vec{a.axis.z,0,-a.axis.x}
    d:=dot(a.axis,ray)
    if d>=-0.01 { return nil }
    p:=deck_origin(a)-eye
    t:=dot(a.axis,p)/d
    if t<0 || t>2.9 { return nil }
    hit:=ray*t-p
    k:=int(clamp(dot(hit,right)/0.415+1.5,0,2))
    if carried_card.occupied {
        k=carried_card.card.kind
    } else {
        // Include the label strip above the slot. Leave the faders, pull
        // handle and jack field below the reader available to Use.
        if hit.y < -0.15 || hit.y>0.43 || abs(dot(hit,right))>0.67 || b.deck==nil || !b.deck.bay[k].occupied { return nil }
    }
    if press {
        if b.deck==nil {
            b.deck=cast(^Card_Deck)room_memory(size_of(Card_Deck))
            if b.deck==nil { return "Cannot allocate card reader" }
            b.deck^={}
        }
        seat_card(b.deck,k,carried_card)
        return "Card changed"
    }
    insert:=([3]cstring{"E   Insert Song","E   Insert Instrument","E   Insert Performance"})
    eject:=([3]cstring{"E   Take Song","E   Take Instrument","E   Take Performance"})
    if !carried_card.occupied { return eject[k] }
    if b.deck!=nil && b.deck.bay[k].occupied { return "E   Swap cartridge" }
    return insert[k]
}

CARD_PIECES :: 12

// Reuse the cable renderer's unit block and material. A card is visible
// edge-on in the slot, label facing the player when carried.
draw_card :: proc(r:draw.Ring,id:u32,options:draw.Options,k:int,pos,front:Vec,held:bool) -> bool {
    if !bind_material(r,0,options) { return false }
    batch,ok:=scene_batch(r,id,CARD_PIECES,0,options)
    if !ok { return false }
    right:=Vec{front.z,0,-front.x}
    up:=linalg.cross(front,right)
    colors:=[3]u32{0xff5ea5f7,0xffe5cf42,0xff80df9c}
    ink:=colors[k]
    it:=draw.instance({})
    q:=sqrt(max(0,2+2*front.z))
    it.rot=q<0.0001 ? {0,1,0,0} : {0,front.x/q,0,q*0.5}
    for i in 0..<CARD_PIECES {
        p,size:Vec
        switch i {
        case 0: size={0.298,0.215,0.042}; it.tint=0xff2d2927
        case 1: p={0,0.006,0.023}; size={0.254,0.130,0.005}; it.tint=ink
        case 2: p={0,0.098,0}; size={0.305,0.024,0.050}; it.tint=ink
        case 3: p={-0.04,0.032,0.027}; size={0.14,0.020,0.005}; it.tint=0xff302823
        case 4: p={-0.063,-0.010,0.027}; size={0.094,0.011,0.005}; it.tint=0xff302823
        case: p={f32(i-8)*0.034,-0.112,0}; size={0.021,0.032,0.009}; it.tint=0xff649fcd
        }
        if held {
            it.pos=pos+(right*p.x+up*p.y+front*p.z)*0.62
            it.scale=size*0.62
        } else {
            it.pos=pos+right*p.x+front*p.y+up*p.z
            it.scale={size.x,size.z,size.y}
        }
        draw.push(&batch,it)
    }
    return draw.finish(&batch)==.None
}

draw_reader :: proc(r:draw.Ring,id:u32,options:draw.Options,a:^Actor,cam:^draw.Camera,show_hand:bool) -> bool {
    if deck:=boards[a.port].deck; deck!=nil {
        right:=Vec{a.axis.z,0,-a.axis.x}
        for card,k in deck.bay {
            if !card.occupied { continue }
            p:=deck_origin(a)+right*(0.415*f32(k-1))-a.axis*0.022
            if !draw_card(r,id,options,k,p,a.axis,false) { return false }
        }
    }
    if !show_hand { return true }
    if !draw_outputs(r,id,options) { return false }
    for &other,i in card_seats {
        if !other.occupied || u32(i+1)==work_seat || replication.carry_pose==nil { continue }
        eye,gaze,yaw:=replication.carry_pose(u32(i+1))
        p:=eye+gaze*0.52+Vec{sine(yaw+HALF_PI)*0.34,-0.45,-sine(yaw)*0.34}
        if !draw_card(r,id,options,other.card.kind,p,facing(yaw),true) { return false }
    }
    if work_seat==0 || int(work_seat)>len(card_seats) || board_io.focused || session.editing { return true }
    carried_card:=&card_seats[work_seat-1]
    if !carried_card.occupied { return true }
    right:=Vec{sine(cam.yaw+HALF_PI),0,-sine(cam.yaw)}
    f:=facing(cam.yaw)*sine(cam.pitch+HALF_PI)+Vec{0,sine(cam.pitch),0}
    p:=cam.pos+f*0.46+right*0.35-linalg.cross(right,f)*0.25
    return draw_card(r,id,options,carried_card.card.kind,p,-facing(cam.yaw-0.42),true)
}
