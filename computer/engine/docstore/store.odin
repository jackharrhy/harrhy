package docstore

import "core:os"
import "core:crypto/sha2"
import le "core:encoding/endian"
import "core:mem"
import "core:strings"
import a "../../core/assets"
import "../../sdk/odin/canvas"
import documents "../../shared/documents"

// Keep only the latest committed value per field. The journal still
// retains every live change (including presence) for deterministic replay.
Store :: struct {
    path: string,
    fields: [dynamic]canvas.Change,
    slots: []u32,
    end, base: int,
    last_write: int,
    digest: a.Digest,
    replace, failed: bool,
}

destroy :: proc(store:^Store) {
    delete(store.fields)
    delete(store.slots)
    store^={}
}

reserve :: proc(store:^Store,n:int) -> bool {
    if len(store.slots)/2>=n { return true }
    count:=documents.capacity(n)
    if count==0 { return false }
    slots,err:=make([]u32,count)
    if err!=nil { return false }
    documents.reindex(slots,store.fields[:])
    delete(store.slots)
    store.slots=slots
    return true
}

// A single-writer document starts with a checkpoint followed by whole
// gestures. Each frame ends in a chained digest, which is its commit marker.
PREFIX :: 12 // tag, payload size, inverted size
HEADER :: PREFIX+size_of(a.Digest)
LEGACY_HEADER :: 36

checksum :: proc(previous:a.Digest,prefix,body:[]byte) -> (result:a.Digest) {
    h:sha2.Context_256
    sha2.init_256(&h)
    parent:=previous
    sha2.update(&h,parent[:])
    sha2.update(&h,prefix)
    sha2.update(&h,body)
    sha2.final(&h,result[:])
    return
}

replay :: proc(s:^Store,body:[]byte,initial:bool,max_file:u32) -> bool {
    if !canvas.batch(body,initial) { return false }
    if initial && !reserve(s,len(body)/size_of(canvas.Change)) { return false }
    for at:=0;at<len(body);at+=size_of(canvas.Change) {
        c:=canvas.record(body[at:])
        if !canvas.durable(c) || !reserve(s,len(s.fields)+1) { return false }
        i,bucket:=documents.lookup(s.slots,s.fields[:],c)
        if i==len(s.fields) {
            if (i+1)*size_of(canvas.Change)>int(max_file) || append(&s.fields,c)!=1 { return false }
            s.slots[bucket]=u32(i+1)
        } else {
            prior:=s.fields[i]
            // Older snapshots indexed wires by both ends. A tombstone
            // for a displaced source must never clear its replacement.
            if initial && ((c.kind!=canvas.WIRE && c.kind!=canvas.UNWIRE) ||
                prior.property==c.property && prior.x==c.x) {return false}
            if c.kind==canvas.UNWIRE && (prior.property!=c.property || prior.x!=c.x) {continue}
            s.fields[i]=c
        }
    }
    return true
}

open :: proc(store:^Store,path:string,max_file:u32) -> string {
    if path=="" { return "missing Canvas storage path" }
    store.path=path
    if !os.exists(path) { return "" }
    data,err:=os.read_entire_file(path,context.allocator)
    if err!=nil { return "cannot read saved Canvas" }
    defer delete(data)
    if len(data)<4 { return "invalid saved Canvas header" }
    if string(data[:4])=="SCD1" {
        if len(data)<=LEGACY_HEADER || len(data)-LEGACY_HEADER>int(max_file) { return "invalid saved Canvas size" }
        body:=data[LEGACY_HEADER:]
        hash:=a.digest(body)
        if string(hash[:])!=string(data[4:LEGACY_HEADER]) || !replay(store,body,true,max_file) {
            return "invalid saved Canvas"
        }
        // Upgrade atomically on the first durable change, never just by reading.
        store.replace=true
        return ""
    }
    for store.end<len(data) {
        tail:=data[store.end:]
        initial:=store.end==0
        tag:="SCD2" if initial else "TXN2"
        if string(tail[:min(len(tail),4)])!=tag[:min(len(tail),4)] { return "invalid saved Canvas tag" }
        if len(tail)<PREFIX {
            if initial { return "invalid saved Canvas header" }
            store.replace=true
            break
        }
        n:=le.unchecked_get_u32le(tail[4:])
        if n==0 || n>max_file || n%size_of(canvas.Change)!=0 || ~n!=le.unchecked_get_u32le(tail[8:]) {
            return "invalid saved Canvas length"
        }
        if len(tail)<HEADER+int(n) {
            // A torn append is never replayed. Leave the file untouched until
            // a subsequent successful checkpoint replaces the incomplete tail.
            if initial { return "invalid saved Canvas checkpoint" }
            store.replace=true
            break
        }
        body:=tail[PREFIX:PREFIX+int(n)]
        hash:=checksum(store.digest,tail[:PREFIX],body)
        if string(hash[:])!=string(tail[PREFIX+int(n):HEADER+int(n)]) ||
           !replay(store,body,initial,max_file) { return "invalid saved Canvas" }
        store.digest=hash
        store.end+=HEADER+int(n)
        if initial { store.base=store.end }
    }
    return ""
}

