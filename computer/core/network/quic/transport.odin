// H3zero owns TLS, HTTP/3 stream prefixes and the UDP packet loop. Only
// the packet loop sees its pointers. Other threads address a connection by
// generation, even when the allocator reuses an old connection's address.
package quic

import "base:runtime"
import "core:slice"
import "core:sync"
import "core:time"
import n ".."

when ODIN_OS == .Windows {
    foreign import lib {
        "../../../target/quic/transport.lib",
        "system:ws2_32.lib", "system:bcrypt.lib", "system:crypt32.lib",
        "system:libssl.lib", "system:libcrypto.lib",
    }
} else {
    foreign import lib {
        "../../../target/quic/bridge.o",
        "../../../target/quic/identity.o",
        "../../../target/quic/build/libpicohttp-core.a",
        "../../../target/quic/build/libpicoquic-core.a",
        "../../../target/quic/build/_deps/picotls-build/libpicotls-openssl.a",
        "../../../target/quic/build/_deps/picotls-build/libpicotls-minicrypto.a",
        "../../../target/quic/build/_deps/picotls-build/libpicotls-core.a",
        "system:ssl", "system:crypto",
    }
}

Kind :: enum i32 {Bound, Open, Stream, Fin, Datagram, Closed, Wake, Hosted, Provide}
Handler :: #type proc "c"(user, link: rawptr, kind: Kind, stream: u64, data: [^]byte, size: uint) -> i32
@(default_calling_convention="c")
foreign lib {
    fb_quic_identity :: proc(cert,key:cstring,digest:^u8) -> i32 ---
    fb_quic_certificate :: proc(cert:cstring,digest:^u8) -> i32 ---
    fb_quic_start :: proc(handler: Handler, data: rawptr, ip: cstring, port: i32, cert, key, name, path, origin: cstring, connections: u32, hosted_origin: cstring) -> rawptr ---
    fb_quic_wake :: proc(ep: rawptr) -> i32 ---
    fb_quic_free :: proc(ep: rawptr) ---
    fb_quic_payload :: proc(link: rawptr) -> uint ---
    fb_quic_window :: proc(link: rawptr) -> u64 ---
    fb_quic_stream :: proc(link: rawptr, priority: u8) -> u64 ---
    fb_quic_priority :: proc(link:rawptr,stream:u64,priority:u8) -> i32 ---
    fb_quic_write :: proc(link: rawptr, stream: u64, data: [^]byte, size: uint, fin: i32) -> i32 ---
    fb_quic_datagram :: proc(link: rawptr, data: [^]byte, size: uint) -> i32 ---
    fb_quic_ready :: proc(link: rawptr) -> i32 ---
    h3zero_provide_datagram_buffer :: proc(ctx: rawptr, length: uint, more: i32) -> [^]byte ---
    fb_quic_end :: proc(link: rawptr) ---
}

Event :: struct {
    kind: Kind,
    peer, stream, window: u64,
    payload: int,
    priority:u8, // Set once on the first write. Zero leaves the stream unchanged.
    data: []byte,
}
Publication :: struct {
    frame: []byte,
    offset: int,
}

Endpoint :: struct {
    pump: rawptr,
    lock: sync.Mutex,
    wake: sync.Cond,
    incoming, outgoing: [dynamic]Event,
    head: int,
    next: u64,
    peers: map[rawptr]u64,
    links: map[u64]rawptr,
    states: map[u64]Publication,
    client: bool,
    resource_stream:u64,
}

notify :: proc "c"(user, link: rawptr, kind: Kind, stream: u64, data: [^]byte, size: uint) -> i32 {
    context = runtime.default_context()
    ep := (^Endpoint)(user)
    sync.mutex_lock(&ep.lock)
    defer sync.mutex_unlock(&ep.lock)
    if kind == .Wake {
        for e in ep.outgoing {
            defer delete(e.data)
            l := ep.links[e.peer]
            if l == nil {continue}
            if e.kind == .Closed {fb_quic_end(l); continue}
            if e.kind == .Provide {
                if fb_quic_ready(l) != 0 {retire(ep, e.peer)}
                continue
            }
            if e.kind == .Datagram {
                fb_quic_datagram(l, raw_data(e.data), uint(len(e.data)))
                continue
            }
            id:=e.stream
            if ep.client && id==max(u64) {
                if ep.resource_stream==0 {ep.resource_stream=fb_quic_stream(l,8)}
                id=ep.resource_stream
                if id==max(u64) {fb_quic_end(l); continue}
            }
            if e.priority!=0 && fb_quic_priority(l,id,e.priority)!=0 {
                fb_quic_end(l)
                continue
            }
            if fb_quic_write(l, id, raw_data(e.data), uint(len(e.data)), i32(e.kind == .Fin)) != 0 {
                fb_quic_end(l)
            }
        }
        clear(&ep.outgoing)
        return 0
    }
    e := Event{kind=kind, peer=ep.peers[link], stream=stream}
    switch kind {
    case .Open, .Hosted:
        ep.next += 1
        ep.peers[link], ep.links[ep.next] = ep.next, link
        e.peer = ep.next
        e.payload = int(fb_quic_payload(link))
        if ep.client {
            e.stream = fb_quic_stream(link, 4)
            if e.stream == max(u64) {fb_quic_end(link); return 0}
        }
    case .Provide:
        // H3zero has already removed the WebTransport prefix and QUIC
        // overhead from this offer. Never pad or split to a guessed MTU.
        state, pending := ep.states[e.peer]
        if !pending {return 0}
        count, more := n.page_size(len(state.frame), state.offset, int(size))
        dst := h3zero_provide_datagram_buffer(data, uint(count), i32(more))
        if dst != nil && count != 0 {
            state.offset = n.write_page(dst[:count], state.frame, state.offset)
            if more {ep.states[e.peer] = state}
        }
        // H3zero clears readiness on the last offer, even on a failed
        // reservation. Let the next publication arm the callback again.
        if !more {retire(ep, e.peer)}
        return 0
    case .Closed:
        retire(ep, e.peer)
        delete_key(&ep.links, e.peer)
        delete_key(&ep.peers, link)
    case .Stream, .Fin, .Datagram:
        if e.peer == 0 {return -1}
        if kind==.Stream || kind==.Fin {e.window=fb_quic_window(link)}
        if size != 0 {e.data = slice.clone(data[:size])}
    case .Bound:
    case .Wake: unreachable()
    }
    append(&ep.incoming, e)
    sync.cond_signal(&ep.wake)
    return 0
}

