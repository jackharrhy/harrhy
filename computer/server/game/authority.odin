// Only the clock thread enters the game. HTTP admission shares the room lock.
package game

import "../../engine/docstore"

import audio "../../sdk/odin/audio"
import canvas "../../sdk/odin/canvas"
import actions "../../sdk/odin/actions"

import "core:crypto"
import "core:encoding/hex"
import "core:encoding/endian"
import "core:fmt"
import "core:os"
import "core:mem"
import "core:strings"
import "core:sync"
import "core:time"
import "core:thread"

import a "../../core/assets"
import n "../../core/network"
import ws "../../core/network/socket"
import q "../../core/network/quic"
import w "../../core/wasm"

Request :: struct {
	peer: ^n.Peer,
	packet: []byte,
	result: n.Message,
	done: bool,
	wait_tick,window: u64,
}

interrupted: bool

options :: proc(seats, viewer, seed: u32, marker: u32 = 0, hosted := false) -> string {
    route := " hosted = true" if hosted else ""
    return fmt.aprintf("%s%d viewer = %d spawn_seed = %d start_marker = %d%s%s","{ players = ",seats,viewer,seed,marker,route," }")
}

Authority :: struct {
    pins: Pin_Log,
    entities: []byte, // Borrowed until the next machine step.
    canvas_store: docstore.Store,
    profile_canvas: bool,
    base, base_preview: []byte,
    base_room: string,
    base_hash, preview_hash, saved_hash: n.Digest,
    saved_revision, live_revision: u32,
    notes: []Note_Upload,
    transfers: []Field_Upload,
    fields: map[u64][]byte,
    receipts: ^map[u64]Receipt,
    append_note: proc(seat:u32,req:[]byte)->int,
	lock: sync.Mutex,
	waiting: [dynamic]^Request,
	stopping, started: bool,
	reset: []bool,
	tickets: []n.Digest,
	hosted: Hosted_Room,
	spawn_seed, marker: u32,
	world: n.Session,
	machine: ^w.Session,
	command: ^n.Input,
}

authenticate :: proc(data: rawptr, player: u32, ticket: n.Digest) -> bool {
	s := (^Authority)(data)
	key := ticket
	return player > 0 && int(player) <= len(s.tickets) &&
	       crypto.compare_constant_time(s.tickets[player-1][:],key[:]) == 1
}

