package projection

import le "core:encoding/endian"
import "../../sdk/odin/canvas"
import card "../../sdk/odin/audio"

// World owns the document. Retain one full view so a newly opened compositor
// can catch up even if the game advances several ticks between presentations.
View :: struct {
    image: [dynamic]byte,
    board: u32,
    serial: [4]byte,
    layout: [2]u32,
    density: u32,
}

extent :: proc(data:[]byte) -> (size:[2]u32, density:u32, ok:bool) {
    if len(data)<size_of(canvas.View) { return }
    header:[size_of(canvas.View)]byte
    copy(header[:],data)
    v:=transmute(canvas.View)header
    size={u32(v.width),u32(v.height)}
    density=u32(v.density)
    ok=min(size.x,size.y)>=64 && max(size.x,size.y)<=16384 && density>=25 && density<=800
    return
}

receive :: proc(view:^View, board:u32, data:[]byte) -> bool {
    H :: size_of(canvas.View)
    E :: size_of(canvas.Entry)
    if len(data)<H || le.unchecked_get_u32le(data[4:])!=board || board==0 { return false }
    size,density,ok:=extent(data)
    if !ok { return false }
    view.layout,view.density=size,density
    tag:=le.unchecked_get_u32le(data)
    body:=data[H:]
    if tag==canvas.VIEW {
        if len(body)%E!=0 { return false }
        clear(&view.image)
        append(&view.image,..data)
        view.board=board
        return true
    }
    if tag!=canvas.PATCH || view.board!=board || len(body)%(E+4)!=0 { return false }
    for len(body)>0 {
        row:=le.unchecked_get_u32le(body)
        if row>u32((len(view.image)-H)/E) { return false }
        offset:=H+int(row)*E
        if offset==len(view.image) { resize(&view.image,offset+E) }
        copy(view.image[offset:],body[4:4+E])
        body=body[4+E:]
    }
    copy(view.image[4:H],data[4:H])
    return true
}

proposal :: proc(id,board:u32,data:[]byte) -> (serial:u32, body:[]byte, ok:bool) {
    if board==0 { return }
    switch id {
    case canvas.PROPOSE:
        if len(data)<=4 || !canvas.batch(data[4:]) || canvas.record(data[4:]).board!=u32le(board) { return }
        return le.unchecked_get_u32le(data),data[4:],true
    case canvas.WRITE:
        if len(data)!=size_of(card.Eject) { return }
        bytes:[size_of(card.Eject)]byte
        copy(bytes[:],data)
        eject:=transmute(card.Eject)bytes
        if card.valid_eject(eject) && eject.board==u32le(board) { return 0,data,true }
    }
    return
}
