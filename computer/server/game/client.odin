package game

import "controls"

import "core:encoding/endian"
import "core:encoding/hex"
import "core:fmt"
import "core:net"
import "core:os"
import "core:strconv"
import "core:strings"
import "core:time"
import a "../../core/assets"
import n "../../core/network"
import q "../../core/network/quic"
import w "../../core/wasm"

Client :: struct {
	socket: q.Client,
    wait_for_tick, hosted: bool,
    using playback: controls.Playback,
    room: [dynamic]byte,
	seats, revision, spawn_seed, marker: u32,
	confirmed: u64,
    studio_reply:u64, // Local request ticket, retained through catch-up and grouped replies.
    tickets:[dynamic]Canvas_Ticket,
    ack:Canvas_Ticket,
    peak,skipped,predicted:u64,
    forecast:controls.Forecast,
    presence, names: []byte,
    roster: u32,
    polled: time.Tick,
    started:time.Tick,
	command: n.Input,
	received: int,
    controls: controls.State,
    document_revision: u32,
    payloads: [dynamic][]byte,
}

// Permit only canonical literals. No URL resolution or implicit DNS
// lookup should change the interface we bind or the endpoint we dial.
room_address :: proc(value: string) -> bool {
    ip, ok := net.parse_ip4_address(value)
    return ok && net.address_to_string(ip) == value
}

join :: proc(c: ^Client, invite: string, pin: n.Digest, announce:=true, media_only:=false) -> string {
	raw, err := os.read_entire_file(invite,context.temp_allocator)
	if err != nil { return "cannot read seat file" }
    url := strings.trim_space(string(raw))
    endpoint, _, token := strings.partition(url,"#join=")
    scheme, _, address := strings.partition(endpoint,"://")
    authority, _, path := strings.partition(address,"/")
    ip, _, host := strings.partition(authority,":")
    route: cstring = "/session"
    switch {
    case scheme=="http" && ip=="127.0.0.1" && path=="": // local invitation
    case scheme=="https" && (path=="room" || path=="session") && room_address(ip):
        if path=="room" {
            route = "/room"
            c.controls.guest = true
        }
    case: return "invalid Computer room endpoint"
    }
	id, _, secret := strings.partition(token,".")
    key, _, hash := strings.partition(secret,".")
	port, valid := strconv.parse_uint(host,10)
	seat, known := strconv.parse_uint(id,10)
	request := n.Message{kind=.Join}
	_, decoded := hex.decode_into_buffer(transmute([]byte)key,request.digest[:])
	if !valid || port == 0 || port > 65535 || !known || seat < 1 || seat > 0xffff_ffff ||
	   !decoded || len(key) != 2*len(request.digest) { return "invalid invitation" }
	request.player = u32(seat)
	directory,_:=os.split_path(invite)
    cert := fmt.caprintf("%s/room.crt","." if directory=="" else directory)
    defer delete(cert)
    actual,expected:n.Digest
    _,valid_hash:=hex.decode_into_buffer(transmute([]byte)hash,expected[:])
    if !valid_hash || len(hash)!=2*len(expected) || q.fb_quic_certificate(cert,&actual[0])!=1 || actual!=expected {
        return "missing or mismatched room certificate"
    }
    address_c := strings.clone_to_cstring(ip,context.temp_allocator)
    if !q.dial(&c.socket,i32(port),cert,ip=address_c,path=route) {return "cannot connect to game over QUIC"}
	response := q.request(&c.socket,request)
	if response.status != .OK || response.kind != .Join || response.player != request.player {
		return fmt.tprintf("join refused (%v)",response.status)
	}
	if response.argument < response.player { return "invalid server roster" }
	c.seats, c.spawn_seed, c.marker = response.argument, response.subject, response.revision
	if response.digest != pin { return "game cartridge differs from server" }
    if response.action == PRESENCE { c.presence = make([]byte,c.seats); c.names = make([]byte,int(c.seats)*len(n.Digest)) }
	c.seat = response.player
    controls.start_playback(&c.playback,response.sequence,response.tick)
	for {
        part:=q.request(&c.socket,{kind=.Read,player=c.seat,action=DOC_MAP,subject=u32(len(c.room))})
        if part.status!=.OK { break }
        remaining:=int(part.argument)-len(c.room)
        if remaining<0 || int(part.subject)!=len(c.room) { return "invalid map name" }
        append(&c.room,..part.digest[:min(32,remaining)])
        if remaining<=32 { break }
    }
    lease:=q.request(&c.socket,{kind=.Read,player=c.seat,action=n.STATE_TAG,argument=n.MEDIA_ONLY if media_only else 0})
    if lease.status!=.OK || lease.kind!=.Read || lease.player!=c.seat ||
       lease.action!=n.STATE_TAG || lease.sequence==0 {return "missing entity generation"}
    if media_only && lease.subject!=n.MEDIA_ONLY {return "room requires entity replication"}
    c.hosted=lease.argument!=0
    c.socket.generation=lease.sequence
    if announce { fmt.println("joined seat",c.seat,"at tick",response.tick) }
	return ""
}

