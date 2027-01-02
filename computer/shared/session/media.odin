package stitch_session

import "core:fmt"
import "core:strings"
import "../relay"
import res "../resource"
import "../../sdk/odin/pins"

// The transport supplies the identities and codec.
// Carts receive ordinary textures. Only the compositor controls these leases.
Media :: struct {
    source:string,
    peers:map[u32][2]res.Handle,
    preferred:[2]u32,
    disabled:[2]bool,
    wall:int, // one plus the video inlet slot, zero when detached
    outputs,inputs,mixer:[2]res.Handle,
    provider:[2]res.Handle,
    movie,soundtrack:res.Handle,
    film:relay.Movie,
    seek_ms:u64,
    seeking:bool,
    tx,rx:[2]Patch,
    mounted:[2]bool,
}
Patch :: struct {src,dst:res.File,port,epoch,socket:u32}

detach_media :: proc(g:^Graph) {
    m:=&g.media
    if m.source=="" {return}
    mount_movie(g,false)
    mount_provider(g,false)
    for pair in ([3][2]res.Handle{m.outputs,m.inputs,m.mixer}) {
        for token in pair {res.revoke(&g.ns,token)}
    }
    for _,pair in m.peers {for token in pair {res.revoke(&g.ns,token)}}
    delete(m.peers)
    delete(m.source)
    m^={}
}

@(private)
port_names := [2]string{"image","audio"}
@(private)
media_kinds := [2]res.Kind{.Image,.Audio}

attach_media :: proc(g:^Graph,source,sink:string) -> bool {
    detach_media(g)
    for name in ([2]string{source,sink}) {
        if name=="" || strings.contains(name,"/") {return false}
        for c in name {if !(c>='a' && c<='z' || c>='0' && c<='9' || c=='-') {return false}}
    }
    m:=&g.media
    m.source=strings.clone(source)
    for name,i in port_names {
        path:=fmt.aprintf("net/to/%s/%s",sink,name)
        defer delete(path)
        token,status:=res.publish(&g.ns,0,path,{.Observe,.Connect},{device=.Peer,kind=media_kinds[i],input=true})
        if status!=.Ok {detach_media(g);return false}
        m.outputs[i]=token
    }
    for name,i in ([2]string{"dev/mix","dev/speakers"}) {
        token,status:=res.publish(&g.ns,0,name,{.Observe,.Connect},{device=.Mixer,kind=.Audio,input=i==1})
        if status!=.Ok {detach_media(g);return false}
        m.mixer[i]=token
    }
    return true
}

// Only the local host owns the file. Selecting or replacing one does not
// authorize its publication. The operator must explicitly reconnect it.
mount_movie :: proc(g:^Graph,present:bool)->bool {
    m:=&g.media
    for token,i in ([2]res.Handle{m.movie,m.soundtrack}) {
        if token.generation==0 {continue}
        if movie_track(g,i) {m.tx[i]={}}
        res.revoke(&g.ns,token)
    }
    delete(m.film.index)
    m.movie,m.soundtrack,m.film,m.seeking={},{},{},false
    if !present {return true}
    if m.source=="" {return false}
    for path,i in ([2]string{"dev/movie","dev/movie-audio"}) {
        token,status:=res.publish(&g.ns,0,path,{.Observe,.Connect},{device=.Movie,kind=media_kinds[i]})
        if status!=.Ok {mount_movie(g,false);return false}
        if i==0 {m.movie=token} else {m.soundtrack=token}
    }
    return true
}

movie_track :: proc(g:^Graph,i:int)->bool {
    m:=&g.media
    h:=m.movie if i==0 else m.soundtrack
    return h.generation!=0 && res.same_endpoint(&g.ns,h,m.tx[i].src.token)
}

advance_movie :: proc(g:^Graph,now:u64)->bool {
    m:=&g.media
    if m.film.frames==0 {return false}
    if m.seeking {
        m.seeking=false
        return relay.seek(&m.film,m.seek_ms,now)
    }
    if m.film.epoch!=0 || (!movie_track(g,0) && !movie_track(g,1)) {return false}
    relay.seek(&m.film,0,now)
    return true
}

