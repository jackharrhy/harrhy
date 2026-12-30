// Already encoded little-endian packets use the same checked ring as
// the structured writers. Only external packets require a copy.
package draw

import "core:slice"

import fe "computer:posix"

Packet :: enum u16 { Texture = 1, Mesh = 2, Triangles = 4, PCM = 5, World_Event = 19, GPU_Work = 32, GPU_Target = 33, GPU_Run = 34, GPU_Buffer = 35, GPU_Copy = 36 }

foreign import packets "footbag.o"
@(private, default_calling_convention="c")
foreign packets {
    fe_cmd_ring_tail :: proc(r: Ring, bytes, count: ^u32) -> [^]u8 ---
    fe_cmd_ring_push :: proc(r: Ring, op: Packet, flags: u16, data: [^]u8, bytes: u32) -> i32 ---
}

// Borrow the unpublished payload and inspect the number of commands sent.
// Fill a prefix and submit it before any other writer touches the ring.
tail :: proc(r: Ring) -> (packet: []u8, sent: u32) {
    bytes: u32
    p := fe_cmd_ring_tail(r, &bytes, &sent)
    if p != nil { packet = p[:bytes] }
    return
}

submit :: proc(r: Ring, op: Packet, data: []u8) -> fe.Error {
    if len(data) == 0 || u64(len(data)) > u64(max(u32)) { return .Invalid }
    return fe.Error(fe_cmd_ring_push(r, op, 0, raw_data(data), u32(len(data))))
}

// A baked instance span has the FE row layout already. Reserve once for
// the full batch, including its header, and publish only complete rows.
encoded_instances :: proc(r: Ring, mesh: u32, rows: []u8, tex: u32 = 0,
                          options: Options = {}, layers: u32 = 1) -> fe.Error {
    if len(rows) == 0 || len(rows)%size_of(Instance) != 0 || u64(len(rows)) > u64(max(u32)) {
        return .Invalid
    }
    batch, ok := begin(r, mesh, u32(len(rows)/size_of(Instance)), tex, options, layers)
    if !ok { return .Overflow }
    copy(batch.dst[:len(rows)], rows)
    batch.remaining = 0
    return finish(&batch)
}

// Record optional transfers after the mandatory work, then put the complete
// transfer range before its consumers. Marks are from the same private ring.
mark :: proc(r: Ring) -> u32 { return (^Writer)(r).written }

promote_transfers :: proc(r: Ring, first, transfers: u32) {
    w:=(^Writer)(r)
    if first>=transfers || transfers>=w.written { return }
    assert((first|transfers|w.written)&15==0)
    words:=cast([^][16]u8)w.bytes
    slice.rotate_left(words[first/16:w.written/16],int((transfers-first)/16))
}