leave :: proc(c: ^Client) {
	q.close(&c.socket)
    for field in c.payloads { delete(field) }
    delete(c.tickets)
    delete(c.payloads)
    delete(c.names)
    delete(c.presence)
    delete(c.room)
    delete(c.journal.data)
	delete(c.pending)
	c^ = {}
}

queue :: proc(c: ^Client, event: w.Event) {
    m: n.Message
    #partial switch ev in event {
    case w.Key: m = controls.key(&c.controls, ev.code, ev.state, ev.mods, c.revision, c.document_revision)
    case w.Pointer: m = controls.pointer(&c.controls, ev.kind, ev.buttons, ev.delta.x, ev.delta.y, ev.wheel.y, c.revision)
    }
    controls.enqueue(&c.pending,c.seat,m)
}

LIVE_READ :: controls.LIVE_READ

// Only a dedicated guest worker may wait on the network. The native window
// polls this same cursor and yields on partial replies and attachments.
drive :: proc(c:^Client,next:u64,blocking,prefetch:bool) -> (n.Message,string) {
    p:=&c.playback
    if p.inflight.kind==.Join && len(c.socket.rest)==0 && (!n.journal_pending(&p.journal) || (p.starting && next>=p.edge)) {
        q.fill(&c.socket,0)
    }
    for {
        switch controls.advance(p,next,&c.socket.latest) {
        case .Ready: return p.frame,""
        case .Failed: return {},"journal receipt mismatch"
        case .Send:
            if has_payload(p.inflight.action) {
                if len(c.payloads)==0 {return {},"missing payload"}
                data:=c.payloads[0]
                ordered_remove(&c.payloads,0)
                ok:=upload_payload(c,data)
                delete(data)
                if !ok {return {},"payload upload failed"}
            }
            c.started=time.tick_now()
            if !q.write(&c.socket,p.inflight) {return {},"journal send failed"}
            if prefetch || !blocking {return {},""}
        case .Receive:
            m:n.Message
            ready:=true
            if blocking {m=q.wait_reply(&c.socket)} else {m,ready=q.poll(&c.socket)}
            if !ready {
                if time.tick_since(c.started)>5*time.Second {return {},"journal timeout"}
                return {},""
            }
            studio:=p.inflight.kind==.Input && p.inflight.action==STUDIO_ACTION
            if !controls.receive(p,next,m) {return {},fmt.aprintf("invalid journal reply (%v) at tick %d",m.status,next)}
            controls.observe(&p.music_clock,c.started._nsec/1000,time.tick_now()._nsec/1000,m)
            if studio {c.studio_reply=m.tick}
            if p.edge>next {c.peak=max(c.peak,p.edge-next)}
        case .Attachment:
            if !q.read_into(&c.socket,&p.unread,blocking) {
                if c.socket.failed || time.tick_since(c.started)>5*time.Second {return {},"incomplete journal window"}
                return {},""
            }
        }
    }
}

forecast_view :: proc(c:^Client,units:u32,behind:bool) {
    if controls.forecast(c.pending[:], units, behind, &c.forecast) {c.predicted += 1}
}

