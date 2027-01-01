package stitch_session

import le "core:encoding/endian"
import "core:fmt"
import "core:reflect"
import "core:strconv"
import "core:strings"
import res "../resource"
import "../../sdk/odin/pins"

// A desktop owns its scope, including when that desktop is itself a pane.
// File projections are borrowed until the next topology change.
Graph :: struct {
    media: Media,
    ns: res.Namespace,
    links: [dynamic]Wire,
    epochs: [dynamic]u32,
    routes: [dynamic]Route_Count,
    status_files: [dynamic]res.Handle,
    reader: res.File,
    transfer: [dynamic]byte,
    import_number: u64,
    revision: u64,
    wire_file, index, status: [dynamic]byte,
    reply: [dynamic]byte,
    backends: [dynamic]res.Backend,
    incoming: map[[2]u32]int,
}

destroy_graph :: proc(g:^Graph) {
    detach_media(g)
    res.destroy(&g.ns)
    delete(g.epochs)
    delete(g.routes)
    delete(g.status_files)
    delete(g.transfer)
    delete(g.links)
    delete(g.wire_file)
    delete(g.index)
    delete(g.status)
    delete(g.reply)
    delete(g.backends)
    delete(g.incoming)
    g^={}
}

@(private)
resource_kind :: proc(source:u32) -> res.Kind {
    if pins.signal_output(source) {return .Audio}
    switch source {
    case pins.IMAGE: return .Image
    case pins.MASK: return .Mask
    case pins.MATERIAL: return .Material
    case pins.BENTO: return .Bento
    case pins.TAP: return .Events
    }
    return .Control
}

@(private)
endpoint :: proc(g:^Graph, s:Slot, port, pin, source:u32, label:string, input:bool) {
    if pin==0 || label=="" || strings.contains(label,"/") {return}
    kind:=resource_kind(source)
    if kind==.Control {return}
    path:=fmt.aprintf("proc/%d/%s/%s",port,"in" if input else "out",label)
    defer delete(path)
    info:=res.Description{owner=res.Scope(s.epoch),epoch=s.epoch,kind=kind,port=port,pin=pin,input=input}
    res.publish(&g.ns,0,path,{.Connect,.Observe,.Delegate},info)
}

sync_endpoints :: proc(g:^Graph, slots:[]Slot) -> bool {
    if len(slots)>len(g.epochs) {
        if reserve(&g.epochs,len(slots))!=nil || reserve(&g.routes,len(slots))!=nil ||
           reserve(&g.status_files,len(slots))!=nil {return false}
        resize(&g.epochs,len(slots))
        resize(&g.routes,len(slots))
        resize(&g.status_files,len(slots))
    }
    for &prior,i in g.epochs {
        port:=u32(i)
        s:=slots[i] if i<len(slots) else Slot{}
        epoch:=s.epoch if valid(s) && !s.secret else u32(0)
        if epoch!=0 && prior==epoch {
            if !refresh_status(g,i,s) {return false}
            continue
        }
        if prior==epoch {continue}
        if prior!=0 {
            for &e in g.ns.entries {
                if e.name!="" && (e.scope==res.Scope(prior) || e.info.epoch==prior && e.info.port==port) {res.revoke(&g.ns,e.token)}
            }
        }
        prior=epoch
        g.routes[i]={}
        if epoch==0 {continue}
        path:=fmt.aprintf("proc/%d/status",port)
        defer delete(path)
        g.status_files[i],_=res.publish(&g.ns,0,path,{.Read,.Observe,.Delegate},{kind=.Bytes,owner=res.Scope(epoch),epoch=epoch,port=port})
        routes:=fmt.aprintf("proc/%d/routes",port)
        defer delete(routes)
        g.routes[i].file,_=res.publish(&g.ns,0,routes,{.Read,.Observe,.Delegate},{kind=.Bytes,owner=res.Scope(epoch),epoch=epoch,port=port})
        if !refresh_status(g,i,s) {return false}
        for n in u32(0)..<pins.count(s.inputs) {
            source,label:=pins.port(s.inputs,n)
            endpoint(g,s,port,pins.PROBE if source==pins.TAP else pins.input(s.inputs,n),source,label,true)
        }
        if s.pins & pins.AUDIO_OUT!=0 {
            outputs:=pins.outputs(s.inputs)
            for n in u32(0)..<pins.count(outputs) {
                source,label:=pins.port(outputs,n)
                if pins.signal_output(source) {endpoint(g,s,port,pins.send(n,source),source,label,false)}
            }
        }
        names:=[4]string{"image","mask","material","bento"}
        for source,j in ([4]u32{pins.IMAGE,pins.MASK,pins.MATERIAL,pins.BENTO}) {
            if pins.provides(s.pins,source) {
                endpoint(g,s,port,source,source,names[j],false)
            }
        }
        endpoint(g,s,port,pins.TAP,pins.TAP,"events",false)
    }
    return true
}

