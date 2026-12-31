package player

import "base:runtime"
import "core:crypto"
import le "core:encoding/endian"
import "core:encoding/json"
import "core:fmt"
import "core:os"
import "core:slice"
import "core:time"
import "core:strings"
import a "../../../../core/assets"
import session "../../../../shared/session"
import q "../../../../core/network/quic"
import wire "../../../../core/network/stitch"
import "../../../../core/validator/rules"
import w "../../../../core/wasm"
import p "../presenter"

// The offer is a one-use capability. The executor chooses the program
// from its own verified catalog. Only the owner has a GPU and input devices.
Grant :: struct {
    id,origin,host:string,
    port:i32,
    digest,certificate,ticket,library:[32]byte,
}
Hello :: struct {
    ticket,digest,library:[32]byte,
    width,height,features,texture_edge,storage_bytes:u32le,
    profile:[16]u32le,
}
Packet :: struct {tick,bytes,state:u32le}
EXECUTE :: "/stitch/3"

movable :: proc(app:App) -> bool {
    // The initial transport carries display commands and input events.
    // The presenter can sample the resulting pixels. Inputs stay local.
    return session.movable(app.info.flags,app.inputs!="",len(app.image.mounts)!=0)
}

state_valid :: proc(state:[]byte) -> bool {
    return len(state)>0 && len(state)<=int(max(u32)) && rules.fe_marshal_validate({raw_data(state),u32(len(state))})==0
}

send_bytes :: proc(c:^q.Client,data:[]byte) -> bool {
    return q.send(&c.endpoint,{kind=.Stream,peer=c.peer,stream=c.stream,data=data})
}

packet :: proc(buf:^[dynamic]byte,tick:u32,body,state:[]byte) -> []byte {
    header:=transmute([size_of(Packet)]byte)Packet{u32le(tick),u32le(len(body)),u32le(len(state))}
    clear(buf)
    append(buf,..header[:])
    append(buf,..body)
    append(buf,..state)
    return buf[:]
}

open_executor :: proc(pane:^Pane,native:bool,sys:System,app:App,size:[2]u32,gpu:p.Adapter,state:[]byte,tick:u32,bindings:[]byte) -> string {
    image:=app.image
    image.mounts=[]w.Mount{{"mnt/resume/state.fgs1",state}}
    pane.guest=new(w.Session)
    s:=pane.guest
    if why:=select_executor(pane,app,native);why!="" {return why}
    graph: session.Graph
    defer session.destroy_graph(&graph)
    if !restore_bindings(&graph, bindings) { return "invalid library bindings" }
    if why:=boot(s,sys,image,size,gpu,graph=&graph); why!="" {return why}
    delete_key(&s.files,"mnt/resume/state.fgs1")
    s.tick=tick
    if !s.ring || !slice.equal(checkpoint(s,pane.checkpoint),state) {return "checkpoint was not restored exactly"}
    return ""
}

