package player

import "core:encoding/json"
import "core:fmt"
import "core:os"
import "core:slice"
import "core:time"
import q "../../../../core/network/quic"
import w "../../../../core/wasm"
import "../session"
import "../installed"

// At most one tick is speculative. The authority holds the previous state
// and that tick's input until a complete validated reply arrives.
Delegation :: struct {
    client:q.Client,
    cert:cstring,
    header:[size_of(Packet)]byte,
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
    delete(r.state)
    delete(r.pending)
    free(r)
}

delegate :: proc(d:^Desktop,i:u32,dir:string) -> (why:string) {
    if d==nil || !d.standalone || i>=u32(len(d.slots)) {return "expected a local Stitch pane"}
    slot,pane:=&d.slots[i],&d.panes[i]
    if slot.state!=session.LIVE || slot.secret || slot.paused || pane.remote!=nil ||
       pane.terminal!={} || !pane.guest.ring {return "pane cannot move"}
    app:=d.display.apps[slot.app]
    if !movable(app) {return "requires a movable display cart"}
    grant:Grant
    data,err:=os.read_entire_file(fmt.tprintf("%s/grant.json",dir),context.temp_allocator)
    if err!=nil || json.unmarshal(data,&grant,.JSON,allocator=context.temp_allocator)!=nil ||
       grant.origin!="" || grant.id!=app.info.id || grant.digest!=app.image.expected || grant.ticket=={} {return "executor grant does not match pane"}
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
    if !q.dial(&r.client,grant.port,cert,path=EXECUTE) {return "cannot connect executor"}
    h:=Hello{ticket=grant.ticket,digest=grant.digest,width=u32le(s.offer.width),height=u32le(s.offer.height),
        features=u32le(d.adapter.features),texture_edge=u32le(d.adapter.texture_edge),storage_bytes=u32le(d.adapter.storage_bytes)}
    for n,j in d.adapter.device_profile {h.profile[j]=u32le(n)}
    hello:=transmute([size_of(Hello)]byte)h
    if !send_bytes(&r.client,hello[:]) || !send_bytes(&r.client,packet(&r.frame,s.tick,nil,r.state[:])) {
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
        if !q.read_into(&r.client,&r.rest,false) {
            deadline:=time.Second if r.ready else 5*time.Second
            if r.client.failed || r.client.finished || time.tick_since(r.started)>deadline {return "executor offline"}
            return ""
        }
        reply:=transmute(Packet)r.header
        if !r.reading_body {
            if u32(reply.tick)!=r.next || reply.state==0 || u32(reply.state)>s.tx.size ||
               u32(reply.bytes)>s.tx.size || (!r.ready && reply.bytes!=0) {return "invalid executor reply"}
            if resize(&r.response,int(reply.bytes)+int(reply.state))!=nil {return "executor reply allocation"}
            r.rest,r.reading_body=r.response[:],true
            continue
        }
        state:=r.response[int(reply.bytes):]
        if !state_valid(state) {return "bad executor checkpoint"}
        if !r.ready {
            if !slice.equal(state,r.state[:]) {return "checkpoint changed during transfer"}
            r.ready=true
            d.slots[i].flags|=1<<8
            announce(d,i)
            fmt.println("delegated",i,"tick",s.tick)
        } else {
            tx,err:=w.accept_tx(s,r.next-1,r.response[:int(reply.bytes)])
            if err!="" {return err}
            if why:=record(&pane.stream,s,tx);why!="" {return why}
            clear(&r.pending)
            clear(&r.state)
            append(&r.state,..state)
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
        next:=new(w.Session)
        app:=d.display.apps[slot.app]
        if err:=open_executor(next,d.display.system,app,slot.size,d.adapter,r.state[:],r.confirmed); err!="" {
            w.close(next)
            free(next)
            return err
        }
        next.sequence=r.sequence
        release(&pane.stream)
        w.close(pane.guest)
        free(pane.guest)
        installed.release(&pane.program)
        pane.guest,pane.checkpoint,pane.parameter=next,nil,nil
        slot.epoch=session.allocate(&d.next)
        if slot.epoch==0 {return "no surface epoch"}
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
