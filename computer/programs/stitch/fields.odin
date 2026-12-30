package stitch

import "computer:canvas"
import binding "computer:controls"
import fe "computer:posix"

Field_View :: struct {
    epoch,serial,revision:u32,
    row:int,
    delivered:canvas.Change,
}

sync_fields :: proc(h:fe.Host)->fe.Error {
    if shared.board==0 {return .None}
    size,err:=fe.file_size(h,"mnt/pin/fields")
    if err!=.None || size==0 {return .None}
    stride :: 8+size_of(binding.Field)
    if size%stride!=0 {return .Invalid}
    n:=int(size)/stride
    if !extend(&shared.reports,int(size)) || !extend(&shared.bindings,n) {return .Overflow}
    data:=fe.read_file(h,"mnt/pin/fields",shared.reports[:size]) or_return
    for i in 0..<n {
        row:=data[i*stride:]
        port,epoch:=word(row,0),word(row,4)
        if port>=u32(len(wins)) || port>=u32(len(shared.panes)) {continue}
        w:=&wins[port]
        pane:=shared.panes[port]
        if !w.used || w.state!=STITCH_PORT_LIVE || w.epoch!=epoch || pane.id==0 {continue}
        key,serial,gesture:=word(row,8),word(row,12),word(row,16)
        value:=canvas.Change{u32le(shared.board),canvas.FIELD,u32le(pane.id),u32le(key),u32le(pane.app),u32le(word(row,24))}
        before:=value
        before.y=u32le(word(row,20))
        if !canvas.valid(value) || !canvas.valid(before) {continue}
        seen:=&shared.bindings[i]
        if seen.epoch!=epoch || !canvas.same_field(seen.delivered,value) {
            // The host's compact report order can change as windows close.
            for &prior in shared.bindings[i+1:] {
                if prior.epoch==epoch && canvas.same_field(prior.delivered,value) {
                    seen^,prior=prior,seen^
                    break
                }
            }
            if seen.epoch!=epoch || !canvas.same_field(seen.delivered,value) {
                seen^={epoch=epoch,serial=serial,delivered=value,revision=~shared.field_revision}
            }
        }
        if serial!=seen.serial {
            seen.serial,seen.delivered=serial,value
            if !preview_change(value,before) {return .Overflow}
            if !control_history(before,value,gesture,epoch) {return .Overflow}
            continue
        }
        if local_target(value) {continue}
        if seen.revision!=shared.field_revision {
            seen.revision=shared.field_revision
            seen.row= -1
            for entry,j in shared.rows[:shared.count] {
                if canvas.same_field(entry.change,value) {seen.row=j;break}
            }
        }
        if seen.row<0 {continue}
        c:=shared.rows[seen.row].change
        if seen.delivered!=c {
            deliver_control(w,c)
            seen.delivered=c
        }
    }
    return .None
}

deliver_control :: proc(w:^Window,c:canvas.Change) {
    path:=binding.encode(u32(c.property),u32(c.y))
    queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_ROUTE_OPEN,data=string(path[:]))
}

control_history :: proc(base,next:canvas.Change,gesture,epoch:u32)->bool {
    h:=&shared.history
    for j:=h.at-1;j>=0;j-=1 {
        g:=&h.entries[j]
        if g.epoch!=epoch || g.gesture!=gesture || next.node!=g.after.node {break}
        if canvas.same_field(g.after,next) {g.after=next;return true}
    }
    if !extend(&h.entries,max(2*h.at,h.at+1)) {return false}
    h.entries[h.at]={base,next,gesture,epoch}
    h.at+=1
    h.count=h.at
    return true
}