@(private)
refresh_status :: proc(g:^Graph,i:int,s:Slot) -> bool {
    owner:="quic" if s.flags&REMOTE_MASK!=0 else "local"
    state:="paused" if s.paused || s.state==PAUSED else "live" if s.state==LIVE else "starting"
    clear(&g.status)
    digits:[10]byte
    epoch:=strconv.write_uint(digits[:],u64(s.epoch),10)
    if _,err:=append_string(&g.status,s.name,"  ",state,"  ",owner,"  epoch ",epoch);err!=nil {return false}
    return res.update(&g.ns,g.status_files[i],g.status[:])==.Ok
}

REMOTE_MASK :: (7<<8) | (1<<17)

// Placement eligibility only. A move still requires a host-verified grant,
// a current lease and a matching checkpoint at the destination.
movable :: proc(flags:u32, inputs,mounts:bool) -> bool {
    KEYS :: 8
    MOVE :: 16
    CONTAIN :: 64
    return !inputs && !mounts && flags&MOVE!=0 && flags &~ u32(MOVE|KEYS|CONTAIN|pins.IMAGE_OUT)==0
}

apply_change :: proc(g:^Graph, slots:[]Slot, edit:Change) -> Changed {
    count:=u32(len(g.links))
    if edit.op==.Connect {
        if max(edit.src,edit.dst)>=u32(len(slots)) {return {socket=-1}}
        if !supported(backend(slots[edit.src],slots[edit.dst],edit.output)) {return {socket=-1}}
        if _,err:=append(&g.links,Wire{});err!=nil {return {socket=-1}}
    }
    t:=Table{g.links[:],count}
    result:=change_slice(slots,&t,edit)
    resize(&g.links,int(t.count))
    return result
}

connect :: proc(g:^Graph,slots:[]Slot,src,dst:res.File,remove:=false) -> (Changed,res.Status) {
    denied:=Changed{socket=-1}
    a,x:=res.stat(&g.ns,src)
    b,y:=res.stat(&g.ns,dst)
    if x==.Ok && y==.Ok && (a.device!=.Pane || b.device!=.Pane) {
        status:=route_media(g,slots,src,dst,a,b,remove)
        return {changed=status==.Ok,socket=-1},status
    }
    if x!=.Ok || y!=.Ok || max(a.port,b.port)>=u32(len(slots)) ||
       a.epoch!=slots[a.port].epoch || b.epoch!=slots[b.port].epoch {return denied,.Stale}
    if .Connect not_in src.rights || .Connect not_in dst.rights {return denied,.Denied}
    if a.input || !b.input || a.kind!=b.kind {return denied,.Invalid}
    result:=apply_change(g,slots,{.Disconnect if remove else .Connect,a.port,a.pin,b.port,b.pin,-1})
    if !result.changed && result.socket<0 {return result,.Conflict}
    return result,.Ok
}

// Ring and stream adapters need a separate negotiated grant. A cart may
// never acquire one by merely requesting a local cable.
supported :: proc(method:res.Backend) -> bool {
    return method in bit_set[res.Backend]{.GPU,.DSP,.Document,.Events}
}

backend :: proc(a,b:Slot,output:u32) -> res.Backend {
    return res.negotiate(resource_kind(output),a.offer,b.offer)
}

input_route :: proc(g:^Graph, port,socket:u32) -> (Wire,res.Backend) {
    if index,ok:=g.incoming[{port,socket}];ok {return g.links[index],g.backends[index]}
    return {},.None
}

// Only a confirmed continuation can promote the existing cables. Open
// files and delegated names still expire with the old surface lease.
renew :: proc(g:^Graph,port,prior,next:u32) {
    if prior==0 || next==0 {return}
    for &w in g.links {
        if w.src_port==port && w.src_epoch==prior {w.src_epoch=next}
        if w.dst_port==port && w.dst_epoch==prior {w.dst_epoch=next}
    }
}

