package fe

import "computer:jobs"
import le "core:encoding/endian"

Document_Op :: enum u32 { Replace = 6, Preview = 7 }

select_document :: proc(h: Host, key: string) -> Error {
    if len(key) == 0 || len(key) > 64 { return .Invalid }
    reply: [4]u8
    got := fe_sys(h,9,raw_data(key),u32(len(key)),raw_data(reply[:]),4)
    n,_ := le.get_u32(reply[:],.Little)
    if got < 0 { return Error(got) }
    return .None if got == 4 && n == u32(len(key)) else .Invalid
}
DOCUMENT_PAYLOAD :: 1024 - 8

foreign import fe "footbag.o"
@(private, default_calling_convention="c")
foreign fe {
    fe_sys :: proc(h: Host, op: u32, req: [^]u8, n: u32, reply: [^]u8, capacity: u32) -> i32 ---
}

@(private)
Document_Write :: struct {
    host: Host,
    op: Document_Op,
    source: []u8,
    at: int,
    err: Error,
}

@(private)
document_chunk :: proc(w: ^Document_Write) -> jobs.Status {
    req: [8+DOCUMENT_PAYLOAD]u8
    reply: [4]u8
    le.put_u32(req[:4], .Little, u32(w.at))
    le.put_u32(req[4:8], .Little, u32(len(w.source)))
    n := copy(req[8:], w.source[w.at:])
    got := fe_sys(w.host, u32(w.op), raw_data(req[:]), u32(n+8), raw_data(reply[:]), 4)
    next, _ := le.get_u32(reply[:], .Little)
    if got != 4 || next != u32(w.at+n) {
        w.err = got < 0 ? Error(got) : .Invalid
        return .Failed
    }
    w.at += n
    return w.at == len(w.source) ? .Done : .More
}

// Only the acknowledged byte offset survives a yield. Keep the source
// unchanged until the cursor reaches the end or the host refuses it.
write_document :: proc(h: Host, op: Document_Op, source: []u8, cursor: ^int, chunks: int) -> Error {
    if len(source) == 0 || u64(len(source)) > 0xffffffff || cursor == nil ||
       cursor^ < 0 || cursor^ > len(source) || chunks <= 0 { return .Invalid }
    if cursor^ == len(source) { return .None }
    w := Document_Write{host=h, op=op, source=source, at=cursor^}
    jobs.run(&w, chunks, document_chunk)
    cursor^ = w.at
    return w.err
}

SYS_DOCUMENT_NOTE :: u32(10)
SYS_AUDIO_BINAURAL :: u32(0x4155)
SYS_AUDIO_ACOUSTIC_SCENE :: u32(0x4156)

// One 300 Hz quantum of 48 kHz mono. The result is interleaved stereo.
// One source per call. The provider retains convolution history across quanta.
binaural :: proc(h: Host, id: u32, direction: [3]f32, req: []f32, stereo: [][2]f32) -> bool {
    if len(stereo)==0 || len(stereo)%160!=0 || len(req)!=len(stereo)+4 { return false }
    req[0]=transmute(f32)id
    for x,i in direction { req[1+i]=x }
    n := u32(len(stereo)*8)
    return fe_sys(h,SYS_AUDIO_BINAURAL,cast([^]u8)raw_data(req),u32(len(req)*4),cast([^]u8)raw_data(stereo),n)==i32(n)
}

acoustic_scene :: proc(h: Host, values: []f32) -> bool {
    result: u32
    return fe_sys(h,SYS_AUDIO_ACOUSTIC_SCENE,cast([^]u8)raw_data(values),u32(len(values)*4),cast([^]u8)&result,4)==4
}

// Equal length rows. Each 16-byte header precedes its mono samples.
// The reply is one contiguous stereo stream per row, in input order.
binaural_batch :: proc(h: Host, rows: []f32, stereo: [][2]f32) -> bool {
    n := u32(len(stereo)*8)
    return fe_sys(h,SYS_AUDIO_BINAURAL,cast([^]u8)raw_data(rows),u32(len(rows)*4),cast([^]u8)raw_data(stereo),n)==i32(n)
}

append_record :: proc(h: Host, record: []byte) -> u32 {
    reply: [4]byte
    if fe_sys(h,SYS_DOCUMENT_NOTE,raw_data(record),u32(len(record)),raw_data(reply[:]),4) != 4 { return 0 }
    id,_ := le.get_u32(reply[:],.Little)
    return id
}
