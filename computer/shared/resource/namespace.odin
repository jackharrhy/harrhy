// Scoped names live on the control thread. Hot paths retain resolved tokens,
// never pointers into the growable registry or a guest's linear memory.
package resource

import "core:strings"
import "core:slice"

Kind :: enum { Bytes, Events, Image, Audio, Memory, Control, Material, Mask, Bento }
Right :: enum { Read, Write, Observe, Connect, Execute, Delegate, Control }
Rights :: bit_set[Right; u16]
Scope :: distinct u64
Handle :: struct { slot, generation: u32 }
Status :: enum { Ok, Invalid, Absent, Denied, Stale, Conflict, Unsupported, Exhausted }
Description :: struct {
    kind: Kind,
    device: enum {Pane, Peer, Mixer, Movie},
    owner: Scope,
    // Instance-local identifiers used by the execution planner.
    port, pin: u32,
    input: bool,
    epoch: u32,
    revision: u64,
}

Entry :: struct {
    name: string,
    scope: Scope,
    token: Handle,
    parent: Handle,
    delivery: u64,
    rights: Rights,
    info: Description,
    data: [dynamic]byte,
}
Namespace :: struct {
    entries: [dynamic]Entry,
    free: [dynamic]u32,
    revision: u64,
}
// Keep the token in the host. The guest only chooses a name in its own
// scope and a subset of rights. A closed open file cannot be used again.
File :: struct {
    token: Handle,
    rights: Rights,
    observed: u64,
}

destroy :: proc(ns: ^Namespace) {
    for e in ns.entries {
        if len(e.name)>0 { delete(e.name) }
        delete(e.data)
    }
    delete(ns.entries)
    delete(ns.free)
    ns^ = {}
}

canonical :: proc(path: string) -> (string, bool) {
    p := strings.trim_prefix(path, "/")
    if p=="" { return "",false }
    for part in strings.split_iterator(&p,"/") {
        if part=="" || part=="." || part==".." { return "",false }
        for i in 0..<len(part) {
            if part[i] <= ' ' || part[i]=='\\' || part[i]==127 {return "",false}
        }
    }
    return strings.trim_prefix(path,"/"),path[len(path)-1]!='/'
}

@(private)
under :: proc(path, dir: string) -> bool {
    return dir=="" || len(path)>len(dir) && path[len(dir)]=='/' && path[:len(dir)]==dir
}

@(private)
entry :: proc(ns: ^Namespace, h: Handle) -> ^Entry {
    if h.generation==0 || h.slot>=u32(len(ns.entries)) {return nil}
    e:=&ns.entries[h.slot]
    return e if e.token==h && e.name!="" else nil
}

@(private)
resolve :: proc(ns: ^Namespace, h: Handle) -> ^Entry {
    e:=entry(ns,h)
    // Bind only to an existing lease. Edges always point to an older entry.
    for e!=nil && e.parent.generation!=0 {e=entry(ns,e.parent)}
    return e
}

@(private)
insert :: proc(ns:^Namespace, scope:Scope, path:string, rights:Rights, info:Description, parent:Handle) -> (Handle,Status) {
    name,ok:=canonical(path)
    if !ok || rights=={} {return {},.Invalid}
    for e in ns.entries {
        if e.scope!=scope || e.name=="" {continue}
        if e.name==name || under(e.name,name) || under(name,e.name) {return {},.Conflict}
    }
    id:Handle
    if len(ns.free)>0 {
        id.slot=pop(&ns.free)
        id.generation=ns.entries[id.slot].token.generation+1
    } else {
        if u64(len(ns.entries))>=u64(max(u32)) {return {},.Exhausted}
        id={u32(len(ns.entries)),1}
        if _,err:=append(&ns.entries,Entry{});err!=nil {return {},.Exhausted}
    }
    ns.entries[id.slot]={name=strings.clone(name),scope=scope,rights=rights,info=info,token=id,parent=parent}
    ns.revision+=1
    return id,.Ok
}

publish :: proc(ns:^Namespace, scope:Scope, path:string, rights:Rights, info:Description) -> (Handle,Status) {
    desc:=info
    desc.revision=1
    return insert(ns,scope,path,rights,desc,{})
}

open :: proc(ns:^Namespace, scope:Scope, path:string, rights:Rights) -> (File,Status) {
    name,ok:=canonical(path)
    if !ok || rights=={} {return {},.Invalid}
    for &e in ns.entries {
        if e.scope!=scope || e.name!=name {continue}
        if rights-e.rights!={} {return {},.Denied}
        root:=resolve(ns,e.token)
        if root==nil {return {},.Stale}
        return {e.token,rights,root.info.revision},.Ok
    }
    return {},.Absent
}

close :: proc(f:^File) { f^={} }

bind :: proc(ns:^Namespace, src:File, scope:Scope, path:string, rights:Rights) -> (Handle,Status) {
    if resolve(ns,src.token)==nil {return {},.Stale}
    if .Delegate not_in src.rights || rights-src.rights!={} {return {},.Denied}
    return insert(ns,scope,path,rights,{},src.token)
}

