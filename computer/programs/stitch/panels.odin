package stitch

import "computer:canvas"
import comp "shared:composition"
import cp "computer:checkpoint"
import "computer:draw"
import fe "computer:posix"

// Reports are local, addressed by generation. Only a user edit produces a
// document operation. Receiving a report alone must never author a gesture.
Panel_Control :: struct {
    last,target:canvas.Change,
    epoch:u32,
    editing,authoring,restore:bool,
    authored:u32,
    previous:[]byte,
    length:int,
    generation:u32le,
}

// Compacted rows can arrive in any order, and shrinking a checkpoint
// leaves old rows beyond its new extent. Only the header defines its size.
restore_asset :: proc(r:draw.Ring, port:u32, pane:Pane_Record, current:[]byte) -> fe.Error {
    rows:=shared.rows[:shared.count]
    n:int
    for row in rows {
        c:=row.change
        if c.kind==canvas.ASSET && u32(c.node)==pane.id && c.property==0 && u32(c.x)==pane.app {
            n=canvas.asset_size(c,len(rows))
            shared.panels[port].generation=row.tick
            break
        }
    }
    if n==0 {return .None}
    if !extend(&shared.asset,16+n) {return .Overflow}
    b:=shared.asset[:16+n]
    chunks,got:=(n+7)/8,0
    for row in rows {
        c:=row.change
        if c.kind!=canvas.ASSET || u32(c.node)!=pane.id || c.property==0 || u32(c.property)>u32(chunks) {continue}
        raw:=transmute([8]byte)([2]u32le{c.x,c.y})
        copy(b[16+8*int(c.property-1):],raw[:])
        got+=1
    }
    if got!=chunks || !cp.valid(b[16:]) || string(current)==string(b[16:]) {return .None}
    return send_asset(r,&wins[port],b)
}

send_asset :: proc(r:draw.Ring,w:^Window,b:[]byte) -> fe.Error {
    n:=len(b)-16
    put(b,0,canvas.RESTORE_ASSET)
    put(b,4,w.handle)
    put(b,8,u32(n+4))
    put(b,12,w.epoch)
    draw.submit(r,.World_Event,b) or_return
    return .None
}

sync_panels :: proc(h:fe.Host,r:draw.Ring) -> fe.Error {
    if shared.board==0 {return .None}
    if !extend(&shared.panels,len(wins)) {return .Overflow}
    if n,err:=fe.file_size(h,"mnt/pin/panels"); err==.None && n>0 {
        if !extend(&shared.reports,int(n)) {return .Overflow}
        if data,e:=fe.read_file(h,"mnt/pin/panels",shared.reports[:n]); e==.None {
            for at:=0;at+24<=len(data); {
                row:=data[at:]
                size:=int(word(row,20))
                if size<0 || size>len(row)-24 {return .Invalid}
                at+=24+size
                asset:=row[24:][:size]
                port,epoch,serial:=word(row,0),word(row,4),word(row,16)
                if port>=u32(len(shared.panes)) || port>=u32(len(wins)) || !wins[port].used || wins[port].epoch!=epoch {continue}
                panel:=&shared.panels[port]
                pane:=shared.panes[port]
                c:=canvas.Change{u32le(shared.board),canvas.PANEL,u32le(pane.id),u32le(pane.app),u32le(word(row,8)),u32le(word(row,12))}
                if !canvas.valid(c) {continue}
                if panel.epoch==epoch && panel.last!=c && panel.editing && panel.last.node==c.node {
                    if !preview_change(c,panel.last) {return .Overflow}
                    panel.editing=false
                }
                if panel.epoch!=epoch || panel.last.node!=c.node {
                    panel.restore=true
                    panel.authoring=false
                } else if panel.authored!=serial && panel.authoring && cp.valid(asset) {
                    if size>72 && panel.length==size && string(panel.previous[:72])==string(asset[:72]) &&
                       canvas.byte_asset(u32(size),word(asset,32),word(asset,36),word(asset,44),word(asset,64),word(asset,68)) {
                        // Compare to this cart's last report, never to a potentially
                        // newer remote edit. Adjacent cells can share one chunk.
                        doc,extent:=comp.scan(asset[72:],dense=true)
                        for value,j in asset[72:] {
                            if panel.previous[j+72]==value {continue}
                            edit:=canvas.Change{c.board,canvas.ASSET_EDIT,c.node,u32le(72+j),panel.generation,u32le(value)}
                            if extent>0 {
                                address,ok:=comp.locate(&doc,j)
                                if !ok {return .Invalid}
                                edit.kind,edit.property=canvas.CELL_EDIT,u32le(address)
                                edit.y|=u32le(panel.previous[j+72])<<8
                                reverse:=edit
                                reverse.y=(edit.y&255)<<8 | edit.y>>8
                                if !control_history(reverse,edit,serial,epoch) {return .Overflow}
                            }
                            if !append_change(edit) {return .Overflow}
                        }
                    } else if !publish_asset(pane.id,pane.app,asset) {return .Overflow}
                    panel.authoring,panel.restore=false,false
                }
                if panel.length!=size || panel.epoch!=epoch {dirty=true}
                if size>0 {
                    if !extend(&panel.previous,size) {return .Overflow}
                    panel.length=copy(panel.previous,asset)
                } else {panel.length=0}
                panel.authored=serial
                panel.last,panel.epoch=c,epoch
                if panel.restore && size!=0 && wins[port].state==STITCH_PORT_LIVE {
                    restore_asset(r,port,pane,asset) or_return
                    panel.restore=false
                }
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
        send_panel(w,u32(c.x)<<24 | u32(c.y))
    }
    return .None
}

send_panel :: proc(w:^Window,value:u32) {
    path:[15]byte
    copy(path[:],"/panel/")
    hex:="0123456789abcdef"; for j in 0..<8 {path[14-j]=hex[(value>>uint(j*4))&15]}
    queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_ROUTE_OPEN,data=string(path[:]))
}

publish_asset :: proc(id,app:u32,asset:[]byte)->bool {
    header:=canvas.Change{u32le(shared.board),canvas.ASSET,u32le(id),0,u32le(app),u32le(len(asset))}
    if !append_change(header) {return false}
    for j in 0..<(len(asset)+7)/8 {
        if !append_change(canvas.asset_row(header,j,asset)) {return false}
    }
    return true
}
