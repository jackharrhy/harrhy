// Stdio adapter for the production namespace, SDK tick decoder, media matcher
// and route editor. Wire numbers and the two-instance scene are fixture-local.
package main

import le "core:encoding/endian"
import "core:os"
import r "../../../../shared/resource"
import "../../../../shared/guest"
import doc "../../../../shared/documents"
import "../../../../sdk/odin/canvas"
import "../../../../sdk/odin/pins"

foreign import sdk "system:c"
foreign sdk {
    fe_tick_decode :: proc "c"(src:[^]byte, n:u32, tick:^[12]u32) -> i32 ---
    fe_rx_validate :: proc "c"(src:[^]byte, n:u32, tick:^[12]u32, dropped:^u32) -> i32 ---
}

Open :: struct {id:u32, file:r.File}
Instance :: struct {revision:u64, edge:canvas.Change}
Service :: struct {
    ns:r.Namespace,
    clock:r.Handle,
    opens:[8]Open,
    last, view:u32,
    views:map[u32]^Instance,
    songs:[2]Instance,
    probe:bool,
}

init :: proc(s:^Service, probe:bool) {
    s.probe=probe
    for &song in s.songs {song.revision=1}
    for name in ([]string{"clock","hello","notes"}) {
        rights:r.Rights={.Read,.Observe}
        if name=="notes" {
            rights+={.Write}
            if s.probe {rights+={.Delegate}}
        }
        id,status:=r.publish(&s.ns,1,name,rights,{})
        assert(status==.Ok)
        // Seed revision one before making any opens visible.
        data:=&s.ns.entries[id.slot].data
        if name=="clock" {
            s.clock=id
            resize(data,8)
            le.put_u64(data^[:],.Little,1)
        }
        if name=="hello" {append(data,..transmute([]byte)string("hello\n"))}
    }
}

install :: proc(s:^Service, f:r.File, out:[]byte) -> (int,r.Status) {
    if s.last<max(u32) {
        for &slot in s.opens {
            if slot.id!=0 {continue}
            s.last+=1
            slot={s.last,f}
            le.put_u32(out,.Little,slot.id)
            return 4,.Ok
        }
    }
    return 0,.Exhausted
}

route :: proc(s:^Service, op:byte, p,out:[]byte) -> (int,r.Status) {
    if len(p)!=(16 if op==21 else 4) {return 0,.Invalid}
    id:=le.unchecked_get_u32le(p)
    if op==20 {
        if id<1 || id>len(s.songs) {return 0,.Absent}
        if s.view==max(u32) {return 0,.Exhausted}
        s.view+=1
        s.views[s.view]=&s.songs[id-1]
        le.put_u32(out,.Little,s.view)
        return 4,.Ok
    }
    song:=s.views[id]
    if song==nil {return 0,.Stale}
    if op==23 {delete_key(&s.views,id);return 0,.Ok}
    if op==22 {
        le.put_u64(out,.Little,song.revision)
        le.put_u32(out[8:],.Little,u32(song.edge.property))
        return 12,.Ok
    }
    if le.unchecked_get_u64le(p[4:])!=song.revision {return 0,.Conflict}
    src:=le.unchecked_get_u32le(p[12:])
    if src==4 {return 0,.Denied}
    if src>4 {return 0,.Absent}
    if src==u32(song.edge.property) {return 0,.Ok}
    if song.revision==max(u64) {return 0,.Exhausted}
    candidate:=[1]canvas.Change{song.edge}
    g:=doc.Links{edges=candidate[:]}
    if song.edge.kind==canvas.WIRE {
        g.count=1
        remove:=song.edge
        remove.kind=canvas.UNWIRE
        if !doc.assign(&g,remove) {return 0,.Conflict}
    }
    next:canvas.Change
    if src!=0 {
        pin:=u32(pins.IMAGE if src==3 else pins.AUDIO)
        if _,ok:=pins.sampler(pin,pins.SPEAKER);!ok {return 0,.Unsupported}
        next=canvas.connection(1,src,pin,9,pins.SPEAKER)
        if !doc.assign(&g,next) || !doc.acyclic(&g) {return 0,.Conflict}
    }
    song.edge=next
    song.revision+=1
    return 0,.Ok
}