// Keep the simulation ordered even when more than one tick elapsed during
// a presentation. Board events have already been committed by w.step.
events_only :: proc(tx:[]byte)->bool {
    for row:=tx;len(row)>0; {
        if len(row)<8 || endian.unchecked_get_u16le(row)!=19 { return false }
        n:=(int(endian.unchecked_get_u32le(row[4:]))+23)&~15
        if n>len(row) { return false }
        row=row[n:]
    }
    return true
}

confirm_tick :: proc(c:^Client,reply:n.Message,state:[]byte) -> string {
    next:=reply.tick
    frame,valid:=n.world_frame(state)
    if !valid || frame.tick!=next || a.digest(state)!=reply.digest {
        return fmt.aprintf("world diverged on tick %d",next)
    }
    if reply.player==c.seat && reply.sequence!=0 { c.confirmed=reply.sequence }
    c.document_revision=frame.revision
    c.revision=c.document_revision
    return ""
}

step :: proc(data:rawptr,guest:^w.Session,input:w.Input,cost:u64)->([]byte,string) {
    c:=(^Client)(data)
    next:=u64(guest.tick)+1
    replay:=c.starting
    guest.received=0
    reply,issue:=drive(c,next,c.wait_for_tick,false)
    if issue!="" || reply.tick==0 { return nil,issue }
    if !replay { for event in input.events[c.received:] { queue(c,event) } }
    forecast_view(c,guest.dt,c.edge>next)
    guest.files["mnt/net/forecast"]=c.forecast[:]
    if next==1 && c.controls.guest { guest.files["mnt/net/visitor"]=transmute([]byte)string("\x01") }
    if len(c.presence)>0 && (next==1 || next>=c.edge && time.tick_since(c.polled)>=250*time.Millisecond) {
        roster: u32
        for i:=u32(0); i<c.seats; {
            row:=q.request(&c.socket,{kind=.Read,player=c.seat,action=PRESENCE,subject=i})
            if row.status!=.OK || row.subject!=i || row.argument!=c.seats { return nil,"invalid session presence" }
            if i==0 { roster = row.revision }
            i+=u32(copy(c.presence[i:],row.digest[:]))
        }
        if roster!=c.roster {
            for active,i in c.presence {
                if active==0 { continue }
                name:=q.request(&c.socket,{kind=.Read,player=c.seat,action=NAME,subject=u32(i)})
                if name.status!=.OK || name.subject!=u32(i) { return nil,"invalid session name" }
                copy(c.names[i*len(n.Digest):],name.digest[:])
            }
            c.roster=roster
            guest.files["mnt/net/names"]=c.names
        }
        c.polled=time.tick_now()
        guest.files["mnt/net/presence"]=c.presence
    }
    field:[]byte
    if has_payload(reply.action) {
        if reply.argument>guest.max_file { return nil,"payload exceeds file grant" }
        ok:bool
        field,ok=fetch_field(c,next,reply.argument)
        if !ok { return nil,"missing journal payload" }
        guest.files[payload_path(reply.action)]=field
    }
    defer if field!=nil { delete_key(&guest.files,payload_path(reply.action)); delete(field) }
    c.command=n.input(reply)
    tx,why:=w.step(guest,input,cost)
    if why!="" { return nil,why }
    c.received=len(input.events)-guest.received
    state,found:=w.world_event(tx,n.STATE_TAG)
    if !found { return nil,"missing world event" }
    if issue=confirm_tick(c,reply,state); issue!="" { return nil,issue }
    if c.studio_reply==next && len(c.tickets)>0 {
        c.ack=c.tickets[0]
        ordered_remove(&c.tickets,0)
        c.studio_reply=0
    }
    if !replay {
        if !n.journal_pending(&c.journal) && c.accepted.tick!=next+1 {
            if _,err:=drive(c,next+1,false,true); err!="" {return nil,err}
        }
    }
    if c.edge>next && events_only(tx) {
        c.skipped+=1
        return nil,""
    }
    return tx,""
}