accept :: proc(data: rawptr, input: n.Message) -> (n.Digest, n.Status) {
	s := (^Authority)(data)
	if input.action > STUDIO_ACTION { return {}, .Malformed }
	if input.action==11 && input.argument!=0 && (input.argument>>16>1 || actions.slot(input.argument&65535)==0) { return {}, .Malformed }
    if input.action==14 && (input.argument>1023 || actions.edit_slot(input.argument&255)==0) { return {}, .Malformed }
    document_edit:=false
    if s.profile_canvas && input.action==STUDIO_ACTION { fmt.eprintf("canvas trace phase=step tick=%d us=%d\n",input.tick,time.time_to_unix_nano(time.now())/1000) }
    grouped:=input.player==0 && input.action==STUDIO_ACTION && input.subject>0
    restoring:=input.tick==1 && input.player==0 && input.action==STUDIO_ACTION && !grouped
    if restoring || grouped {
        s.machine.files[STUDIO_PATH]=s.fields[input.tick]
    } else if has_payload(input.action) {
        if input.player==0 || input.player>u32(len(s.transfers)) { return {},.Denied }
        pending:=&s.transfers[input.player-1]
        if pending.generation!=s.world.members[input.player].generation ||
           len(pending.bytes)!=int(input.argument) { return {},.Malformed }
        if input.action==STUDIO_ACTION {
            if input.subject!=0 || input.revision!=0 { return {},.Malformed }
            document_edit=canvas.batch(pending.bytes[:])
            switch {
            case document_edit:
            case len(pending.bytes)==size_of(audio.Transfer):
                raw:[size_of(audio.Transfer)]byte
                copy(raw[:],pending.bytes[:])
                if !audio.valid_transfer(transmute(audio.Transfer)raw) { return {},.Malformed }
            case len(pending.bytes)==size_of(audio.Eject):
                raw:[size_of(audio.Eject)]byte
                copy(raw[:],pending.bytes[:])
                if !audio.valid_eject(transmute(audio.Eject)raw) { return {},.Malformed }
            case: return {},.Malformed
            }
        } else if input.subject>1 || len(pending.bytes)<56 || (len(pending.bytes)-16)%20!=0 { return {},.Malformed }
        s.machine.files[payload_path(input.action)]=pending.bytes[:]
        s.fields[input.tick]=pending.bytes[:]
        pending^={}
    }
    s.command^ = n.input(input)
    record_pins(&s.pins,s.machine.files)
	tx, why := w.step(s.machine,{},max(u64))
	if why != "" {
		fmt.eprintln("game tick",input.tick,why)
		return {}, .Fault
	}
	state, found := w.world_event(tx,n.STATE_TAG)
	frame, valid := n.world_frame(state)
    if !found || !valid || frame.tick != input.tick { return {}, .Fault }
    // The FBS1 decision includes the game's distance and visibility checks.
    if grouped {
        // The simulation checked reach and note ownership for every gesture.
        // Only accepted edits enter the shared durable transaction.
        if int(input.subject)>len(state)-len(frame.entities) { return {},.Fault }
        results:=state[len(state)-int(input.subject):]
        data:=s.fields[input.tick]
        edits:=make([dynamic]byte,0,len(data),context.temp_allocator)
        for result in results {
            size:=endian.unchecked_get_u32le(data[4:])
            if result==1 { append(&edits,..data[8:8+size]) }
            data=data[8+size:]
        }
        if len(edits)>0 && !save_canvas(s,input,edits[:]) { return {},.Fault }
    } else if document_edit {
        if frame.decision==0 && !save_canvas(s,input,s.fields[input.tick]) { return {},.Fault }
    }
    if s.receipts!=nil {
        s.live_revision=frame.revision
        if receipt,ok:=s.receipts^[input.tick]; ok && receipt.saved {
            s.saved_revision=s.live_revision
            s.saved_hash=receipt.digest
        }
    }
    s.entities=frame.entities
    locate(s.hosted.seats,frame)
    if s.hosted.id != "" { portal_contacts(s.hosted.seats,tx) }
    return a.digest(state), .OK
}

save_canvas :: proc(s:^Authority,input:n.Message,edits:[]byte) -> bool {
    start:time.Tick
    if s.profile_canvas { start=time.tick_now() }
    if !docstore.save(&s.canvas_store,edits,u32(s.machine.max_file)) {
        fmt.eprintln("cannot save Canvas",s.canvas_store.path)
        return false
    }
    if s.profile_canvas && s.canvas_store.last_write!=0 {
        fmt.eprintf("canvas trace phase=saved tick=%d us=%d\n",input.tick,time.time_to_unix_nano(time.now())/1000)
        fmt.eprintf("canvas commit tick=%d bytes=%d ms=%.4f gestures=%d\n",input.tick,s.canvas_store.last_write,
                    time.duration_milliseconds(time.tick_since(start)),max(1,input.subject))
    }
    return true
}

