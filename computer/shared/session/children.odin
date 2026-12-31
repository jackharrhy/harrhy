package stitch_session

import res "../resource"
import le "core:encoding/endian"
import "core:strings"

PARENT :: "mnt/parent/"

// A subdesktop has a distinct namespace (and potentially a different Wasm
// memory). Only explicit, read-only byte grants cross this boundary.
child_target :: proc(slots:[]Slot, name:string) -> (res.Scope,string,res.Status) {
    if !strings.has_prefix(name,"child/") {return 0,name,.Ok}
    rest:=name[len("child/"):]
    slash:=strings.index_byte(rest,'/')
    if slash<=0 || slash+1>=len(rest) {return 0,"",.Invalid}
    i:=u32(0)
    for c in rest[:slash] {
        if c<'0' || c>'9' || i>(max(u32)-9)/10 {return 0,"",.Invalid}
        i=i*10+u32(c-'0')
    }
    if i>=u32(len(slots)) {return 0,"",.Absent}
    slot:=slots[i]
    if !valid(slot) || slot.secret || slot.name!="stitch" {return 0,"",.Denied}
    return res.Scope(slot.epoch),rest[slash+1:],.Ok
}

child_files :: proc(g:^Graph,epoch:u32) -> []byte {
    clear(&g.transfer)
    if epoch==0 {return nil}
    for &e in g.ns.entries {
        if e.scope!=res.Scope(epoch) || e.name=="" || e.rights!=(res.Rights{.Read,.Observe}) {continue}
        f:=res.File{token=e.token,rights=e.rights}
        info,status:=res.stat(&g.ns,f)
        if status!=.Ok || info.kind!=.Bytes {continue}
        at:=len(g.transfer)
        resize(&g.transfer,at+16)
        append(&g.transfer,..transmute([]byte)e.name)
        block:[256]byte
        offset:=0
        for {
            n,issue:=res.read(&g.ns,f,block[:],offset)
            if issue!=.Ok {break}
            append(&g.transfer,..block[:n])
            offset+=n
            if n<len(block) {break}
        }
        b:=g.transfer[at:]
        le.put_u32(b,.Little,u32(len(e.name)))
        le.put_u32(b[4:],.Little,u32(offset))
        le.put_u32(b[8:],.Little,e.token.slot)
        le.put_u32(b[12:],.Little,e.token.generation)
    }
    return g.transfer[:]
}

receive_files :: proc(g:^Graph,bytes:[]byte) -> bool {
    if len(bytes)==0 && g.import_number==0 {return false}
    old:=g.ns.revision
    g.import_number+=1
    rest:=bytes
    for len(rest)>=16 {
        n,m:=le.unchecked_get_u32le(rest),le.unchecked_get_u32le(rest[4:])
        if n==0 || u64(n)+u64(m)>u64(len(rest)-16) {break}
        key:=res.Scope(le.unchecked_get_u64le(rest[8:]))
        name:=string(rest[16:][:n])
        data:=rest[16+n:][:m]
        rest=rest[16+n+m:]
        if _,ok:=res.canonical(name);!ok || !strings.has_prefix(name,PARENT) {break}
        f,status:=res.open(&g.ns,0,name,{.Read,.Observe})
        if status==.Ok && g.ns.entries[f.token.slot].info.owner!=key {
            res.revoke(&g.ns,f.token)
            status=.Absent
        }
        if status==.Absent {
            f.token,status=res.publish(&g.ns,0,name,{.Read,.Observe},{kind=.Bytes,owner=key})
        }
        if status!=.Ok {continue}
        res.update(&g.ns,f.token,data)
        g.ns.entries[f.token.slot].delivery=g.import_number
    }
    for &e in g.ns.entries {
        if e.delivery!=0 && e.delivery!=g.import_number {res.revoke(&g.ns,e.token)}
    }
    return old!=g.ns.revision
}
