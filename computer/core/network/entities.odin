// FBS1 begins with the world header followed by one motion row per player
// and bag. Variable-size machine state stays on the reliable journal.
package network

import "core:encoding/endian"

entity_rows :: proc(state:[]byte) -> []byte {
    if len(state)<40 {return nil}
    count:=u64(endian.unchecked_get_u32le(state[32:]))+u64(endian.unchecked_get_u32le(state[36:]))
    size:=40+40*count
    if size>u64(len(state)) {return nil}
    return state[:size]
}

// Include the command that produced these poses. A client already at the
// preceding tick can advance without requesting the same command again.
// It still checks the entire simulation digest before presenting the frame.
entity_size :: proc(rows:[]byte) -> int {return len(rows)+len(Packet)+4}

entity_write :: proc(dst:[]byte,rows:[]byte,m:Message,mounts:bool) -> bool {
    if len(rows)<40 || len(dst)!=entity_size(rows) || m.tick!=endian.unchecked_get_u64le(rows) {return false}
    copy(dst,rows)
    endian.unchecked_put_u32le(dst[len(rows):],u32(mounts))
    packet:=encode(m)
    copy(dst[len(rows)+4:],packet[:])
    return true
}

entity_command :: proc(s:^Snapshot,next:u64) -> (Message,bool) {
    if s.tick==0 || s.tick!=next {return {status=.Pending},false}
    src:=s.bytes[:]
    rows:=entity_rows(src)
    if len(rows)==0 || len(src)!=entity_size(rows) || endian.unchecked_get_u64le(rows)!=next {
        return {status=.Malformed},false
    }
    flags:=endian.unchecked_get_u32le(src[len(rows):])
    m,status:=decode(src[len(rows)+4:])
    if flags>1 || status!=.OK || m.status!=.OK || m.kind!=.Input || m.tick!=next {
        return {status=.Malformed},false
    }
    return m,flags!=0
}

// Parse the versioned FBS1 payload once, before the authority updates any
// durable edits or voice positions. Extensions may follow the motion rows.
World_Frame :: struct {
    tick: u64,
    decision, revision: u32,
    entities, players: []byte,
}

world_frame :: proc(state: []byte) -> (World_Frame, bool) {
    rows := entity_rows(state)
    if len(rows) == 0 { return {}, false }
    count := int(endian.unchecked_get_u32le(rows[32:]))
    return {
        tick = endian.unchecked_get_u64le(rows),
        decision = endian.unchecked_get_u32le(rows[12:]),
        revision = endian.unchecked_get_u32le(rows[20:]),
        entities = rows, players = rows[40:40+40*count],
    }, true
}

listener_origin :: proc(frame: World_Frame, index, expected: int) -> (p: [3]f32, ok: bool) {
    if index < 0 || index >= expected || len(frame.players)/40 != expected { return }
    row := frame.players[40*index:]
    if endian.unchecked_get_u32le(row) != u32(index+1) { return }
    for &x,j in p {
        bits := endian.unchecked_get_u32le(row[16+4*j:])
        if bits & 0x7f800000 == 0x7f800000 { return {}, false }
        x = transmute(f32)bits
    }
    return p, true
}