// Take consecutive ready gestures at the same board on the ordinary game tick.
group_canvas :: proc(s:^Authority,next:u64) -> bool {
    staged:=make([dynamic]n.Message,0,len(s.waiting),context.temp_allocator)
    board,total:=u32(0),0
    for req in s.waiting {
        m,status:=n.decode(req.packet)
        if status!=.OK || restricted(s,req.peer,m) || m.action!=STUDIO_ACTION || m.subject!=0 || m.revision!=0 { break }
        input,fresh:=n.prepare_input(&s.world,req.peer,m)
        if !fresh || int(m.player)>len(s.transfers) { break }
        // A connection waits for its receipt before submitting again.
        duplicate:=false
        for earlier in staged { if earlier.player==m.player { duplicate=true; break } }
        if duplicate { break }
        upload:=&s.transfers[m.player-1]
        rows:=upload.bytes[:]
        if upload.generation!=req.peer.generation || len(rows)!=int(m.argument) ||
           total+8+len(rows)>int(s.machine.max_file) || !canvas.batch(rows) { break }
        target:=u32(canvas.record(rows).board)
        if board!=0 && board!=target { break }
        board=target
        total+=8+len(rows)
        append(&staged,input)
    }
    if len(staged)<2 { return false }
    data:=make([]byte,total)
    tail:=data
    for input in staged {
        upload:=&s.transfers[input.player-1]
        endian.unchecked_put_u32le(tail,input.player)
        endian.unchecked_put_u32le(tail[4:],input.argument)
        tail=tail[8+copy(tail[8:],upload.bytes[:]):]
        clear(&upload.bytes)
    }
    s.fields[next]=data
    tick:=n.Message{kind=.Input,tick=next,action=STUDIO_ACTION,argument=u32(total),subject=u32(len(staged))}
    tick.digest,tick.status=accept(s,tick)
    if tick.status!=.OK {
        s.world.failed=true
    } else {
        append(&s.world.journal,tick)
        for input in staged { n.acknowledge(&s.world,input) }
    }
    for req in s.waiting[:len(staged)] { req.result,req.done=tick,true }
    copy(s.waiting[:],s.waiting[len(staged):])
    resize(&s.waiting,len(s.waiting)-len(staged))
    return true
}

disconnect :: proc(data: rawptr, peer: ^n.Peer) {
	s := (^Authority)(data)
	sync.mutex_lock(&s.lock)
	defer sync.mutex_unlock(&s.lock)
	for i := len(s.waiting)-1; i >= 0; i -= 1 {
        if s.waiting[i].peer == peer { ordered_remove(&s.waiting,i) }
    }
    if peer.player != 0 && s.world.members[peer.player].generation == peer.generation {
		s.reset[peer.player-1] = true
		if s.hosted.seats != nil { reset_earshot(&s.hosted.seats[peer.player-1],false); s.hosted.roster+=1 }
	}
}

// Recheck at commit as well as enqueue, including grouped Studio edits.
restricted :: proc(s: ^Authority, peer: ^n.Peer, m: n.Message) -> bool {
    if peer.player == 0 || s.hosted.seats == nil { return false }
    seat := &s.hosted.seats[peer.player-1]
    if !seat.guest || (peer.hosted && editing(seat) && s.world.members[peer.player].generation == peer.generation) { return false }
    return (m.kind == .Input && (m.action < 11 || m.action > 13 || (m.action == 11 && m.argument&65535 == actions.Palette))) ||
           (m.kind == .Read && (m.action == DOC_NOTE || m.action == DOC_FIELD))
}

