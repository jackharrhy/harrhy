// The room clock is the only reader of the endpoint. The packet loop never
// calls into game code. A peer may batch reads and uploads, but must await
// its input receipt before submitting the next command on that stream.
package game

import "core:sync"
import "core:time"
import n "../../core/network"
import q "../../core/network/quic"

Connection :: struct {
    peer: n.Peer,
    stream: u64,
    records: n.Records,
    pending: Request,
    blocked, subscribed, media_only: bool,
    ack:u64,
    payload:int,
    media:Media_Link,
}

Room :: struct {
    authority: ^Authority,
    endpoint: ^q.Endpoint,
    clients: map[u64]^Connection,
    base:n.Snapshot,
    next_track:u32,
}

detach :: proc(room:^Room,id:u64) {
    c := room.clients[id]
    if c == nil {return}
    release_media(room,id,c)
    disconnect(room.authority,&c.peer)
    delete_key(&room.clients,id)
    free(c)
}

release_room :: proc(room:^Room) {
    for id in room.clients {detach(room,id)}
    delete(room.base.bytes)
    delete(room.clients)
    room^ = {}
}

respond :: proc(room:^Room,id:u64,c:^Connection,packet:n.Packet,attachment:[]byte=nil) -> bool {
    reply := packet
    e := q.Event{kind=.Stream,peer=id,stream=c.stream,data=reply[:]}
    if !q.send(room.endpoint,e) {return false}
    if len(attachment)==0 {return true}
    e.data = attachment
    return q.send(room.endpoint,e)
}

process_record :: proc(room:^Room,id:u64,c:^Connection) -> bool {
    s := room.authority
    attachment: []byte
    sync.mutex_lock(&s.lock)
    reply := submit(s,&c.pending,&attachment)
    if !c.subscribed && c.peer.player!=0 {
        m,status:=n.decode(reply[:])
        c.subscribed=status==.OK && m.kind==.Read && m.action==n.STATE_TAG && m.status==.OK
        c.media_only=c.subscribed && m.subject==n.MEDIA_ONLY
    }
    sync.mutex_unlock(&s.lock)
    c.blocked = !c.pending.done || c.pending.wait_tick!=0
    return c.blocked || respond(room,id,c,reply,attachment)
}

relay_voice :: proc(room:^Room,peer:n.Peer,bytes:[]byte) {
    now:=time.tick_now()
    if !voice_input(room.authority,peer,bytes,now) {return}
    frame:n.Audible
    for id,c in room.clients {
        level:=voice_level(room.authority,peer,c.peer,now)
        if !n.speech_relay(&frame,bytes,peer.player,peer.generation,level) {continue}
        q.send(room.endpoint,{kind=.Datagram,peer=id,data=frame[:]})
    }
}

pump_room :: proc(room:^Room,timeout:time.Duration) -> bool {
    e,ok := q.next(room.endpoint,timeout)
    if !ok {return false}
    defer delete(e.data)
    if e.kind==.Open || e.kind==.Hosted {
        c := new(Connection)
        c.peer.hosted = e.kind==.Hosted
        c.payload = e.payload
        room.clients[e.peer] = c
        return true
    }
    c := room.clients[e.peer]
    if c==nil {return true}
    if e.kind==.Closed {detach(room,e.peer); return true}
    if e.kind==.Datagram {
        if c.subscribed && n.snapshot_confirm(e.data,c.peer.generation,room.base.tick) {
            c.ack=room.base.tick
        } else {relay_voice(room,c.peer,e.data)}
        return true
    }
    if e.kind!=.Stream && e.kind!=.Fin {return true}
    if c.stream==0 {c.stream=e.stream}
    if c.stream!=e.stream {
        if !receive_media(room,c,e) {
            q.send(room.endpoint,{kind=.Closed,peer=e.peer})
            detach(room,e.peer)
        }
        return true
    }
    valid := true
    rest := e.data
    for valid && len(rest)>0 {
        if c.blocked {valid=false; break}
        packet,ready := n.consume(&c.records,&rest)
        if !ready {break}
        c.pending = {peer=&c.peer,packet=packet,window=e.window,arrival=time.tick_now()}
        valid = process_record(room,e.peer,c)
    }
    if e.kind==.Fin && valid && !c.blocked && c.records.used==0 {
        q.send(room.endpoint,{kind=.Fin,peer=e.peer,stream=e.stream})
        detach(room,e.peer)
    } else if !valid || e.kind==.Fin {
        q.send(room.endpoint,{kind=.Closed,peer=e.peer})
        detach(room,e.peer)
    }
    return true
}

// Encode the delta before QUIC chooses the packet boundaries.
publish_entities :: proc(room:^Room) {
    s:=room.authority
    tick:=u64(len(s.world.journal))
    if tick==0 || len(s.entities)==0 {return}
    current,scratch:[]byte
    size:=n.entity_size(s.entities)
    for id,c in room.clients {
        if !c.subscribed || c.media_only || c.payload<=n.PAGE_HEADER ||
           s.world.members[c.peer.player].generation!=c.peer.generation {continue}
        if current==nil {
            current=make([]byte,size,context.temp_allocator)
            scratch=make([]byte,n.HEADER+size,context.temp_allocator)
            if !n.entity_write(current,s.entities,s.world.journal[tick-1],mounts_changed(s,tick)) {return}
        }
        frame:=n.snapshot_write(scratch,c.peer.generation,tick,current,room.base,c.ack)
        if len(frame)>0 {q.publish(room.endpoint,id,frame)}
    }
    if current!=nil && !n.snapshot_set(&room.base,tick,current) {room.base.tick=0}
}

tick_room :: proc(room:^Room) -> bool {
    if !advance(room.authority) {return false}
    publish_entities(room)
    for id,c in room.clients {
        if !c.blocked || !c.pending.done {continue}
        ok := false
        if c.pending.wait_tick!=0 {
            ok = process_record(room,id,c)
        } else {
            c.blocked = false
            ok = respond(room,id,c,n.encode(c.pending.result))
        }
        if !ok {detach(room,id)}
    }
    return true
}

// Packet processing stops at the tick deadline even under sustained traffic.
run_room :: proc(room:^Room,period:time.Duration,limit:u64) -> string {
    if period<=0 {return "invalid game clock"}
    for {
        sync.mutex_lock(&room.authority.lock)
        started:=room.authority.started
        sync.mutex_unlock(&room.authority.lock)
        if started {break}
        if sync.atomic_load(&interrupted) {return ""}
        pump_room(room,100*time.Millisecond)
        free_all(context.temp_allocator)
    }
    start := time.tick_now()
    room.authority.origin=start
    for tick:=u64(0); limit==0 || tick<limit; tick+=1 {
        for {
            if sync.atomic_load(&interrupted) {return ""}
            left := time.Duration(tick)*period-time.tick_since(start)
            if left<=0 || !pump_room(room,left) {break}
            free_all(context.temp_allocator)
        }
        if !tick_room(room) {return "authoritative game failed"}
        free_all(context.temp_allocator)
    }
    return ""
}
