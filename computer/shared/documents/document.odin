// Keep the replicated rows in journal order. The index is disposable and
// contains only row numbers, so a room arena can grow without pointer fixups.
package document_index

import "../../sdk/odin/canvas"
import "../../sdk/odin/pins"

capacity :: proc(count:int) -> int {
    n:=16
    for n/2<count {
        if n>max(int)/2 { return 0 }
        n*=2
    }
    return n
}

mix :: proc(v:u32) -> u32 {
    x:=(v~(v>>16))*0x7feb352d
    x=(x~(x>>15))*0x846ca68b
    return x~(x>>16)
}

hash :: proc(c:canvas.Change) -> u32 {
    k:=u32(c.kind)
    if k==canvas.DELETE_NOTE { k=canvas.NOTE }
    base:=(u32(c.board)*0x9e3779b9+u32(c.node))*0x85ebca6b
    h:=base+u32(c.property)
    if k==canvas.FIELD {h=h*31+u32(c.x)}
    if k==canvas.WIRE || k==canvas.UNWIRE {
        k=canvas.WIRE
        h=base+u32(c.y) if c.y!=pins.PROBE else (h*31+u32(c.x))*31+u32(c.y)
    }
    return mix(h*31+k)
}

// Return the existing row or the next append position and the bucket to fill.
// The caller reserves capacity for the whole batch before publishing any edit.
lookup :: proc(slots:[]u32, rows:[]$T, c:canvas.Change) -> (row,bucket:int) {
    mask:=len(slots)-1
    at:=int(hash(c)&u32(mask))
    for slots[at]!=0 {
        i:=int(slots[at]-1)
        when T==canvas.Entry {
            if canvas.same_field(rows[i].change,c) { return i,at }
        } else {
            if canvas.same_field(rows[i],c) { return i,at }
        }
        at=(at+1)&mask
    }
    return len(rows),at
}

reindex :: proc(slots:[]u32, rows:[]$T) {
    for &s in slots { s=0 }
    for v,i in rows {
        c:canvas.Change
        when T==canvas.Entry { c=v.change } else { c=v }
        _,at:=lookup(slots,rows,c)
        slots[at]=u32(i+1)
    }
}

// Resolve first imports against the committed header, including gestures
// already accepted from another editor in this same authority tick.
asset_available :: proc(slots:[]u32, rows:[]canvas.Entry, claim,header:canvas.Change)->bool {
    if header.kind!=canvas.ASSET || header.property!=0 ||
       header.board!=claim.board || header.node!=claim.node {return false}
    if len(rows)==0 {return true}
    at,_:=lookup(slots,rows,header)
    return at==len(rows)
}

// Property IDs follow the document schema, never a machine pointer or struct offset.
// A property can carry a pair of values that must change together.
property :: proc(board,node,key,x:u32,y:u32=0) -> canvas.Change {
    return {u32le(board),canvas.PROPERTY,u32le(node),u32le(key),u32le(x),u32le(y)}
}

