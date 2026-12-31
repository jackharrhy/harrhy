package session

import "base:runtime"
import desk "../../../shared/session"
import "../../../shared/relay"

movie_header:[relay.MOVIE_HEADER]byte
pending_index:[]byte
movie_unit:relay.Unit
movie_cursor:relay.Cursor
followers:[2]relay.Follower
pulse_position:u32le

@(export)
wire_formats :: proc "c" (vp8,signal,receiver:bool,plan:u32)->u32 {
    context=runtime.default_context()
    return u32(relay.image_formats(vp8,signal,receiver,plan))
}

@(export)
wire_movie_buffer :: proc "c" ()->uintptr {return uintptr(&movie_header)}

@(export)
wire_movie_length :: proc "c" (size:f64)->int {
    context=runtime.default_context()
    return relay.index_size(movie_header[:],u64(size))
}

@(export)
wire_movie_reserve :: proc "c" (n:int)->uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    delete(pending_index)
    pending_index=make([]byte,n)
    return uintptr(raw_data(pending_index))
}

@(export)
wire_movie_open :: proc "c" (size:f64)->bool {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    m,ok:=relay.movie_open(pending_index,u64(size))
    if !ok || !desk.mount_movie(&graph,true) {delete(pending_index);pending_index=nil;return false}
    pending_index=nil
    graph.media.film=m
    followers={}
    return true
}

@(export)
wire_movie_digest :: proc "c"(packet:bool)->uintptr {
    if packet {return uintptr(&movie_unit.hash)}
    return uintptr(&graph.media.film.id)
}

@(export)
wire_movie_tick :: proc "c" (now:f64) {
    context=runtime.default_context()
    desk.advance_movie(&graph,u64(now))
}

@(export)
wire_movie_follow :: proc "c" (kind:int,epoch,ms:u32,now:f64) {
    context=runtime.default_context()
    if epoch==0 {followers[kind]={};return}
    relay.follow(&followers[kind],{formats=u32le(epoch),w=u32le(ms)},u64(now))
}

@(export)
wire_movie_pulse :: proc "c" (epoch,next:u32,now:f64)->bool {
    context=runtime.default_context()
    movie_cursor={epoch=epoch,next=next}
    tick,due:=relay.pulse(&graph.media.film,&movie_cursor,u64(now))
    pulse_position=tick.w
    return due
}

@(export)
wire_movie_next :: proc "c" (epoch,next,floor:u32,kind:int,now:f64,local:bool)->bool {
    context=runtime.default_context()
    m:=&graph.media.film
    ok:bool
    if local {
        f:=&followers[kind]
        if u64(now)>f.last+3*relay.PULSE_MS {return false}
        movie_unit,ok=relay.next_unit(m,&f.cursor,kind,u64(now),f.clock)
    } else {
        movie_cursor={epoch,next,floor}
        movie_unit,ok=relay.next_unit(m,&movie_cursor,kind,u64(now),m.clock)
    }
    return ok
}

@(export)
wire_movie_info :: proc "c" (field:int)->f64 {
    m:=&graph.media.film
    switch field {
    case 0:return f64(m.image.w)
    case 1:return f64(m.image.h)
    case 2:return f64(m.image.hz)
    case 3:return f64(m.epoch)
    case 4:return f64(movie_cursor.next)
    case 5:return f64(movie_unit.ms)
    case 6:return f64(movie_unit.offset)
    case 7:return f64(movie_unit.size)
    case 8:return f64(m.image.formats)
    case 9:return f64(relay.OPUS_STEREO.formats)
    case 10:return f64(movie_cursor.floor)
    case 11:return 1 if movie_unit.discard else 0
    case 12:return f64(movie_unit.epoch)
    case 13:return f64(pulse_position)
    }
    return 0
}
