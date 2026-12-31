package player

import "core:encoding/json"
import "core:fmt"
import "core:os"
import "core:slice"
import "core:strings"
import wire "../../../../core/network/stitch"
import "core:time"
import q "../../../../core/network/quic"
import w "../../../../core/wasm"
import session "../../../../shared/session"
import "../installed"

// At most one tick is speculative. The authority holds the previous state
// and that tick's input until a complete validated reply arrives.
Delegation :: struct {
    client:q.Client,
    cert:cstring,
    header:[size_of(wire.Reply)]byte,
    expanded,candidate:[dynamic]byte,
    rest:[]byte,
    frame:[dynamic]byte,
    response:[dynamic]byte,
    state:[dynamic]byte,
    pending:[dynamic]w.Event,
    next,confirmed,committed,sequence:u32,
    started:time.Tick,
    reading_body,ready:bool,
}

disconnect :: proc(r:^Delegation) {
    if r==nil {return}
    q.close(&r.client)
    delete(r.cert)
    delete(r.frame)
    delete(r.response)
    delete(r.expanded)
    delete(r.candidate)
    delete(r.state)
    delete(r.pending)
    free(r)
}

delegate :: proc(d:^Desktop,i:u32,dir:string) -> (why:string) {
    if d==nil || !d.standalone || i>=u32(len(d.slots)) {return "expected a local Stitch pane"}
    return place_executor(d,dir,int(i))
}

// Only the viewer handling the local drop can place a shared pane.
// The grant and checkpoint never enter the room document.
drop_executor :: proc(d:^Desktop,path:string) -> string {
    if is_pattern_drop(path) {
        if d==nil || d.canvas.board==0 || d.focus<=0 {return "focus a shared Stitch monitor first"}
        bytes,why:=read_pattern_drop(path)
        if why!="" {return why}
        delete(d.score_drop)
        d.score_drop=bytes
        d.root.guest.files["mnt/pin/drop.bin"]=d.score_drop[:]
        append(&d.root.controls.events,w.Event(w.Open_Route("/canvas/drop")))
        return ""
    }
    if os.base(path)!="grant.json" {return "expected a pattern, MIDI, .fur or grant.json"}
    if d==nil || d.canvas.board==0 || d.focus<=0 {return "focus a shared Stitch monitor first"}
    return place_executor(d,os.dir(path),-1)
}

place_executor :: proc(d:^Desktop,dir:string,port:int) -> (why:string) {
    grant:Grant
    data,err:=os.read_entire_file(fmt.tprintf("%s/grant.json",dir),context.temp_allocator)
    if err!=nil || json.unmarshal(data,&grant,.JSON,allocator=context.temp_allocator)!=nil ||
       grant.origin!="" || grant.ticket=={} || grant.port<1 || grant.port>65535 ||
       !wire.private_host(grant.host) {return "invalid native executor grant"}
    if grant.library != system_digest { return "executor system library mismatch" }
    match:=-1
    for slot,j in d.slots {
        if port>=0 && j!=port {continue}
        pane:=&d.panes[j]
        if slot.state!=session.LIVE || slot.secret || slot.paused || pane.remote!=nil ||
           pane.terminal!={} || pane.guest==nil || !pane.guest.ring {continue}
        app:=d.display.apps[slot.app]
        if !movable(app) || grant.id!=app.info.id || grant.digest!=app.image.expected {continue}
        if match>=0 {return "ambiguous executor grant"}
        match=j
    }
    if match<0 {return "executor grant does not match a live movable pane"}
    i:=u32(match)
    pane:=&d.panes[i]
    app:=d.display.apps[d.slots[i].app]
    r:=new(Delegation)
    defer if why!="" {disconnect(r)}
    cert:=fmt.caprintf("%s/host.crt",dir)
    r.cert=cert
    fingerprint:[32]byte
    if q.fb_quic_certificate(cert,&fingerprint[0])!=1 || fingerprint!=grant.certificate {return "executor identity mismatch"}
    s:=pane.guest
    state:=checkpoint(s,pane.checkpoint)
    if !state_valid(state) {return "pane has no valid checkpoint"}
    append(&r.state,..state)
    ip:=strings.clone_to_cstring(grant.host,context.temp_allocator)
    if !q.dial(&r.client,grant.port,cert,ip=ip,path=EXECUTE) {return "cannot connect executor"}
    h:=Hello{ticket=grant.ticket,digest=grant.digest,library=grant.library,width=u32le(s.offer.width),height=u32le(s.offer.height),
        features=u32le(d.adapter.features),texture_edge=u32le(d.adapter.texture_edge),storage_bytes=u32le(d.adapter.storage_bytes)}
    for n,j in d.adapter.device_profile {h.profile[j]=u32le(n)}
    hello:=transmute([size_of(Hello)]byte)h
    bindings := library_bindings(s)
    defer delete(bindings)
    if !send_bytes(&r.client,hello[:]) || !send_bytes(&r.client,packet(&r.frame,s.tick,bindings,r.state[:])) {
        return "cannot send executor checkpoint"
    }
    r.next,r.started,r.rest=s.tick,time.tick_now(),r.header[:]
    r.confirmed,r.sequence=s.tick,s.sequence
    pane.remote=r
    fmt.println("delegating",app.info.id,"port",i,"tick",s.tick)
    return ""
}

