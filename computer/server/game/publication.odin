package game

import "core:encoding/endian"
import n "../../core/network"
import "../../sdk/odin/canvas"

// A projection of the existing journal. The immutable payloads already
// belong to fields[tick]. Rejected gestures never reach a document subscriber.
Publication :: struct {tick:u64, rows:[]byte}

record_publications :: proc(s:^Authority,m:n.Message,state:[]byte,frame:n.World_Frame) {
    if m.action!=STUDIO_ACTION {return}
    body:=s.fields[m.tick]
    if m.player!=0 {
        if frame.decision==0 {record_batch(s,m.tick,body)}
        return
    }
    if m.subject>u32(len(state)-len(frame.entities)) {return}
    for accepted in state[len(state)-int(m.subject):] {
        if len(body)<8 {return}
        size:=int(endian.unchecked_get_u32le(body[4:]))
        if size>len(body)-8 {return}
        if accepted==1 {record_batch(s,m.tick,body[8:][:size])}
        body=body[8+size:]
    }
}

record_batch :: proc(s:^Authority,tick:u64,rows:[]byte) {
    body:=rows
    if !canvas.batch(body) {return}
    for len(body)>0 {
        c:=canvas.record(body)
        count:=size_of(canvas.Change)
        if c.kind==canvas.ASSET {
            size:=canvas.asset_size(c,len(body)/count-1)
            if size<=0 {return}
            count+=((size+7)/8)*size_of(canvas.Change)
        } else if c.kind==canvas.CELL_EDIT || c.kind==canvas.ASSET_EDIT {
            for count<len(body) {
                next:=canvas.record(body[count:])
                if next.kind!=c.kind || next.node!=c.node {break}
                count+=size_of(canvas.Change)
            }
        }
        switch c.kind {
        case canvas.ASSET,canvas.CELL_EDIT,canvas.ASSET_EDIT,canvas.WIRE,canvas.UNWIRE,canvas.PANE,canvas.PANEL,canvas.FIELD:
            append(&s.publications,Publication{tick,body[:count]})
        }
        body=body[count:]
    }
}

DOC_PUBLICATION :: 0x50414e4c
publication :: proc(s:^Authority,m:n.Message,out:^[]byte)->n.Message {
    if out==nil || m.sequence>u64(len(s.publications)) {return {status=.Denied}}
    reply:=n.Message{kind=.Read,action=DOC_PUBLICATION,sequence=m.sequence,tick=u64(len(s.world.journal))}
    if m.sequence<u64(len(s.publications)) {
        p:=s.publications[m.sequence]
        out^=p.rows
        reply.tick=p.tick
        reply.sequence+=1
        reply.argument=u32(len(p.rows))
    }
    return reply
}
