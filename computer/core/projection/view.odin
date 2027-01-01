package projection

import le "core:encoding/endian"
import "../../sdk/odin/canvas"
import "../../sdk/odin/pins"
import card "../../sdk/odin/audio"

// World owns the document. Retain one full view so a newly opened compositor
// can catch up even if the game advances several ticks between presentations.
View :: struct {
    image, patch: [dynamic]byte,
    board: u32,
    serial: [4]byte,
    layout: [2]u32,
    density, attenuation: u32,
    sockets:[dynamic]canvas.Socket,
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
    fixed :: size_of(canvas.View)
    if len(data)<fixed {return false}
    count:=int(le.unchecked_get_u32le(data[offset_of(canvas.View,sockets):]))
    if count<0 || count>(len(data)-fixed)/size_of(canvas.Socket) { return false }
    pointer:=int(le.unchecked_get_u32le(data[offset_of(canvas.View,pointer_socket):]))
    if pointer<0 || pointer>count {return false}
    H:=fixed+count*size_of(canvas.Socket)
    E :: size_of(canvas.Entry)
    if len(data)<H || le.unchecked_get_u32le(data[4:])!=board || board==0 { return false }
    size,density,ok:=extent(data)
    if !ok { return false }
    // A malformed patch must not retarget an existing cable or partly
    // overwrite the last accepted document. Validate the whole envelope first.
    tag:=le.unchecked_get_u32le(data)
    body:=data[H:]
    if tag==canvas.VIEW {
        if len(body)%E!=0 {return false}
    } else {
        if tag!=canvas.PATCH || view.board!=board || len(body)%(E+4)!=0 ||
           count!=len(view.sockets) || len(view.image)<H {return false}
        rows:=u32((len(view.image)-H)/E)
        for pos:=0; pos<len(body); pos+=4+E {
            row:=le.unchecked_get_u32le(body[pos:])
            if row>rows {return false}
            if row==rows {rows+=1}
        }
    }
    for i in 0..<count {
        s:=canvas.socket_at(data[fixed:],i)
        if pointer==i+1 && s.pin!=pins.IMAGE+1 {return false}
        switch s.pin {
        case pins.IMAGE: // An empty physical inlet has no image.
        case pins.IMAGE+1,pins.SPEAKER: if s.image!=0 {return false}
        case: return false
        }
        if canvas.socket_name(&s)=="" || !(abs(s.x)<=1 && abs(s.y)<=1) {return false}
        for j in 0..<i {
            prev:=canvas.socket_at(data[fixed:],j)
            if canvas.socket_name(&prev)==canvas.socket_name(&s) {return false}
        }
        if tag==canvas.PATCH && (view.sockets[i].name!=s.name ||
           view.sockets[i].pin!=s.pin) {return false}
    }
    if resize(&view.sockets,count)!=nil {return false}
    for &s,i in view.sockets {s=canvas.socket_at(data[fixed:],i)}
    view.layout,view.density=size,density
    view.attenuation=le.unchecked_get_u32le(data[offset_of(canvas.View,attenuation):])
    if tag==canvas.VIEW {
        clear(&view.patch)
        clear(&view.image)
        append(&view.image,..data)
        view.board=board
        return true
    }
    // A sleeping viewer may have missed a tick. Stitch checks this base
    // before reading the delta and can still request the retained image.
    tick :: offset_of(canvas.View,tick)
    clear(&view.patch)
    append(&view.patch,..data[:fixed])
    append(&view.patch,..view.image[tick:tick+4])
    append(&view.patch,..data[fixed:])
    for len(body)>0 {
        row:=le.unchecked_get_u32le(body)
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