remote_tick :: proc(d:^Desktop,i:u32) -> string {
    pane:=&d.panes[i]
    s,r,c:=pane.guest,pane.remote,&pane.controls
    for {
        if len(r.rest)>0 && !q.read_into(&r.client,&r.rest,false) {
            deadline:=time.Second if r.ready else 5*time.Second
            if r.client.failed || r.client.finished || time.tick_since(r.started)>deadline {return "executor offline"}
            return ""
        }
        reply:=transmute(wire.Reply)r.header
        if !r.reading_body {
            if !wire.valid(reply,r.next,s.tx.size,len(r.state),!r.ready) {return "invalid executor reply"}
            if resize(&r.response,int(reply.bytes)+int(reply.state))!=nil {return "executor reply allocation"}
            r.rest,r.reading_body=r.response[:],true
            continue
        }
        body,ok:=wire.decode(reply,r.response[:],r.state[:],&r.expanded,&r.candidate)
        state:=r.candidate[:]
        if !ok || !state_valid(state) {return "bad executor reply"}
        if !r.ready {
            if !slice.equal(state,r.state[:]) {return "checkpoint changed during transfer"}
            r.ready=true
            d.slots[i].flags|=1<<8
            announce(d,i)
            fmt.println("delegated",i,"tick",s.tick)
        } else {
            tx,err:=w.accept_tx(s,r.next-1,body)
            if err!="" {return err}
            if why:=record(&pane.stream,s,tx);why!="" {return why}
            clear(&r.pending)
            r.state,r.candidate=r.candidate,r.state
            r.confirmed,r.sequence=s.tick,s.sequence
            r.committed+=1
            if r.committed==1 {fmt.println("executor first frame",i,"bytes",len(tx))}
        }
        break
    }
    if why:=w.receive(s,{events=c.events[:],modifiers=c.modifiers});why!="" {return why}
    rx:=w.arena(s)[s.input:][:s.rx_bytes]
    if !send_bytes(&r.client,packet(&r.frame,s.tick,rx,nil)) {return "executor send failed"}
    append(&r.pending,..c.events[:s.received])
    consume(c,s.received)
    r.next,r.started,r.rest,r.reading_body=s.tick+1,time.tick_now(),r.header[:],false
    return ""
}

resume_local :: proc(d:^Desktop,i:u32,reason:string) -> string {
    pane,slot:=&d.panes[i],&d.slots[i]
    r:=pane.remote
    pane.remote=nil
    defer disconnect(r)
    fmt.println("returning pane",i,reason,"committed",r.committed)
    slot.flags &~= u32(1<<8)
    if r.ready {
        restored:Pane
        app:=d.display.apps[slot.app]
        bindings := library_bindings(pane.guest)
        defer delete(bindings)
        if err:=open_executor(&restored,d.root.guest.linked.init!=nil,d.display.system,app,slot.size,d.adapter,r.state[:],r.confirmed,bindings); err!="" {
            stop(&restored)
            return err
        }
        next:=restored.guest
        next.sequence=r.sequence
        release(&pane.stream)
        w.close(pane.guest)
        free(pane.guest)
        installed.release(&pane.program)
        pane.guest,pane.checkpoint,pane.parameter=next,restored.checkpoint,restored.parameter
        pane.program=restored.program
        prior:=slot.epoch
        slot.epoch=session.allocate(&d.next)
        if slot.epoch==0 {return "no surface epoch"}
        session.renew(&d.graph,i,prior,slot.epoch)
        fmt.println("resumed",i,"tick",next.tick,"pending",len(r.pending))
        slot.attached,slot.state=false,session.BOOTING
    }
    if len(r.pending)>0 {
        append(&r.pending,..pane.controls.events[:])
        delete(pane.controls.events)
        pane.controls.events,r.pending=r.pending,nil
    }
    announce(d,i)
    return ""
}
