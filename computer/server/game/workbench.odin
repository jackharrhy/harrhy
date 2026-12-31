// A pane supplies the FE guest. The same client as the native window owns
// the socket, input mapping, journal order, forecast and state confirmation.
package game

import "../../engine/mapdata"

import "core:encoding/endian"
import "core:fmt"
import "core:os"
import "core:sync"
import a "../../core/assets"
import n "../../core/network"
import w "../../core/wasm"

write_pipe :: proc(data:[]byte) -> bool {
    for pos:=0;pos<len(data); {
        count,err:=os.write(os.stdout,data[pos:])
        if err!=nil || count<=0 { return false }
        pos+=count
    }
    return true
}

write_block :: proc(data:[]byte) -> bool {
    size:[4]byte
    endian.unchecked_put_u32le(size[:],u32(len(data)))
    return write_pipe(size[:]) && write_pipe(data)
}

upload_payload :: proc(c:^Client,data:[]byte) -> bool {
    return transfer_field(c,DOC_FIELD,0,data)
}

pane_tick :: proc(c:^Client, next:u64, events:[]byte, probe:bool) -> (n.Message,string) {
    if len(events)<4 || (len(events)-4)%24!=0 { return {},"invalid pane events" }
    units:=endian.unchecked_get_u32le(events)
    for at:=4;at<len(events);at+=24 {
        e:[6]u32
        for &x,i in e { x=endian.unchecked_get_u32le(events[at+4*i:]) }
        switch e[0] {
        case 1: queue(c,w.Key{e[1],e[2],e[3]})
        case 2: queue(c,w.Pointer{kind=e[1],buttons=e[2],delta={transmute(f32)e[3],transmute(f32)e[4]},wheel={0,transmute(f32)e[5]}})
        case: return {},"invalid pane control"
        }
    }
    // Poll the same cursor as the window. It retains any incomplete
    // read, so a quiet pane need not block its worker or send a second RPC.
    reply,why:=drive(c,next,!probe,false)
    if why!="" {return {},why}
    if reply.tick==0 {
        empty:n.Input
        if !write_pipe(empty[:]) {return {},"pane closed"}
        return {},""
    }
    forecast_view(c,units,c.edge>next)
    field:[]byte
    if has_payload(reply.action) {
        ok:bool
        field,ok=fetch_field(c,next,reply.argument)
        if !ok { return {},"missing journal payload" }
    }
    defer delete(field)
    c.command=n.input(reply)
    if !write_pipe(c.command[:]) || !write_pipe(c.forecast[:]) || !write_block(field) { return {},"pane closed" }
    return reply,""
}

// Private length-prefixed IPC, scoped to a single verified guest. No
// invitation or network access is exposed to the cartridge.
workbench :: proc(invite:string,pin:n.Digest) -> string {
    c:Client
    defer leave(&c)
    if err:=join(&c,invite,pin,false); err!="" { return err }
    base,ok:=fetch_base(&c,nil,context.allocator)
    if !ok { return "missing journal base" }
    config:=mapdata.session_launch(c.seats,c.seat,c.spawn_seed,c.marker,c.hosted)
    release:=pin
    ready:=write_pipe(release[:]) && write_block(base) && write_block(config[:]) && write_block(c.room[:])
    delete(base)
    if !ready { return "pane closed during join" }
    tick:u64
    pending:n.Message
    data:[]byte
    defer { delete(data) }
    for {
        header:[8]byte
        if nread,err:=os.read_full(os.stdin,header[:]); err!=nil || nread!=8 { return "" }
        op:=endian.unchecked_get_u32le(header[:])
        size:=int(endian.unchecked_get_u32le(header[4:]))
        if size>len(data) { delete(data); data=make([]byte,size) }
        body:=data[:size]
        if nread,err:=os.read_full(os.stdin,body); err!=nil || nread!=size { return "short pane message" }
        switch op {
        case 1,7:
            if pending.tick!=0 { return "unconfirmed pane tick" }
            why:string
            pending,why=pane_tick(&c,tick+1,body,op==7)
            if why!="" { return why }
        case 2:
            if pending.tick==0 { return "missing pane tick" }
            if why:=confirm_tick(&c,pending,body); why!="" { return why }
            tick=pending.tick
            // Only the verified tick can retire a proposal. Reads of other
            // players' edits (including historical groups) never count.
            receipt:=byte(1)
            if c.studio_reply==tick {
                receipt=2
                c.studio_reply=0
            }
            pending={}
            if !write_pipe([]byte{receipt}) { return "" }
        case 3:
            if pending.tick==0 || size<60 { return "invalid finish request" }
            rev:=endian.unchecked_get_u32le(body)
            rows:=make([]byte,size-4)
            copy(rows,body[4:])
            append(&c.payloads,rows)
            append(&c.pending,n.Message{kind=.Input,player=c.seat,action=15,revision=rev,subject=1,argument=u32(len(rows))})
        case 4:
            if pending.tick==0 || !write_pipe([]byte{byte(confirm_save(&c,pending.tick,a.digest(body)))}) { return "save receipt failed" }
        case 5:
            if pending.tick==0 || size<=69 || size>1024 { return "invalid pane note" }
            id:[4]byte
            endian.unchecked_put_u32le(id[:],u32(send_note(&c,body)))
            if !write_pipe(id[:]) { return "note receipt failed" }
        case 6:
            if (pending.tick==0 && tick==0) || size==0 { return "invalid studio packet" }
            propose(&c,0,0,body)
        case: return fmt.tprintf("unknown pane operation %d",op)
        }
    }
}

owned_client :: proc(path:string,pin:n.Digest) {
    defer delete(path)
    defer sync.atomic_store(&interrupted,true)
    if err:=workbench(path,pin); err!="" { fmt.eprintln(err) }
}

// The projected desktop shares the game's ordered input stream. Keep the
// compositor serial local and acknowledge it only on a confirmed reply.
Canvas_Ticket :: struct { board, serial:u32 }

propose :: proc(data:rawptr,board,serial:u32,body:[]byte) {
    c:=(^Client)(data)
    if c.controls.guest { return }
    payload:=make([]byte,len(body))
    copy(payload,body)
    append(&c.payloads,payload)
    append(&c.pending,n.Message{kind=.Input,player=c.seat,action=STUDIO_ACTION,argument=u32(len(body))})
    if board!=0 { append(&c.tickets,Canvas_Ticket{board,serial}) }
}

canvas_ack :: proc(data:rawptr,board:u32)->u32 {
    c:=(^Client)(data)
    return c.ack.serial if c.ack.board==board else 0
}