offer :: proc(sys:System,root,id:string,port:i32,origin,host:string) -> string {
    if !wire.private_host(host) {return "expected a private IPv4 interface"}
    catalog:=new(Display)
    defer discard_display(catalog)
    // The executor has no running compositor to lend its verified image
    // to the recursive catalog entry. Check the installed copy instead.
    compositor,read_error:=os.read_entire_file(fmt.tprintf("%s/play/stitch.wasm",root),context.allocator)
    if read_error!=nil {return "missing desktop compositor"}
    defer delete(compositor)
    catalog.compositor={compositor,a.digest(compositor),nil}
    if why:=load_catalog(catalog,root); why!="" {return why}
    app:App
    for item in catalog.apps {
        if item.info.id==id {app=item;break}
    }
    if !movable(app) {return "cart is not a movable display"}
    m,issue:=a.scan(app.image.cart,.Compile)
    if issue!="" || m.bom_end-m.bom_at!=144 {return "missing cart requirements"}
    bom:=app.image.cart[m.bom_at:m.bom_end]
    max_state:=u64(le.unchecked_get_u32le(bom[20:]))*1024
    fuel:=u64(le.unchecked_get_u32le(bom[36:]))*1_000_000
    if fuel==0 {return "missing cart tick budget"}
    dir,problem:=os.make_directory_temp("","computer-executor-",context.allocator)
    if problem!=nil {return "private executor directory"}
    defer delete(dir)
    defer os.remove_all(dir)
    cert,key:=fmt.caprintf("%s/host.crt",dir),fmt.caprintf("%s/host.key",dir)
    defer delete(cert)
    defer delete(key)
    grant:=Grant{id=id,origin=origin,host=host,port=port,digest=app.image.expected,library=system_digest}
    crypto.rand_bytes(grant.ticket[:])
    if os.write_entire_file(string(key),"",{.Read_User,.Write_User})!=nil ||
       q.fb_quic_identity(cert,key,&grant.certificate[0])!=1 {return "executor identity"}
    c:q.Client
    allowed:cstring
    if origin!="" {allowed=strings.clone_to_cstring(origin)}
    defer if allowed!=nil {delete(allowed)}
    bind_ip:=strings.clone_to_cstring(host)
    defer delete(bind_ip)
    if !q.start(&c.endpoint,bind_ip,port,cert,key=key,path=EXECUTE,origin=allowed) {return "cannot bind executor"}
    defer q.close(&c)
    data,err:=json.marshal(grant)
    if err!=nil {return "grant encoding"}
    defer delete(data)
    path:=fmt.aprintf("%s/grant.json",dir)
    defer delete(path)
    if os.write_entire_file(path,data,{.Read_User,.Write_User})!=nil {return "grant file"}
    fmt.println("Stitch grant",dir)
    first,ok:=q.next(&c.endpoint,60*time.Second)
    defer delete(first.data,runtime.default_context().allocator)
    if !ok || first.kind!=.Open {return "unused executor grant"}
    c.peer=first.peer
    start,connected:=q.next(&c.endpoint)
    c.stream,c.chunk,c.rest=start.stream,start.data,start.data
    if !connected || start.kind!=.Stream || start.peer!=c.peer {return "executor stream"}
    hello_bytes:[size_of(Hello)]byte
    if !q.read_exact(&c,hello_bytes[:]) {return "executor handshake"}
    h:=transmute(Hello)hello_bytes
    if crypto.compare_constant_time(h.ticket[:],grant.ticket[:])!=1 || h.digest!=grant.digest {return "executor grant denied"}
    if h.library != grant.library { return "executor system library mismatch" }
    os.remove(path)
    gpu:=p.Adapter{features=u32(h.features),texture_edge=u32(h.texture_edge),storage_bytes=u32(h.storage_bytes)}
    for n,i in h.profile {gpu.device_profile[i]=u32(n)}
    size:=[2]u32{u32(h.width),u32(h.height)}
    raw:[size_of(Packet)]byte
    if !q.read_exact(&c,raw[:]) {return "missing checkpoint"}
    initial:=transmute(Packet)raw
    if u64(initial.bytes)>max_state || initial.state==0 || u64(initial.state)>max_state {return "checkpoint extent"}
    bindings := make([]byte, int(initial.bytes))
    defer delete(bindings)
    if len(bindings)>0 && !q.read_exact(&c,bindings) { return "missing resource bindings" }
    state:=make([]byte,int(initial.state))
    defer delete(state)
    if !q.read_exact(&c,state) || !state_valid(state) {return "invalid checkpoint"}
    pane:Pane
    defer stop(&pane)
    if why:=open_executor(&pane,true,sys,app,size,gpu,state,u32(initial.tick),bindings);why!="" {return why}
    s:=pane.guest
    fmt.println("executor linked",s.linked.init!=nil)
    out:wire.Encoder
    defer wire.destroy(&out)
    // Avoid paying codec latency where the bytes never leave this machine.
    if host=="127.0.0.1" {out.mode=.Delta}
    switch os.get_env("COMPUTER_STITCH_WIRE",context.temp_allocator) {
    case "raw": out.mode=.Raw
    case "delta": out.mode=.Delta
    case "auto": out.mode=.Auto
    }
    if !send_bytes(&c,wire.encode(&out,s.tick,nil,state)) {return "checkpoint acknowledgement"}
    fmt.println("executor ready",id,"tick",s.tick)
    rx:=make([]byte,s.rx.size)
    defer delete(rx)
    for {
        free_all(context.temp_allocator)
        if !q.read_exact(&c,raw[:]) {break}
        input:=transmute(Packet)raw
        if u32(input.tick)!=s.tick || input.state!=0 || u32(input.bytes)>s.rx.size {return "unexpected executor input"}
        body:=rx[:int(input.bytes)]
        if !q.read_exact(&c,body) {break}
        tx,why:=w.execute_rx(s,body,fuel)
        if why!="" {return why}
        cp:=checkpoint(s,pane.checkpoint)
        if !state_valid(cp) {return "executor lost checkpoint"}
        if !send_bytes(&c,wire.encode(&out,s.tick,tx,cp)) {break}
    }
    fmt.println("executor stopped",id,"ticks",s.tick-u32(initial.tick))
    return ""
}