// Caller holds the authority lock. Keep the request and packet alive until
// advance completes an input or disconnect removes it from the clock queue.
// A live read can be retried after wait_tick without blocking other peers.
submit :: proc(s:^Authority, req:^Request, attachment:^[]byte) -> n.Packet {
    peer,packet := req.peer,req.packet
    req.done,req.wait_tick = true,0
    fault := n.encode({status=.Fault})
	if s.stopping { return fault }
	m, status := n.decode(packet)
	if status != .OK { return n.encode({status=status}) }
	if m.kind == .Read && (m.action == PRESENCE || m.action == NAME || m.action == TRAVEL) {
		return n.encode(presence(s,peer,m))
	}
	if restricted(s,peer,m) { return n.encode({status=.Denied}) }
    if m.kind==.Read && (m.action==DOC_MAP || m.action==DOC_MOUNT || m.action==DOC_BASE || m.action==DOC_STATUS || m.action==DOC_NOTE || m.action==DOC_SAVE || m.action==DOC_FIELD || m.action==DOC_FETCH) && s.append_note!=nil {
        return n.encode(document_request(s,peer,m,attachment))
    }
    if m.kind == .Input {
		if peer.player == 0 { return n.encode({status=.Denied}) }
		req.done = false
        if s.profile_canvas && m.action==STUDIO_ACTION { fmt.eprintf("canvas trace phase=queue seat=%d seq=%d us=%d\n",peer.player,m.sequence,time.time_to_unix_nano(time.now())/1000) }
		append(&s.waiting,req)
        return n.encode({status=.Pending})
    }
    if m.kind==.Read && m.action==n.STATE_TAG {
        if m.status!=.OK || peer.player==0 || m.player!=peer.player ||
           s.world.members[peer.player].generation!=peer.generation {return n.encode({status=.Denied})}
        return n.encode({kind=.Read,action=n.STATE_TAG,player=peer.player,sequence=peer.generation,argument=u32(s.hosted.id!="")})
    }
    if m.kind==.Read && m.action==LIVE_READ {
        batch:=m.argument==n.JOURNAL
        if batch {m.argument=0}
        m.action=0
        query:=n.encode(m)
        answer:=n.handle(&s.world,peer,query[:],{s,authenticate,accept})
        edge:=u64(len(s.world.journal))
        if answer.status==.Pending && m.tick==edge+1 {req.wait_tick=m.tick}
        if answer.status!=.OK {return n.encode(answer)}
        if batch {
            count:=n.journal_offer(int(edge-m.tick+1),req.window)
            if edge>m.tick || mounts_changed(s,m.tick) {
                if attachment==nil {return fault}
                rows:=make([]byte,count*n.ROW,context.temp_allocator)
                for entry,i in s.world.journal[m.tick-1:][:count] {
                    n.journal_write(rows[i*n.ROW:],entry,mounts_changed(s,entry.tick))
                }
                attachment^=rows
                return n.encode({kind=.Read,action=n.JOURNAL,tick=edge,argument=u32(len(rows))})
            }
        }
        answer.tick=edge
        return n.encode(answer)
    }
    // Authenticate the underlying tick read before selecting its device page.
    if m.kind == .Read && m.argument == PIN_READ {
        read := m
        with_document := m.action == DOC_FRAME && m.subject == 0 && m.revision == 0
        if with_document { read.action = 0 }
        read.argument,read.subject,read.revision = 0,0,0
        query := n.encode(read)
        grant := n.handle(&s.world,peer,query[:],{s,authenticate,accept})
        if grant.status != .OK { return n.encode(grant) }
        page := pin_page(&s.pins,m)
        if with_document && s.receipts != nil {
            receipt := s.receipts^[m.tick]
            if receipt.saved { page.action = DOC_SAVE }
            if len(receipt.preview)>0 {
                if attachment==nil || len(receipt.preview)>int(max(u32)) { return fault }
                page.sequence = u64(len(receipt.preview))
                attachment^ = receipt.preview
            }
        }
        return n.encode(page)
    }
	check := authenticate
	if peer.hosted { check = consume_grant }
	reply := n.handle(&s.world,peer,packet,{s,check,accept})
	if reply.status == .OK && m.kind == .Join {
		if s.hosted.seats != nil { reset_earshot(&s.hosted.seats[peer.player-1],true); s.hosted.roster+=1; reply.action = PRESENCE }
		reply.argument = u32(len(s.tickets))
		reply.subject = s.spawn_seed
        reply.revision = s.marker
		if peer.generation > 1 { s.reset[peer.player-1] = true }
		s.started = true
	}
	return n.encode(reply)
}

