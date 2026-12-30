package stitch

import "computer:canvas"
import fe "computer:posix"

// Reports are local, addressed by generation. Only a user edit produces a
// document operation. Receiving a report alone must never author a gesture.
Panel_Control :: struct {
    last,target:canvas.Change,
    epoch:u32,
    editing:bool,
}

sync_panels :: proc(h:fe.Host) -> fe.Error {
    if shared.board==0 {return .None}
    if !extend(&shared.panels,len(wins)) {return .Overflow}
    if n,err:=fe.file_size(h,"mnt/pin/panels"); err==.None && n>0 && n%16==0 {
        if !extend(&shared.reports,int(n)) {return .Overflow}
        if data,e:=fe.read_file(h,"mnt/pin/panels",shared.reports[:n]); e==.None {
            for at:=0;at+16<=len(data);at+=16 {
                port,epoch:=word(data,at),word(data,at+4)
                if port>=u32(len(shared.panes)) || port>=u32(len(wins)) || !wins[port].used || wins[port].epoch!=epoch {continue}
                panel:=&shared.panels[port]
                pane:=shared.panes[port]
                c:=canvas.Change{u32le(shared.board),canvas.PANEL,u32le(pane.id),u32le(pane.app),u32le(word(data,at+8)),u32le(word(data,at+12))}
                if !canvas.valid(c) {continue}
                if panel.epoch==epoch && panel.last!=c && panel.editing && panel.last.node==c.node {
                    if !preview_change(c,panel.last) {return .Overflow}
                    panel.editing=false
                }
                panel.last,panel.epoch=c,epoch
            }
        }
    }
    for &panel,i in shared.panels {
        c:=panel.target
        if c.kind==0 || i>=len(wins) || i>=len(shared.panes) {continue}
        w:=&wins[i]
        if !w.used || w.state!=STITCH_PORT_LIVE {continue}
        panel.target={}
        if u32(c.node)!=shared.panes[i].id || u32(c.property)!=shared.panes[i].app {continue}
        panel.editing=false
        if panel.last==c {continue}
        value:=u32(c.x)<<24 | u32(c.y)
        path:[15]byte
        copy(path[:],"/panel/")
        hex:="0123456789abcdef"; for j in 0..<8 {path[14-j]=hex[(value>>uint(j*4))&15]}
        queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_ROUTE_OPEN,data=string(path[:]))
    }
    return .None
}
