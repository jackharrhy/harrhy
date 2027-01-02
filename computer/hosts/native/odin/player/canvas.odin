package player

import le "core:encoding/endian"
import w "../../../../core/wasm"
import "../../../../sdk/odin/canvas"
import "../../../../sdk/odin/pins"
import "../../../../core/projection"
import session "../../../../shared/session"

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
        d.root.guest.files["mnt/canvas.patch"]=v.patch[:]
        dirty=true
    }
    if v.board!=0 && app!=nil && app.canvas_ack!=nil {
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
send_changes :: proc(d:^Desktop,app:^Player,tx:[]byte) -> string {
    // The validator removes pane controls from the submitted TX. Only
    // committed effect spans refer to the compacted payload.
    for ev in d.root.stream.submission.effects {
        if ev.kind!=.Event {continue}
        if ev.id==canvas.RESOURCE_REQUEST {
            session.graph_request(&d.graph,d.slots[:],tx[ev.data.offset:][:ev.data.count],d.canvas.board!=0)
            d.topology=true
            continue
        }
        if ev.id==canvas.RESTORE_ASSET {
            body:=tx[ev.data.offset:][:ev.data.count]
            if len(body)<=4 || !state_valid(body[4:]) {continue}
            epoch:=le.unchecked_get_u32le(body)
            for slot,i in d.slots {
                if slot.handle!=ev.resource || slot.epoch!=epoch {continue}
                pane:=&d.panes[i]
                if pane.guest==nil || slot.state!=session.LIVE || slot.pins&(pins.AUDIO_OUT|pins.AUDIO_SINK)==0 {continue}
                if resize(&pane.restore_asset,len(body)-4)!=nil {return "checkpoint allocation failed"}
                copy(pane.restore_asset[:],body[4:])
                // A freshly live pane can receive its score before the
                // mixer has discovered its checkpoint capability.
                if pane.asset_snapshot!=nil {deliver_asset(pane)}
                break
            }
            continue
        }
        if app==nil || d.canvas.board==0 || ev.resource!=d.canvas.board {continue}
        if ev.id!=canvas.PROPOSE && ev.id!=canvas.WRITE {continue}
        data:=tx[ev.data.offset:][:ev.data.count]
        serial,body,ok:=projection.proposal(ev.id,ev.resource,data)
        if !ok {return "invalid canvas proposal"}
        if app.propose!=nil {
            app.propose(app.link,ev.resource,serial,body)
        } else if app.guest!=nil && app.link==nil && canvas.batch(body) {
            // A local inspector has one editable parameter. Coalesce
            // cursor movement and deliver the most recent setpoint.
            for off:=0;off<len(body);off+=size_of(canvas.Change) {
                c:=canvas.record(body[off:])
                if c.kind!=canvas.FIELD || c.board!=u32le(ev.resource) || !canvas.valid(c) {continue}
                le.unchecked_put_u32le(d.local_control[:],serial)
                copy(d.local_control[4:],body[off:][:size_of(canvas.Change)])
                app.guest.files["mnt/desktop/control"]=d.local_control[:]
            }
        }
    }
    return ""
}

@(private)
deliver_asset :: proc(pane:^Pane) {
    pane.guest.files["mnt/pin/shared.fgs1"]=pane.restore_asset[:]
    append(&pane.controls.events,w.Event(w.Open_Route("/panel/state")))
}