// Publication is atomic. Even a quiet world keeps falling, bouncing and
// animating. Disconnect clears held controls through the same ordered log.
advance :: proc(s: ^Authority) -> bool {
	sync.mutex_lock(&s.lock)
	defer sync.mutex_unlock(&s.lock)
	next := u64(len(s.world.journal))+1
	m := n.Message{kind=.Input,tick=next}
	for &reset, i in s.reset {
		if !reset { continue }
		reset = false
		m.player, m.action = u32(i+1), 11
		break
	}
	if m.player == 0 && len(s.waiting) > 0 {
        if len(s.waiting)>1 && group_canvas(s,next) { return !s.world.failed }
		req := s.waiting[0]
		ordered_remove(&s.waiting,0)
		queued, _ := n.decode(req.packet)
        if restricted(s,req.peer,queued) {
            req.result = {status=.Denied}
        } else {
            req.result = n.handle(&s.world,req.peer,req.packet,{s,authenticate,accept})
        }
		req.done = true
		if s.world.failed { return false }
		if u64(len(s.world.journal)) == next { return true }
	}
	m.digest, m.status = accept(s,m)
	if m.status != .OK { s.world.failed = true; return false }
	append(&s.world.journal,m)
	return true
}

stop :: proc(s: ^Authority) {
	sync.mutex_lock(&s.lock)
	defer sync.mutex_unlock(&s.lock)
	s.stopping = true
}

