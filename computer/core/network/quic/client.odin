package quic

import "base:runtime"
import "core:time"
import n ".."

// One ordered journal stream per player. The packet loop owns the endpoint.
// Bytes following a reply remain in the current chunk for the next read.
Client :: struct {
    endpoint: Endpoint,
    peer, stream: u64,
    records: n.Records,
    latest:n.Snapshot,
    pages:n.Pages,
    generation,snapshots:u64,
    resource_bytes:[dynamic]byte,
    chunk, rest: []byte,
    failed, finished: bool,
    // Called synchronously by the reader. The slice is borrowed for this call.
    media: proc(user:rawptr,bytes:[]byte),
    media_user: rawptr,
}

dial :: proc(c:^Client,port:i32,cert:cstring,ip:cstring="127.0.0.1",name:cstring="localhost",path:cstring="/session") -> bool {
    if port<1 || port>65535 || !start(&c.endpoint,ip,port,cert,name=name,path=path) {return false}
    e,ok := next(&c.endpoint)
    defer delete(e.data,runtime.default_context().allocator)
    if !ok || e.kind!=.Open {
        stop(&c.endpoint)
        return false
    }
    c.peer,c.stream = e.peer,e.stream
    return true
}

close :: proc(c:^Client) {
    if c.endpoint.pump==nil {return}
    // A FIN retires only the journal stream. Explicitly close the underlying
    // QUIC connection too, or every short-lived client consumes a server
    // connection until the idle timeout expires.
    if send(&c.endpoint,{kind=.Closed,peer=c.peer}) {
        start_time := time.tick_now()
        for {
            left := 250*time.Millisecond-time.tick_since(start_time)
            if left<=0 {break}
            e,ok := next(&c.endpoint,left)
            delete(e.data,runtime.default_context().allocator)
            if !ok || e.kind==.Closed {break}
        }
    }
    stop(&c.endpoint)
    n.free_pages(&c.pages)
    delete(c.resource_bytes)
    delete(c.latest.bytes)
    delete(c.chunk,runtime.default_context().allocator)
    c^ = {}
}

write :: proc(c:^Client,m:n.Message) -> bool {
    packet := n.encode(m)
    return !c.failed && !c.finished && send(&c.endpoint,{kind=.Stream,peer=c.peer,stream=c.stream,data=packet[:]})
}

// Payloads come from the packet loop's heap, even when a world editor
// has installed its short-lived compilation arena on the calling thread.
fill :: proc(c:^Client,timeout:time.Duration) -> bool {
    start_time := time.tick_now()
    for !c.failed && !c.finished {
        left := timeout-time.tick_since(start_time)
        if timeout>0 && left<=0 {break}
        e,ok := next(&c.endpoint,max(0,left))
        if !ok {
            if timeout==0 {return false}
            break
        }
        delete(c.chunk,runtime.default_context().allocator)
        c.chunk,c.rest = e.data,nil
        if e.kind==.Datagram {
            context.allocator=runtime.default_context().allocator
            if e.peer!=c.peer {continue}
            if n.receive_page(&c.pages,&c.latest,c.generation,e.data) {
                ack:=n.snapshot_ack(c.generation,c.latest.tick)
                send(&c.endpoint,{kind=.Datagram,peer=c.peer,data=ack[:]})
                c.snapshots+=1
            } else if c.media!=nil && n.is_speech(e.data) {
                c.media(c.media_user,e.data)
            }
            continue
        }
        if e.peer==c.peer && e.stream!=c.stream && e.stream==c.endpoint.resource_stream && e.kind==.Stream {
            context.allocator=runtime.default_context().allocator
            append(&c.resource_bytes,..e.data)
            continue
        }
        if e.peer!=c.peer || e.stream!=c.stream || (e.kind!=.Stream && e.kind!=.Fin) {break}
        c.finished = e.kind==.Fin
        c.rest = e.data
        if len(c.rest)>0 {return true}
    }
    c.failed = true
    return false
}

// A UI thread can yield on a partial attachment and resume on the next
// poll. An empty remainder means the next record may be decoded.
read_into :: proc(c:^Client,remaining:^[]byte,blocking:bool) -> bool {
    if c.failed || c.records.used!=0 {return false}
    for len(remaining^)>0 {
        if len(c.rest)==0 && !fill(c,5*time.Second if blocking else 0) {return false}
        nbytes:=copy(remaining^,c.rest)
        remaining^=remaining^[nbytes:]
        c.rest=c.rest[nbytes:]
    }
    return true
}

read_exact :: proc(c:^Client,dst:[]byte) -> bool {
    remaining:=dst
    return read_into(c,&remaining,true)
}

poll :: proc(c:^Client,timeout:time.Duration=0) -> (n.Message,bool) {
    start_time:=time.tick_now()
    for !c.failed {
        if packet,ready:=n.consume(&c.records,&c.rest); ready {
            m,status:=n.decode(packet)
            if status==.OK {return m,true}
            break
        }
        left := timeout-time.tick_since(start_time)
        if timeout>0 && left<=0 {break}
        if !fill(c,max(0,left)) {return {status=.Fault},c.failed}
    }
    c.failed = true
    return {status=.Fault},true
}

wait_reply :: proc(c:^Client) -> n.Message {
    reply,_ := poll(c,5*time.Second)
    return reply
}

request :: proc(c:^Client,m:n.Message) -> n.Message {
    if !write(c,m) {return {status=.Fault}}
    return wait_reply(c)
}

exchange :: proc(c:^Client,requests,replies:[]n.Message) -> bool {
    if len(requests)==0 || len(requests)!=len(replies) {return false}
    for m in requests {
        if !write(c,m) {c.failed=true; return false}
    }
    for &reply in replies {
        reply=wait_reply(c)
        if c.failed {return false}
    }
    return true
}