// A view may learn whether this pane is patched without learning the
// identities of its neighbours or acquiring either endpoint.
Route_Count :: struct { file:res.Handle, inputs,outputs:int }

// Both host projections borrow graph storage until the next publication.
// On failure neither file is usable, even if only the index ran out of space.
publish_graph :: proc(g:^Graph, slots:[]Slot) -> (ok:bool) {
    defer if !ok {
        clear(&g.index)
        clear(&g.wire_file)
    }
    if !sync_endpoints(g,slots) {return false}
    apply_change(g,slots,{op=.Prune})
    clear(&g.incoming)
    clear(&g.backends)
    for &r in g.routes {r.inputs,r.outputs=0,0}
    for link in g.links {
        method:=backend(slots[link.src_port],slots[link.dst_port],link.src_pin)
        if !supported(method) {continue}
        i:=len(g.backends)
        g.links[i]=link
        g.routes[link.src_port].outputs+=1
        g.routes[link.dst_port].inputs+=1
        if _,err:=append(&g.backends,method);err!=nil {return false}
        if method==.GPU || method==.Document || method==.Events && slots[link.dst_port].role==SLAB {
            if _,err:=map_insert(&g.incoming,{link.dst_port,link.socket},i);err!=nil {return false}
        }
    }
    resize(&g.links,len(g.backends))
    for r,i in g.routes {
        if g.epochs[i]==0 {continue}
        buf:[64]byte
        summary:=fmt.bprintf(buf[:],"inputs %d outputs %d",r.inputs,r.outputs)
        if res.update(&g.ns,r.file,transmute([]byte)summary)!=.Ok {return false}
    }
    refresh_media(g,slots)
    if g.media.wall!=0 {mount_wall(g,slots,g.media.wall-1)}
    g.revision+=1
    if len(g.links)>(max(int)-16)/20 || resize(&g.wire_file,16+20*len(g.links))!=nil {return false}
    buf:=g.wire_file[:]
    le.put_u64(buf,.Little,g.revision)
    le.put_u32(buf[8:],.Little,u32(len(g.links)))
    clear(&g.index)
    for &e in g.ns.entries {
        if e.scope!=0 || e.name=="" {continue}
        info,status:=res.stat(&g.ns,{token=e.token})
        if status!=.Ok {continue}
        if info.device!=.Pane {
            method:="Stream" if media_active(g,e.token) else "None"
            if !index_row(g,e.name,reflect.enum_string(info.device),reflect.enum_string(info.kind),method) {return false}
            continue
        }
        if info.kind==.Bytes && info.epoch==0 {
            if !index_row(g,e.name,"parent" if e.delivery!=0 else "session","Bytes","None") {return false}
            continue
        }
        if info.port>=u32(len(slots)) {continue}
        method:res.Backend
        if media_active(g,e.token) {method=.Stream}
        // A delegated pane transports TX/RX over the stream. Its image
        // still belongs to the local presenter and can feed GPU sinks.
        if info.kind==.Bytes {
            method=.Stream if slots[info.port].flags&REMOTE_MASK!=0 else .Ring
        }
        for link,i in g.links {
            if info.input && link.dst_port==info.port && link.dst_pin==info.pin ||
               !info.input && link.src_port==info.port && link.src_pin==info.pin {
                method=g.backends[i]
                break
            }
        }
        if !index_row(g,e.name,slots[info.port].name,reflect.enum_string(info.kind),reflect.enum_string(method)) {return false}
    }
    if u64(len(g.index))>u64(max(u32)) {return false}
    le.put_u32(buf[12:],.Little,u32(len(g.index)))
    for w,i in g.links {
        for n,j in ([5]u32{w.src_port,w.src_pin,w.dst_port,w.dst_pin,w.socket}) {
            le.put_u32(buf[16+20*i+4*j:],.Little,n)
        }
    }
    return true
}

@(private)
index_row :: proc(g:^Graph, path, owner, kind, method:string) -> bool {
    end:=len(g.index)+len(path)+len(owner)+len(kind)+len(method)+5
    if end>cap(g.index) && reserve(&g.index,max(end,cap(g.index)+cap(g.index)/2))!=nil {return false}
    _,err:=append_string(&g.index,"/",path,"\t",owner,"\t",kind,"\t",method,"\n")
    return err==nil
}