offer_media :: proc(g:^Graph,bits:u32) {
    m:=&g.media
    if m.source=="" {return}
    for name,i in port_names {
        present:=bits & (1<<uint(i))!=0
        if present==(m.inputs[i].generation!=0) {continue}
        if !present {
            res.revoke(&g.ns,m.inputs[i])
            m.inputs[i]={}
            m.rx[i]={}
            m.mounted[i]=false
            continue
        }
        path:=fmt.aprintf("net/from/%s/%s",m.source,name)
        defer delete(path)
        m.inputs[i],_=res.publish(&g.ns,0,path,{.Observe,.Connect,.Delegate},{device=.Peer,kind=media_kinds[i]})
    }
}

// Each remote output has a revocable identity. /mnt/room is a convenience
// binding for the physical inlet. It does not own any peer's connection.
peer_offer :: proc(g:^Graph,peer,bits:u32) {
    m:=&g.media
    if peer==0 || m.source!="room" {return}
    pair:=m.peers[peer]
    for name,i in port_names {
        present:=bits & (1<<uint(i))!=0
        if present==(pair[i].generation!=0) {continue}
        if !present {
            if res.same_endpoint(&g.ns,m.rx[i].src.token,pair[i]) {m.rx[i]={}}
            res.revoke(&g.ns,pair[i])
            pair[i]={}
        } else {
            path:=fmt.aprintf("net/from/player%d/%s",peer,name)
            defer delete(path)
            pair[i],_=res.publish(&g.ns,0,path,{.Observe,.Connect,.Delegate},{device=.Peer,kind=media_kinds[i]})
        }
    }
    if bits==0 {delete_key(&m.peers,peer)} else {m.peers[peer]=pair}
    choose_media(g,m.preferred)
}

choose_media :: proc(g:^Graph,preferred:[2]u32) {
    m:=&g.media
    if m.source!="room" {return}
    for id,i in preferred {
        chosen:=id
        if id==0 {
            for peer,pair in m.peers {
                if pair[i].generation!=0 && (chosen==0 || peer<chosen) {chosen=peer}
            }
        }
        token:res.Handle
        if pair,ok:=m.peers[chosen];ok {token=pair[i]}
        if id!=m.preferred[i] {
            m.disabled[i]=false
            // Pinning the automatically chosen feed leaves its grant intact.
            if !res.same_endpoint(&g.ns,m.rx[i].src.token,token) {m.rx[i]={}}
        }
        if m.inputs[i]==token {continue}
        if m.mounted[i] {
            path:=fmt.aprintf("mnt/room/%s",port_names[i])
            defer delete(path)
            file,status:=res.open(&g.ns,0,path,{.Observe})
            if status==.Ok {res.revoke(&g.ns,file.token)}
            m.mounted[i]=false
        }
        m.inputs[i]=token
    }
    m.preferred=preferred
}

media_peer :: proc(g:^Graph,i:int)->u32 {
    for id,pair in g.media.peers {
        if res.same_endpoint(&g.ns,g.media.rx[i].src.token,pair[i]) {return id}
    }
    return 0
}

@(private)
media_active :: proc(g:^Graph,h:res.Handle)->bool {
    if g.media.source=="" {return false}
    for i in 0..<2 {
        for p in ([2]Patch{g.media.tx[i],g.media.rx[i]}) {
            if res.same_endpoint(&g.ns,p.src.token,h) || res.same_endpoint(&g.ns,p.dst.token,h) {return true}
        }
    }
    return false
}

