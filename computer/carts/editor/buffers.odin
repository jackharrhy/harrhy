package editor

import "core:unicode/utf8"
import fe "computer:posix"
import cp "computer:checkpoint"
import le "core:encoding/endian"

// Each document owns its text and undo journal. The guest
// arena grows in place. Switching buffers does not move the other records.
Document :: struct {
    next:^Document,
    name:string,
    data:[]byte,
    count,caret:int,
    undo:Journal,
    profile:Profile,
}
Profile :: enum { Text, Bento }
first,active:^Document
heap:int
linked:string
mounted:[]byte

allocate :: proc(n:int)->([]byte,fe.Error) {
    at:=(heap+15)&~15
    if n<0 || at<0 || n>int(max(i32))-at {return nil,.Overflow}
    base:=cast([^]byte)fe_wasm_arena(u32(max(1,at+n)))
    if base==nil {return nil,.No_Memory}
    heap=at+n
    return base[at:heap],.None
}

reserve :: proc(d:^Document,n:int)->fe.Error {
    if n<0 {return .Overflow}
    if n<=len(d.data) {return .None}
    next:=allocate(max(n,2*len(d.data))) or_return
    copy(next,d.data)
    d.data=next
    return .None
}

remember :: proc() {
    if active==nil {return}
    active.count,active.caret=len(doc),caret
}

select_document :: proc(d:^Document) {
    remember()
    finding,pasting=false,false
    active=d
    doc=d.data[:d.count]
    caret,anchor=d.caret,d.caret
    repeats,typing=0,false
    mode=.Normal if vim else .Insert
    pending,dragging,top,left=0,false,0,0
    revision+=1
    cooldown=0
    reveal()
}

find_document :: proc(name:string)->^Document {
    for d:=first;d!=nil;d=d.next {if d.name==name {return d}}
    return nil
}

new_document :: proc(name:string,size:int)->(result:^Document,err:fe.Error) {
    block:=allocate(size_of(Document)+len(name)) or_return
    d:=(^Document)(raw_data(block))
    d^={}
    label:=block[size_of(Document):]
    copy(label,name)
    d.name=string(label)
    if name!="" {d.profile=.Bento}
    reserve(d,size) or_return
    d.next,first=first,d
    return d,.None
}

// Source mounts only exist for the lifetime of the cable. The cart has
// no filesystem path from its peer and never reads that peer's other files.
follow :: proc(h:fe.Host)->fe.Error {
    length,err:=fe.file_size(h,"mnt/pin/name")
    if err!=.None || length==0 {
        if linked!="" {linked="";attempted,published=0,0;dirty=true}
        return .None
    }
    if length>u32(max(i32)) {return .Invalid}
    if len(mounted)<int(length) {mounted=allocate(int(length)) or_return}
    name:=fe.read_file(h,"/mnt/pin/name",mounted) or_return
    if string(name)==linked {return .None}
    dest:=find_document(string(name))
    if dest==nil {
        n:=fe.file_size(h,"mnt/pin/source") or_return
        if n>u32(max(i32)) {return .Invalid}
        dest=new_document(string(name),int(n)) or_return
        bytes:=fe.read_file(h,"/mnt/pin/source",dest.data) or_return
        dest.count=len(bytes)
    }
    linked=dest.name
    attempted,published=0,0
    select_document(dest)
    return .None
}

fields:=[?]cp.Field{{1,.U32,1,0}}

// A portable FGS1 array, active document first. Each record holds byte
// lengths, source, name and editor preferences. Nothing refers to a GPU.
@(export)
fe_cart_checkpoint :: proc "c"(out:[^]byte,cap:u32)->i32 {
    context=fe.guest_context()
    remember()
    size:=u64(0)
    for d:=first;d!=nil;d=d.next {size+=12+u64(d.count)+u64(len(d.name))}
    if size>u64(cap) {return i32(fe.Error.Overflow)}
    n:=cp.begin_array(out,cap,4,u32((size+3)/4),fields[:])
    if n<72 {return n}
    rest:=out[72:n]
    for pass in 0..<2 {
        for d:=first;d!=nil;d=d.next {
            if (pass==0)!=(d==active) {continue}
            le.put_u32(rest,.Little,u32(d.count))
            copy(rest[4:],d.data[:d.count])
            rest=rest[d.count+4:]
            le.put_u32(rest,.Little,u32(len(d.name)))
            copy(rest[4:],d.name)
            rest=rest[4+len(d.name):]
            le.put_u32(rest,.Little,u32(d.profile)|u32(vim)<<1)
            rest=rest[4:]
        }
    }
    for &b in rest {b=0}
    return n
}

restore :: proc(h:fe.Host)->fe.Error {
    size,err:=fe.file_size(h,"mnt/resume/state.fgs1")
    if err==.Not_Found {return .None}
    if err!=.None || size<76 || size>u32(max(i32)) {return .Invalid}
    bytes:=allocate(int(size)) or_return
    data:=fe.read_file(h,"/mnt/resume/state.fgs1",bytes) or_return
    if len(data)<76 || !cp.valid(data) {return .Invalid}
    rest:=data[72:]
    for len(rest)>=4 {
        n,_:=le.get_u32(rest,.Little)
        if n>u32(len(rest)-4) {return .Invalid}
        text:=rest[4:][:n]
        rest=rest[4+n:]
        // A pre-Editor checkpoint had just one unnamed Orbit buffer.
        name,flags:="prism/orbit.mesh.bento",u32(1)
        if len(rest)>=8 {
            k,_:=le.get_u32(rest,.Little)
            if k>u32(len(rest)-8) {return .Invalid}
            name=string(rest[4:][:k])
            flags,_=le.get_u32(rest[4+k:],.Little)
            rest=rest[8+k:]
        } else if len(rest)>3 || active!=nil {return .Invalid}
        if !utf8.valid_string(string(text)) || !utf8.valid_string(name) || find_document(name)!=nil || flags>3 {return .Invalid}
        d:=new_document(name,len(text)) or_return
        d.count=copy(d.data,text)
        d.profile=Profile(flags&1)
        if active==nil {vim=flags&2!=0;select_document(d)}
    }
    return .None
}