checkpoint :: proc(path:string,frame:[]byte) -> bool {
    dir:=os.dir(path)
    if issue:=os.make_directory_all(dir,{.Read_User,.Write_User,.Execute_User}); issue!=nil && issue!=.Exist { return false }
    f,err:=os.create_temp_file(dir,".canvas-*")
    if err!=nil { return false }
    tmp:=strings.clone(os.name(f))
    defer delete(tmp)
    n,issue:=os.write(f,frame)
    ok:=issue==nil && n==len(frame) && os.sync(f)==nil
    os.close(f)
    if ok && os.rename(tmp,path)==nil { return true }
    os.remove(tmp)
    return false
}

commit :: proc(s:^Store,delta:[]byte) -> bool {
    image:=mem.slice_to_bytes(s.fields[:])
    // Bound replay work by the live image size. Amortize small boards over
    // at least one 4 KiB block. This threshold never restricts a document.
    full:=s.replace || s.end==0 || s.end-s.base+HEADER+len(delta)>max(4096,len(image))
    body:=image if full else delta
    frame,err:=make([]byte,HEADER+len(body))
    if err!=nil { return false }
    defer delete(frame)
    copy(frame,"SCD2" if full else "TXN2")
    le.unchecked_put_u32le(frame[4:],u32(len(body)))
    le.unchecked_put_u32le(frame[8:],~u32(len(body)))
    prev:=s.digest
    if full { prev={} }
    hash:=checksum(prev,frame[:PREFIX],body)
    copy(frame[PREFIX:],body)
    copy(frame[PREFIX+len(body):],hash[:])
    if full {
        if !checkpoint(s.path,frame) { return false }
        s.end,s.base=len(frame),len(frame)
        s.replace=false
    } else {
        file,issue:=os.open(s.path,{.Write})
        if issue!=nil { return false }
        defer os.close(file)
        size,e:=os.file_size(file)
        if e!=nil || size!=i64(s.end) { return false }
        n,w:=os.write_at(file,frame,size)
        if w!=nil || n!=len(frame) || os.sync(file)!=nil { return false }
        s.end+=n
    }
    s.last_write=len(frame)
    s.digest=hash
    return true
}

save :: proc(store:^Store,changes:[]byte,max_file:u32) -> bool {
    store.last_write=0
    if store.failed || !canvas.batch(changes) || len(changes)>int(max_file) { return false }
    n:=len(changes)/size_of(canvas.Change)
    if n==1 && !canvas.durable(canvas.record(changes)) { return true }
    prior:=len(store.fields)
    undo:[dynamic]canvas.Change
    delta:[dynamic]canvas.Change
    defer delete(undo)
    defer delete(delta)
    success:=false
    defer {
        if !success {
            for i:=len(undo)-1;i>=0;i-=1 {
                old:=undo[i]
                index,_:=documents.lookup(store.slots,store.fields[:],old)
                store.fields[index]=old
            }
            resize(&store.fields,prior)
            documents.reindex(store.slots,store.fields[:])
        }
    }
    for at:=0;at<len(changes);at+=size_of(canvas.Change) {
        c:=canvas.record(changes[at:])
        if !canvas.durable(c) { continue }
        if !reserve(store,len(store.fields)+1) { return false }
        i,slot:=documents.lookup(store.slots,store.fields[:],c)
        if i==len(store.fields) {
            if (i+1)*size_of(canvas.Change)>int(max_file) || append(&store.fields,c)!=1 { return false }
            store.slots[slot]=u32(i+1)
        } else {
            if store.fields[i]==c { continue }
            if append(&undo,store.fields[i])!=1 { return false }
            store.fields[i]=c
        }
        if append(&delta,c)!=1 { return false }
    }
    success=len(delta)==0 || commit(store,mem.slice_to_bytes(delta[:]))
    // An I/O error may have left a partial frame. Reopen before any retry.
    store.failed=!success
    return success
}