// Called under the endpoint lock.
retire :: proc(ep: ^Endpoint, peer: u64) {
    if state, ok := ep.states[peer]; ok {
        delete(state.frame)
        delete_key(&ep.states, peer)
    }
}

// One replaceable frame per peer. Older unsent ranges disappear as soon
// as a newer simulation tick arrives, including under congestion.
publish :: proc(ep: ^Endpoint, peer: u64, frame: []byte) -> bool {
    if len(frame) <= n.HEADER {return false}
    context.allocator = runtime.default_context().allocator
    sync.mutex_lock(&ep.lock)
    defer sync.mutex_unlock(&ep.lock)
    if ep.pump == nil || ep.links[peer] == nil {return false}
    previous, pending := ep.states[peer]
    ep.states[peer] = Publication{frame=slice.clone(frame)}
    if pending {
        delete(previous.frame)
        return true
    }
    append(&ep.outgoing, Event{kind=.Provide, peer=peer})
    if len(ep.outgoing)>1 || fb_quic_wake(ep.pump)==0 {return true}
    pop(&ep.outgoing)
    retire(ep, peer)
    return false
}

// A single reader takes ownership of each returned byte slice.
next :: proc(ep: ^Endpoint, timeout := 5*time.Second) -> (Event, bool) {
    sync.mutex_lock(&ep.lock)
    defer sync.mutex_unlock(&ep.lock)
    for ep.head == len(ep.incoming) {
        if timeout <= 0 || !sync.cond_wait_with_timeout(&ep.wake, &ep.lock, timeout) {return {}, false}
    }
    e := ep.incoming[ep.head]
    ep.head += 1
    if ep.head == len(ep.incoming) {
        clear(&ep.incoming)
        ep.head = 0
    } else if ep.head > len(ep.incoming)/2 {
        copy(ep.incoming[:], ep.incoming[ep.head:])
        resize(&ep.incoming, len(ep.incoming)-ep.head)
        ep.head = 0
    }
    return e, true
}

// Editors may call us with a scratch arena installed. Both sides of the
// packet loop must use the same long-lived allocator for queued payloads.
send :: proc(ep: ^Endpoint, e: Event) -> bool {
    context.allocator = runtime.default_context().allocator
    sync.mutex_lock(&ep.lock)
    defer sync.mutex_unlock(&ep.lock)
    if ep.pump == nil || ep.links[e.peer] == nil {return false}
    copy := Event{kind=e.kind, peer=e.peer, stream=e.stream, priority=e.priority}
    if len(e.data) > 0 {copy.data = slice.clone(e.data)}
    append(&ep.outgoing, copy)
    if len(ep.outgoing) > 1 || fb_quic_wake(ep.pump) == 0 {return true}
    delete(pop(&ep.outgoing).data)
    return false
}

// Call after all producers and the reader have returned.
stop :: proc(ep: ^Endpoint) {
    context.allocator = runtime.default_context().allocator
    fb_quic_free(ep.pump)
    for e in ep.incoming[ep.head:] {delete(e.data)}
    for e in ep.outgoing {delete(e.data)}
    delete(ep.incoming)
    delete(ep.outgoing)
    delete(ep.links)
    for _, state in ep.states {delete(state.frame)}
    delete(ep.states)
    delete(ep.peers)
    ep^ = {}
}

// Borrow configuration strings until stop. A listener needs both a key
// and cert. A client needs a trust anchor and a matching server name.
start :: proc(ep: ^Endpoint, ip: cstring, port: i32, cert: cstring, key: cstring = nil, name: cstring = nil, origin: cstring = nil,
              connections: u32 = 1, path: cstring = "/session", hosted_origin:cstring=nil) -> bool {
    if ep.pump != nil || connections == 0 {return false}
    ep.client = key == nil
    ep.pump = fb_quic_start(notify, ep, ip, port, cert, key, name, path, origin, connections, hosted_origin)
    if ep.pump != nil {
        first, ok := next(ep)
        if ok && first.kind == .Bound {return true}
        delete(first.data)
    }
    stop(ep)
    return false
}