@(private)
remove :: proc(ns:^Namespace, e:^Entry) {
    id:=e.token
    delete(e.name)
    delete(e.data)
    e^={token=id}
    if id.generation<max(u32) {append(&ns.free,id.slot)}
    ns.revision+=1
}

revoke :: proc(ns:^Namespace, h:Handle) -> bool {
    root:=entry(ns,h)
    if root==nil {return false}
    remove(ns,root)
    // Every descendant's chain is now broken, regardless of storage order.
    for &e in ns.entries {
        if e.name!="" && e.parent.generation!=0 && resolve(ns,e.token)==nil {remove(ns,&e)}
    }
    return true
}

stat :: proc(ns:^Namespace, f:File) -> (Description,Status) {
    e:=resolve(ns,f.token)
    if e==nil {return {},.Stale}
    return e.info,.Ok
}

document_size :: proc(ns:^Namespace, f:File) -> u64 {
    e := resolve(ns, f.token)
    return u64(len(e.data)) if e != nil && e.info.kind == .Bytes else 0
}

// Aliases identify the same endpoint for inspection only. Access checks
// and revocation still use the precise lease that opened the connection.
same_endpoint :: proc(ns:^Namespace,a,b:Handle)->bool {
    if a.generation==0 || b.generation==0 {return false}
    root:=resolve(ns,a)
    return root!=nil && root==resolve(ns,b)
}

// Return borrowed, sorted immediate child names. Callers own the array.
list :: proc(ns:^Namespace, scope:Scope, path:string) -> ([dynamic]string,Status) {
    dir:=""
    if path!="/" && path!="" {
        var_ok:bool
        dir,var_ok=canonical(path)
        if !var_ok {return nil,.Invalid}
    }
    result:[dynamic]string
    for &e in ns.entries {
        if e.name=="" || e.scope!=scope || !under(e.name,dir) {continue}
        rest:=e.name
        if dir!="" {rest=rest[len(dir)+1:]}
        child:=rest
        if slash:=strings.index_byte(rest,'/'); slash>=0 {child=rest[:slash]}
        if !slice.contains(result[:],child) {append(&result,child)}
    }
    if len(result)==0 && dir!="" {return nil,.Absent}
    slice.sort(result[:])
    return result,.Ok
}

read :: proc(ns:^Namespace, f:File, dst:[]byte, offset:=0) -> (int,Status) {
    e:=resolve(ns,f.token)
    if e==nil {return 0,.Stale}
    if .Read not_in f.rights {return 0,.Denied}
    if e.info.kind!=.Bytes {return 0,.Unsupported}
    if offset<0 || offset>len(e.data) {return 0,.Invalid}
    return copy(dst,e.data[offset:]),.Ok
}

// A provider owns the bytes. Its readers may be granted Observe without
// getting Write, including via a mount in a different namespace.
update :: proc(ns:^Namespace, h:Handle, data:[]byte, expected:u64=0) -> Status {
    e:=entry(ns,h)
    if e==nil {return .Stale}
    if e.parent.generation!=0 {return .Denied}
    if e.info.kind!=.Bytes {return .Unsupported}
    if expected!=0 && e.info.revision!=expected {return .Conflict}
    if slice.equal(e.data[:],data) {return .Ok}
    if e.info.revision==max(u64) {return .Exhausted}
    return replace_bytes(ns,e,data,e.info.revision+1)
}

// A child can miss intermediate publications. In particular A -> B -> A
// advances the provider's revision twice even if the bytes compare equal.
receive_document :: proc(ns:^Namespace, h:Handle, data:[]byte, revision:u64) -> Status {
    e:=entry(ns,h)
    if e==nil {return .Stale}
    if e.parent.generation!=0 || e.info.owner==0 || e.info.kind!=.Bytes || .Write in e.rights {return .Denied}
    if revision<e.info.revision {return .Stale}
    if revision==e.info.revision {return .Ok if slice.equal(e.data[:],data) else .Conflict}
    return replace_bytes(ns,e,data,revision)
}

@(private)
replace_bytes :: proc(ns:^Namespace,e:^Entry,data:[]byte,revision:u64) -> Status {
    if err:=resize(&e.data,len(data));err!=nil {return .Exhausted}
    copy(e.data[:],data)
    e.info.revision=revision
    ns.revision+=1
    return .Ok
}

// Replace a whole document atomically. A failed conditional write leaves the
// prior revision visible. Control and media objects never accept byte writes.
write :: proc(ns:^Namespace, f:File, data:[]byte, expected:u64=0) -> Status {
    e:=resolve(ns,f.token)
    if e==nil {return .Stale}
    if .Write not_in f.rights {return .Denied}
    return update(ns,e.token,data,expected)
}

changed :: proc(ns:^Namespace, f:^File) -> (bool,Status) {
    e:=resolve(ns,f.token)
    if e==nil {return false,.Stale}
    if .Observe not_in f.rights {return false,.Denied}
    if f.observed==e.info.revision {return false,.Ok}
    f.observed=e.info.revision
    return true,.Ok
}