serve :: proc(machine: ^w.Session, command: ^n.Input, seed, marker: u32, pin: n.Digest, root: string, seats: u32, limit: u64, append_note:proc(seat:u32,req:[]byte)->int=nil, receipts:^map[u64]Receipt=nil, pane:=false, initial_preview:[]byte=nil, initial_room:string="", project_id:string="") -> string {
    s := Authority{world={cart=pin},machine=machine,command=command,spawn_seed=seed,marker=marker}
    s.profile_canvas=os.get_env("FB_CANVAS_BENCH",context.temp_allocator)=="1"
    defer { delete(s.canvas_store.path); docstore.destroy(&s.canvas_store) }
    s.receipts=receipts
    s.append_note=append_note
    if append_note!=nil {
        src:=machine.files["mnt/source"]
        if len(src)==0 { return "missing server world document" }
        s.base=make([]byte,len(src))
        copy(s.base,src)
        s.base_hash=a.digest(src)
        // The resolved project name also exists when --map was omitted.
        // Freeze it alongside the original document for late joiners.
        s.base_room=strings.clone(initial_room if initial_room!="" else string(machine.files["mnt/map"]))
        s.base_preview=initial_preview
        s.preview_hash=a.digest(initial_preview)
        s.saved_hash=s.base_hash
        s.notes=make([]Note_Upload,seats)
        s.transfers=make([]Field_Upload,seats)
        s.fields=make(map[u64][]byte)
    }
    defer delete(s.base)
    defer delete(s.base_room)
    defer delete(s.notes)
    defer {
        for t in s.transfers { delete(t.bytes) }
        delete(s.transfers)
        delete_key(&s.machine.files,FIELD_PATH)
        delete_key(&s.machine.files,STUDIO_PATH)
        for _,data in s.fields { delete(data) }
        delete(s.fields)
    }
    defer close_pins(&s.pins)
    defer n.destroy(&s.world)
    defer delete(s.waiting)
    if s.machine.dt == 0 { return "invalid game clock" }
    if append_note!=nil {
        path:=canvas_path(project_id,s.base_room)
        if err:=docstore.open(&s.canvas_store,path,u32(machine.max_file)); err!="" { return err }
        if len(s.canvas_store.fields)>0 {
            // Tick one stays immutable while the live document changes.
            data:=mem.slice_to_bytes(s.canvas_store.fields[:])
            s.fields[1]=make([]byte,len(data))
            copy(s.fields[1],data)
            m:=n.Message{kind=.Input,tick=1,action=STUDIO_ACTION,argument=u32(len(data))}
            m.digest,m.status=accept(&s,m)
            if m.status!=.OK { return "failed to restore Canvas" }
            append(&s.world.journal,m)
        }
    }
	period := time.Second*time.Duration(s.machine.dt)/300
	dir, issue := os.make_directory_temp("","computer-",context.allocator)
	if issue != nil { return "private invite directory" }
	defer delete(dir)
	defer os.remove_all(dir)
	s.tickets = make([]n.Digest,seats)
	defer delete(s.tickets)
	s.reset = make([]bool,seats)
	defer delete(s.reset)
	for &ticket in s.tickets { crypto.rand_bytes(ticket[:]) }
	listener := ws.Listener{data=&s}
	defer close_room(&s.hosted)
	if !pane {
		if issue := configure_room(&s,&listener,dir); issue != "" { return issue }
	}
	folder := strings.clone_to_cstring(root)
	defer delete(folder)
	if !ws.start(&listener,folder,int(seats)+len(s.hosted.seats)+4) { return "cannot listen on loopback" }
	defer ws.stop(&listener)
    cert := fmt.caprintf("%s/room.crt",dir)
    key := fmt.caprintf("%s/room.key",dir)
    defer delete(cert)
    defer delete(key)
    if os.write_entire_file(string(key),"",{.Read_User,.Write_User})!=nil {return "private room key file"}
    fingerprint:n.Digest
    if q.fb_quic_identity(cert,key,&fingerprint[0])!=1 {return "private room identity"}
    origin := strings.clone_to_cstring(listener.origin)
    defer delete(origin)
    ep:q.Endpoint
    hosted_origin:cstring
    interface_ip := "127.0.0.1"
    configured_ip := os.get_env("COMPUTER_QUIC_BIND",context.allocator)
    defer delete(configured_ip)
    if s.hosted.id!="" {
        if addr:=configured_ip; addr!="" {
            if !room_address(addr) {return "invalid room bind address"}
            interface_ip = addr
        }
        hosted_origin=strings.clone_to_cstring(s.hosted.origin)
    }
    bind := strings.clone_to_cstring(interface_ip)
    defer delete(bind)
    defer if hosted_origin!=nil {delete(hosted_origin)}
    sync.mutex_lock(&s.lock)
    s.hosted.certificate=fingerprint
    sync.mutex_unlock(&s.lock)
    if !q.start(&ep,bind,listener.port,cert,key=key,origin=origin,connections=max(2,seats*2),hosted_origin=hosted_origin) {
        return "cannot listen on room UDP port"
    }
    defer q.stop(&ep)
    room:=Room{authority=&s,endpoint=&ep}
    defer release_room(&room)
    hash:=string(hex.encode(fingerprint[:],context.temp_allocator))
	pane_client: ^thread.Thread
    defer if pane_client!=nil { thread.destroy(pane_client) }
    defer stop(&s)
	when ODIN_OS != .Windows { listen_for_exit() }
	if !pane { fmt.println("Computer local session",listener.origin,"tick",period) }
    invite_origin := fmt.tprintf("%s/",listener.origin)
    if interface_ip!="127.0.0.1" && interface_ip!="0.0.0.0" {
        invite_origin = fmt.tprintf("https://%s:%d/session",interface_ip,listener.port)
    }
    for &ticket,i in s.tickets {
        file := fmt.tprintf("%s/seat-%d.invite",dir,i+1)
		url := fmt.tprintf("%s#join=%d.%s.%s",invite_origin,i+1,string(hex.encode(ticket[:],context.temp_allocator)),hash)
		if os.write_entire_file(file,url,{.Read_User,.Write_User}) != nil { return "cannot write invite" }
        if pane {
            // The pane owns this server. Close its clock with the client pipe.
            path:=strings.clone(file)
            pane_client=thread.create_and_start_with_poly_data2(path,pin,owned_client)
        } else {
            fmt.printf("player play --join \"%s\"\n",file)
        }
	}
    return run_room(&room,period,limit)
}