request :: proc(s:^Service, op:byte, p,out:[]byte) -> (int,r.Status) {
    ns:=&s.ns
    if s.probe {
        switch op {
        case 16:
            tick:[12]u32
            dropped:u32
            if len(p)==72 {
                if fe_tick_decode(raw_data(p),72,&tick)!=0 {return 0,.Invalid}
            } else if fe_rx_validate(raw_data(p),u32(len(p)),&tick,&dropped)<0 {return 0,.Invalid}
            le.put_u32(out,.Little,tick[0])
            return 4,.Ok
        case 17:
            if len(p)!=48 {return 0,.Invalid}
            q:[68]byte
            q[0]=8
            copy(q[20:],p)
            port:guest.Port
            n:=guest.dispatch(&port,q[:],out)
            if n<0 {return 0,r.Status(-n-32)}
            return int(n),.Ok
        case 20..=23: return route(s,op,p,out)
        }
    }
    switch op {
    case 1:
        if len(p)!=0 {return 0,.Invalid}
        names,status:=r.list(ns,1,"")
        defer delete(names)
        n:=0
        for name in names {
            n+=copy(out[n:],transmute([]byte)name)
            out[n]='\n'
            n+=1
        }
        return n,status
    case 2:
        if len(p)<2 {return 0,.Invalid}
        f,status:=r.open(ns,1,string(p[2:]),transmute(r.Rights)le.unchecked_get_u16le(p))
        if status!=.Ok {return 0,.Denied}
        return install(s,f,out)
    case 3,6,7: if len(p)!=4 {return 0,.Invalid}
    case 4: if len(p)!=16 {return 0,.Invalid}
    case 5: if len(p)<12 {return 0,.Invalid}
    case 18,19:
        if !s.probe {return 0,.Unsupported}
        if len(p)!=(6 if op==18 else 4) {return 0,.Invalid}
    case: return 0,.Unsupported
    }
    key:=le.unchecked_get_u32le(p)
    for &slot in s.opens {
        if key==0 || slot.id!=key {continue}
        f:=slot.file
        if op==7 {r.close(&slot.file);slot.id=0;return 0,.Ok}
        info,status:=r.stat(ns,f)
        if status!=.Ok {return 0,status}
        switch op {
        case 3:
            le.put_u64(out,.Little,r.document_size(ns,f))
            le.put_u64(out[8:],.Little,info.revision)
            le.put_u16(out[16:],.Little,transmute(u16)f.rights)
            le.put_u16(out[18:],.Little,u16(info.kind))
            le.put_u32(out[20:],.Little,0)
            return 24,.Ok
        case 4:
            if .Read not_in f.rights {return 0,.Denied}
            offset:=le.unchecked_get_u64le(p[4:])
            if offset>4096 {return 0,.Invalid}
            cap:=min(le.unchecked_get_u32le(p[12:]),4096)
            return r.read(ns,f,out[:cap],int(offset))
        case 5:
            issue:=r.write(ns,f,p[12:],le.unchecked_get_u64le(p[4:]))
            if issue!=.Ok {return 0,issue}
            now,_:=r.stat(ns,f)
            if now.revision!=info.revision && s.clock.generation!=0 {
                clock:[8]byte
                le.put_u64(clock[:],.Little,now.revision)
                return 0,r.update(ns,s.clock,clock[:])
            }
            return 0,.Ok
        case 6:
            changed,issue:=r.changed(ns,&slot.file)
            out[0]=byte(changed)
            return 1,issue
        case 18:
            rights:=transmute(r.Rights)le.unchecked_get_u16le(p[4:])
            if rights=={} {return 0,.Denied}
            scope:=r.Scope(s.last)+2
            binding,issue:=r.bind(ns,f,scope,"child",rights)
            if issue!=.Ok {return 0,issue}
            child,_:=r.open(ns,scope,"child",rights)
            n,err:=install(s,child,out)
            if err!=.Ok {r.revoke(ns,binding)}
            return n,err
        case 19:
            // Withdrawing the observer cannot turn an accepted notes edit into a failure.
            if f.token==s.clock {s.clock={}}
            r.revoke(ns,f.token)
            return 0,.Ok
        }
    }
    return 0,.Ok if op==7 else .Stale
}

destroy :: proc(s:^Service) {
    r.destroy(&s.ns)
    delete(s.views)
}

main :: proc() {
    if len(os.args)==2 && os.args[1]=="--measure" {measure(); return}
    s:Service
    init(&s,len(os.args)==2 && os.args[1]=="--probe")
    defer destroy(&s)
    buf:[4109]byte
    out:[4104]byte
    for {
        if n,err:=os.read_full(os.stdin,buf[:4]);n!=4 || err!=nil {return}
        size:=int(le.unchecked_get_u32le(buf[:]))
        if size<1 || size>len(buf) {return}
        if n,err:=os.read_full(os.stdin,buf[:size]);n!=size || err!=nil {return}
        count,status:=request(&s,buf[0],buf[1:size],out[8:])
        if status!=.Ok {count=0}
        le.put_u32(out[:],.Little,u32(count+4))
        le.put_u32(out[4:],.Little,u32(-i32(status)))
        for i:=0;i<count+8; {
            n,err:=os.write(os.stdout,out[i:count+8])
            if n<=0 || err!=nil {return}
            i+=n
        }
    }
}
