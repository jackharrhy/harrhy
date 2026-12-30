package player

import le "core:encoding/endian"
import w "../../../../core/wasm"
import "../../../../sdk/odin/canvas"
import "../../../../core/projection"

Canvas_View :: projection.View

@(private)
canvas_event :: proc(tx:[]byte) -> (w.Committed_Event,bool) {
    cursor:int
    for {
        ev,more,valid:=w.next_event(tx,&cursor)
        if !valid || !more { return {},false }
        if ev.id==canvas.VIEW { return ev,true }
    }
}

@(private)
refresh_view :: proc(d:^Desktop, app:^Player, ev:w.Committed_Event) -> string {
    v:=&d.canvas
    dirty:=false
    if ev.target!=0 {
        if !projection.receive(v,ev.target,ev.data) { return "invalid projected canvas view" }
        d.root.guest.files["mnt/canvas"]=v.image[:]
        dirty=true
    }
    if v.board!=0 && app.canvas_ack!=nil {
        serial:=app.canvas_ack(app.link,v.board)
        if serial!=0 && serial!=le.unchecked_get_u32le(v.serial[:]) {
            le.unchecked_put_u32le(v.serial[:],serial)
            d.root.guest.files["mnt/canvas.ack"]=v.serial[:]
            dirty=true
        }
    }
    if dirty { append(&d.root.controls.events,w.Event(w.Open_Route("/canvas/shared"))) }
    return ""
}

@(private)
send_changes :: proc(app:^Player,tx:[]byte) -> string {
    // The validator removes pane controls from the submitted TX. Only
    // committed effect spans refer to the compacted payload.
    for ev in app.desktop.root.stream.submission.effects {
        if ev.kind!=.Event || ev.resource!=app.desktop.canvas.board {continue}
        if ev.id!=canvas.PROPOSE && ev.id!=canvas.WRITE {continue}
        data:=tx[ev.data.offset:][:ev.data.count]
        serial,body,ok:=projection.proposal(ev.id,ev.resource,data)
        if !ok {return "invalid canvas proposal"}
        app.propose(app.link,ev.resource,serial,body)
    }
    return ""
}

adapter :: proc(jack:^canvas.Socket,app:string) -> bool {
    return canvas.socket_name(jack)==app
}
