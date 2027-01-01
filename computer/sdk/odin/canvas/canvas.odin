// Canvas operations are data, never remote desktop input. The room owns
// the total order. Independent node properties merge without a graph lock.
package canvas

import controls "../controls"
import "../pins"

VIEW :: 0x31564353 // SCV1
PATCH :: 0x31504353 // SCP1, View followed by (board-local row number, Entry) pairs
WRITE :: 0x31574353 // SCW1
PROPOSE :: 0x32574353 // SCW2, local serial followed by ordinary changes
CURSOR :: 1
POSITION :: 2
NOTE :: 3
CONTENT :: 4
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
// A cart-owned FGS1 document, one field per eight bytes. Property zero
// holds the app key and exact length. Shortening it retires older tail rows.
ASSET :: 16
// Only sent in gestures. The authority folds edits into existing ASSET
// rows in order, so compacted documents and late joins need no edit log.
ASSET_EDIT :: 18
// Stable (pattern,row,channel,field), asset generation, old and new value.
CELL_EDIT :: 19
// Gesture-only condition on the immediately following ASSET header.
REQUIRE_EMPTY :: 20
FIELD :: 17 // typed control, scoped by stable pane identity and app key
RESTORE_ASSET :: 0x31415343 // CSA1, local handle + epoch + FGS1
RESOURCE_REQUEST :: 0x31525343 // CSR1, namespace revision and UTF-8 command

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
    pointer_socket:u32le, // One-based output under local focus. Zero routes to the compositor.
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
    case FIELD: return c.node!=0 && c.x!=0 && controls.valid(u32(c.property),u32(c.y))
    case PANEL:
        return c.node!=0 && c.property!=0 && c.x<=1 && c.y>>24==0 &&
            (c.y&255)<=100 && (c.y>>8&255)<=100 && (c.y>>16&255)<=100
    case CELL_EDIT: return c.node!=0 && c.property<1<<24 && c.property&7<5 && c.y<=65535
    case ASSET_EDIT: return c.node!=0 && c.property>=72 && c.y<=255
    case REQUIRE_EMPTY: return c.node!=0 && c.property==0 && c.x==0 && c.y==0
    case ASSET: return c.node!=0 && (c.property!=0 || c.x!=0 && c.y>0 && c.y<=u32le(max(i32)-16))
    case PROPERTY: return c.property!=0
    case BOUNDS:
        w,h:=transmute(f32)u32(c.x),transmute(f32)u32(c.y)
        return w>=1 && h>=1 && w<=1e7 && h<=1e7 && c.property==0
    // y is zero for deletion, one for a root pane, otherwise its project occurrence.
    case PANE: return c.node!=0 && c.property==0 && c.x!=0
    case WIRE,UNWIRE: return c.node!=0 && c.property!=0 && c.node!=c.property && pins.kind(u32(c.x),u32(c.y))!=.Invalid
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

batch :: proc(data:[]byte) -> bool {
    if len(data)==0 || len(data)%size_of(Change)!=0 { return false }
    first:=record(data)
    for at:=0;at<len(data);at+=size_of(Change) {
        c:=record(data[at:])
        if !valid(c) || c.board!=first.board { return false }
    }
    return true
}

connection :: proc(board,src,pin,dst,sink:u32) -> Change {
    return {u32le(board),WIRE,u32le(dst),u32le(src),u32le(pin),u32le(sink)}
}

same_field :: proc(a,b:Change) -> bool {
    if a.board!=b.board || a.node!=b.node { return false }
    if a.kind==WIRE || a.kind==UNWIRE {
        // Sampled inputs are assignment registers. Slab probes may fan in.
        return (b.kind==WIRE || b.kind==UNWIRE) && a.y==b.y &&
               (a.y!=pins.PROBE || a.property==b.property && a.x==b.x)
    }
    if a.property!=b.property {return false}
    if a.kind==FIELD {return b.kind==FIELD && a.x==b.x}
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
adapter :: proc(pin:u32)->string {
    switch pin {
    case pins.IMAGE:return "room_camera"
    case pins.IMAGE+1:return "projector"
    case pins.SPEAKER:return "speakers"
    }
    return ""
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

// An import replaces one complete asset. Journal compaction can retain
// individual changed fields, so this check belongs at gesture admission.
asset_size :: proc(header:Change, available:int) -> int {
    if header.kind!=ASSET || header.property!=0 || !valid(header) ||
       (u64(header.y)+7)/8>u64(available) {return 0}
    return int(header.y)
}

// A validated FGS1 record is byte-editable only if its single field
// covers every byte of every element, including arrays larger than 64 KiB.
byte_asset :: proc(size,stride,fields,shape,count,offset:u32)->bool {
    return size>72 && offset==72 && fields==1 && shape&65535==1 &&
           shape>>16==stride && u64(stride)*u64(count)==u64(size-72)
}

asset_edit :: proc(row:Change,edit:Change)->Change {
    assert(row.kind==ASSET && row.property==1+edit.property/8)
    chunk:=transmute([8]byte)([2]u32le{row.x,row.y})
    chunk[int(edit.property%8)]=byte(edit.y)
    words:=transmute([2]u32le)chunk
    out:=row
    out.x,out.y=words.x,words.y
    return out
}

asset_row :: proc(header:Change, index:int, bytes:[]byte) -> Change {
    raw:[8]byte
    copy(raw[:],bytes[8*index:])
    words:=transmute([2]u32le)raw
    return {header.board,ASSET,header.node,u32le(index+1),words.x,words.y}
}

read_asset :: proc(rows:[]byte, dst:[]byte) -> bool {
    if len(rows)<size_of(Change) {return false}
    header:=record(rows)
    if len(dst)==0 || asset_size(header,len(rows)/size_of(Change)-1)!=len(dst) {return false}
    for i:=0;i*8<len(dst);i+=1 {
        row:=record(rows[(i+1)*size_of(Change):])
        if row.kind!=ASSET || row.node!=header.node || row.board!=header.board || row.property!=u32le(i+1) {return false}
        raw:=transmute([8]byte)([2]u32le{row.x,row.y})
        copy(dst[i*8:],raw[:])
    }
    return true
}
