// Canvas operations are data, never remote desktop input. The room owns
// the total order. Independent node properties merge without a graph lock.
package canvas

VIEW :: 0x31564353 // SCV1
PATCH :: 0x31504353 // SCP1, View followed by (board-local row number, Entry) pairs
WRITE :: 0x31574353 // SCW1
PROPOSE :: 0x32574353 // SCW2, local serial followed by ordinary changes
CURSOR :: 1
POSITION :: 2
NOTE :: 3
CONTENT :: 4
PARAMETER :: 5
TRANSPORT :: 6
DELETE_NOTE :: 7
VISIBLE :: 8
BOUNDS :: 9
WIRE :: 10
UNWIRE :: 11
PANE :: 12
ORIGIN :: 13
// An application-defined property has a stable key and two value words.
PROPERTY :: 14
// Cart-owned DSP1 panel state. No keyboard, camera, file or device actions.
PANEL :: 15

// A sticky belongs to (creating seat, serial). Content chunks use the
// same creator and a consecutive range of properties within the note.
TEXT_CHUNKS :: 24
note_op :: proc(kind:u32le) -> bool {
    return kind==NOTE || kind==DELETE_NOTE
}

Change :: struct {
    board, kind, node, property, x, y: u32le,
}

Entry :: struct {
    change: Change,
    author, tick: u32le,
}

View :: struct {
    tag, board, viewer, tick, occupied: u32le,
    project: [32]byte,
    // Local presentation metadata only. Document entries stay in canvas units.
    width, height, density: u32le,
    sockets:u32le, // Socket records immediately precede the document rows.
    attenuation: u32le, // 16 bits of attenuation per ear. Zero leaves a personal desk at unity.
}

valid :: proc(c:Change) -> bool {
    if c.board==0 { return false }
    switch c.kind {
    case CURSOR, POSITION, NOTE, ORIGIN:
        x,y:=transmute(f32)u32(c.x),transmute(f32)u32(c.y)
        return abs(x)<=1e7 && abs(y)<=1e7 && (c.kind==NOTE || c.property==0)
    case DELETE_NOTE: return c.x==0 && c.y==0
    case CONTENT: return true
    case PANEL:
        return c.node!=0 && c.property!=0 && c.x<=1 && c.y>>24==0 &&
            (c.y&255)<=100 && (c.y>>8&255)<=100 && (c.y>>16&255)<=100
    case PROPERTY: return c.property!=0
    case PARAMETER: return c.x<=255 && c.y==0
    case BOUNDS:
        w,h:=transmute(f32)u32(c.x),transmute(f32)u32(c.y)
        return w>=1 && h>=1 && w<=1e7 && h<=1e7 && c.property==0
    case PANE: return c.node!=0 && c.property==0 && c.x!=0 && c.y<=1
    case WIRE,UNWIRE: return c.node!=0 && c.property!=0 && c.node!=c.property
    case VISIBLE,TRANSPORT: return c.x<=1 && c.y==0 && c.property==0
    }
    return false
}

// The wire and disk use the same records. A gesture may edit several
// fields in one ordered tick. Read unaligned VFS bytes without casting.
record :: proc(data:[]byte) -> Change {
    raw:[size_of(Change)]byte
    copy(raw[:],data)
    return transmute(Change)raw
}

batch :: proc(data:[]byte, snapshot:=false) -> bool {
    if len(data)==0 || len(data)%size_of(Change)!=0 { return false }
    first:=record(data)
    for at:=0;at<len(data);at+=size_of(Change) {
        c:=record(data[at:])
        if !valid(c) || (snapshot ? !durable(c) : c.board!=first.board) { return false }
    }
    return true
}

durable :: proc(c:Change) -> bool {
    return c.kind!=CURSOR && c.kind!=TRANSPORT
}

same_field :: proc(a,b:Change) -> bool {
    if a.board!=b.board || a.node!=b.node || a.property!=b.property { return false }
    if a.kind==WIRE || a.kind==UNWIRE {
        return (b.kind==WIRE || b.kind==UNWIRE) && a.x==b.x && a.y==b.y
    }
    return a.kind==b.kind || note_op(a.kind) && note_op(b.kind)
}

// Scoped to a monitor. A project node names its terminal independently of its cart.
// Supply a retained world image to the adapter, or take its output back into
// the room. Coordinates are relative to the physical face of the monitor.
Socket :: struct {
    name:[32]byte,
    pin:u32le, // typed source or sink on the room side of the cable
    image:u32le,
    x,y:f32le,
}
socket_name :: proc "contextless" (s:^Socket) -> string {
    n:=0
    for n<len(s.name) && s.name[n]!=0 {n+=1}
    return string(s.name[:n])
}
socket_at :: proc(data:[]byte,index:int) -> Socket {
    bytes:[size_of(Socket)]byte
    copy(bytes[:],data[index*size_of(Socket):])
    return transmute(Socket)bytes
}
