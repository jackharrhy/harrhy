// The C encoder owns vertex layout. Build directly in the next FE packet.
package draw

import le "core:encoding/endian"
import fe "computer:posix"

Vertex :: struct {
    p, normal: [3]f32,
    uv: [2]f32,
    color: u32,
}
#assert(size_of(Vertex) == 36 && offset_of(Vertex,color) == 32)

foreign import resources "footbag.o"
@(private, default_calling_convention="c")
foreign resources {
    fe_write_vertex :: proc(dst: [^]u8, vertex: ^Vertex) ---
    fe_cmd_mesh_vertices :: proc(r: Ring, id, nv, ni, first: u32, data: [^]u8, count: u32) -> i32 ---
}

// Empty replacement drops both buffers and their residency charge.
release_mesh :: proc(r: Ring, id: u32) -> fe.Error {
    packet: [12]byte
    le.put_u32(packet[:],.Little,id)
    return submit(r,.Mesh,packet[:])
}

// Update a contiguous range of encoded vertices in an existing mesh.
mesh_vertices :: proc(r: Ring, id, nv, ni, first: u32, data: []u8) -> fe.Error {
    if len(data) == 0 || len(data)%36 != 0 || u64(len(data)) > u64(max(u32)) { return .Invalid }
    return fe.Error(fe_cmd_mesh_vertices(r,id,nv,ni,first,raw_data(data),u32(len(data)/36)))
}

mesh :: proc(r: Ring, id: u32, vertices: []Vertex, indices: []u32 = nil) -> fe.Error {
    if id == 0 || len(vertices) == 0 { return .Invalid }
    bytes := 12 + u64(len(vertices))*36 + u64(len(indices))*4
    space, _ := tail(r)
    if bytes > u64(len(space)) { return .Overflow }
    packet := space[:bytes]
    le.put_u32(packet, .Little, id)
    le.put_u32(packet[4:], .Little, u32(len(vertices)))
    le.put_u32(packet[8:], .Little, u32(len(indices)))
    dst := raw_data(packet[12:])
    for &v,i in vertices { fe_write_vertex(dst[i*36:], &v) }
    elements := packet[12+len(vertices)*36:]
    for index,i in indices { le.put_u32(elements[i*4:], .Little, index) }
    return submit(r,.Mesh,packet)
}

// Fill pixels directly before calling submit(r,.Texture,packet).
texture_packet :: proc(storage: []u8, id, w, h: u32, mipmaps := false) -> (packet, pixels: []u8) {
    if id == 0 || w == 0 || h == 0 || len(storage) < 16 ||
       u64(w)*u64(h) > u64(len(storage)-16)/4 { return nil,nil }
    packet = storage[:16+4*int(w)*int(h)]
    le.put_u32(packet,.Little,id)
    le.put_u32(packet[4:],.Little,w)
    le.put_u32(packet[8:],.Little,h)
    le.put_u32(packet[12:],.Little,mipmaps ? 0x80000000 : 0)
    pixels = packet[16:]
    return
}

// A resident texture is defined and updated through the same row protocol.
// Its wire header packs the full height and the first destination row.
texture_rows_packet :: proc(storage: []u8, id, w, height, first, count: u32) -> (packet, pixels: []u8) {
    if height > u32(max(u16)) || first >= height || count > height-first { return nil,nil }
    region := height<<16 | first
    if region == 0x80000000 { return nil,nil } // reserved for mip generation
    packet, pixels = texture_packet(storage,id,w,count)
    if packet != nil { le.put_u32(packet[12:],.Little,region) }
    return
}

// Smallest full-width band covering all edits, [first,end). A single
// command bounds submission cost even for scattered pixels on a scope.
// Compare to the last presented image, so dropped revisions are harmless.
changed_rows :: proc(previous, current: []byte, stride: int) -> (first, end: int) {
    assert(stride > 0 && len(current)%stride == 0)
    end = len(current)/stride
    if len(previous) != len(current) { return }
    for first < end {
        at := first*stride
        if string(previous[at:at+stride]) != string(current[at:at+stride]) { break }
        first += 1
    }
    for end > first {
        at := (end-1)*stride
        if string(previous[at:at+stride]) != string(current[at:at+stride]) { break }
        end -= 1
    }
    return
}

// Release a guest texture slot via FE_TEX_RELEASE (id, 0, 0, 0xffffffff).
release_texture :: proc(r: Ring, id: u32) -> fe.Error {
    if id == 0 { return .Invalid }
    packet: [16]u8
    le.put_u32(packet[0:], .Little, id)
    le.put_u32(packet[4:], .Little, 0)
    le.put_u32(packet[8:], .Little, 0)
    le.put_u32(packet[12:], .Little, 0xffffffff)
    return submit(r, .Texture, packet[:])
}

@(private, default_calling_convention="c")
foreign resources {
    fe_cmd_push_tex_upload_indexed :: proc(r: Ring, id,w,h: u32, palette: [^]u8, n: u32, pixels: [^]u8, count: u32) -> fe.Error ---
}

// One RGB triplet per palette entry, one byte per texel.
indexed :: proc(r: Ring, id,w,h: u32, palette, indices: []u8) -> fe.Error {
    if len(palette) != 768 || u64(len(indices)) != u64(w)*u64(h) ||
       u64(len(indices)) > u64(max(u32)) { return .Invalid }
    return fe_cmd_push_tex_upload_indexed(r,id,w,h,raw_data(palette),768,raw_data(indices),u32(len(indices)))
}