@(private)
route_media :: proc(g:^Graph,slots:[]Slot,src,dst:res.File,a,b:res.Description,remove:bool)->res.Status {
    if .Connect not_in src.rights || .Connect not_in dst.rights {return .Denied}
    if a.input || !b.input || a.kind!=b.kind || (a.device==.Peer)==(b.device==.Peer) {return .Invalid}
    i:=0 if a.kind==.Image else 1
    rx:=a.device==.Peer
    local:=b if rx else a
    target:=&g.media.rx[i] if rx else &g.media.tx[i]
    if remove {
        if !res.same_endpoint(&g.ns,target.src.token,src.token) ||
           !res.same_endpoint(&g.ns,target.dst.token,dst.token) {return .Absent}
        if rx {g.media.disabled[i]=true}
        target^={}
        return .Ok
    }
    if target.src.token.generation!=0 {return .Conflict}
    patch:=Patch{src=src,dst=dst}
    if !rx && (local.device==.Movie || local.device==.Provider) {target^=patch;return .Ok}
    if i==0 {
        if local.device!=.Pane || local.port>=u32(len(slots)) || slots[local.port].secret ||
           slots[local.port].epoch!=local.epoch || !valid(slots[local.port]) {return .Denied}
        patch.port,patch.epoch=local.port,local.epoch
        if rx {
            socket,ok:=pins.sampler(pins.IMAGE,local.pin)
            if !ok {return .Invalid}
            if _,busy:=g.incoming[{local.port,socket}];busy {return .Conflict}
            patch.socket=socket
        }
    } else if local.device!=.Mixer {return .Unsupported}
    if rx {g.media.disabled[i]=false}
    target^=patch
    return .Ok
}

@(private)
refresh_media :: proc(g:^Graph,slots:[]Slot) {
    if g.media.source=="" {return}
    for i in 0..<2 {
        for p in ([2]^Patch{&g.media.tx[i],&g.media.rx[i]}) {
            if p.src.token.generation==0 {continue}
            _,a:=res.stat(&g.ns,p.src)
            _,b:=res.stat(&g.ns,p.dst)
            if a!=.Ok || b!=.Ok || (i==0 && p.epoch!=0 && (p.port>=u32(len(slots)) || slots[p.port].epoch!=p.epoch)) {p^={}}
        }
    }
    // A new local cable takes ownership of its socket.
    dst:=&g.media.rx[0]
    if _,busy:=g.incoming[{dst.port,dst.socket}];busy {dst^={}}
}

// Only the local compositor can mount room resources. A deserialized
// project can route the inlet, but can't grant itself a broadcast.
mount_wall :: proc(g:^Graph,slots:[]Slot,port:int) {
    m:=&g.media
    if m.source!="room" || port<0 {return}
    for name,i in port_names {
        if m.disabled[i] || m.inputs[i].generation==0 || m.rx[i].src.token.generation!=0 {continue}
        alias:=fmt.aprintf("mnt/room/%s",name)
        defer delete(alias)
        if !m.mounted[i] {
            src:=res.File{token=m.inputs[i],rights={.Observe,.Connect,.Delegate}}
            _,st:=res.bind(&g.ns,src,0,alias,{.Observe,.Connect})
            if st!=.Ok {continue}
            m.mounted[i]=true
        }
        dst:="dev/speakers"
        if i==0 {
            if port<0 || port>=len(slots) {continue}
            source,label:=pins.port(slots[port].inputs,0)
            if source!=pins.IMAGE {continue}
            dst=fmt.aprintf("proc/%d/in/%s",port,label)
        }
        defer if i==0 {delete(dst)}
        a,x:=res.open(&g.ns,0,alias,{.Connect})
        b,y:=res.open(&g.ns,0,dst,{.Connect})
        if x==.Ok && y==.Ok {connect(g,slots,a,b)}
    }
}

// Only the host can mount the inherited feed. Replacing it never transfers
// permission to publish the next producer under the old name.
mount_provider :: proc(g:^Graph, present:bool) -> bool {
    m:=&g.media
    for h,i in m.provider {
        if h.generation==0 {continue}
        if provider_track(g,i) {m.tx[i]={}}
        res.revoke(&g.ns,h)
    }
    m.provider={}
    if !present {return true}
    if m.source=="" {return false}
    for label,i in port_names {
        path:=fmt.aprintf("dev/provider/%s",label)
        defer delete(path)
        token,status:=res.publish(&g.ns,0,path,{.Observe,.Connect},{device=.Provider,kind=media_kinds[i]})
        if status!=.Ok {mount_provider(g,false);return false}
        m.provider[i]=token
    }
    return true
}

provider_track :: proc(g:^Graph,i:int) -> bool {
    token:=g.media.provider[i]
    return token.generation!=0 && res.same_endpoint(&g.ns,token,g.media.tx[i].src.token)
}
