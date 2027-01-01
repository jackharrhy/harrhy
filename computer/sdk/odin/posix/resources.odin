package fe

import le "core:encoding/endian"

// Keep this opaque open in live instance memory only. Each reader belongs
// to a single input and a single callback host.
Reader :: distinct [2]u32
PAGE_HEADER :: 16

foreign import fe "footbag.o"
@(private, default_calling_convention="c")
foreign fe {
    cj_input :: proc(host: Host, path: cstring, reader: ^Reader, dst: [^]u8, cap: u32) -> i32 ---
    cj_publish :: proc(host: Host, path: cstring, src: [^]u8, len: u32) -> i32 ---
}

// Fixed-format inputs reject truncation as well as short records. The
// caller supplies storage for the page header followed by its payload.
read_record :: proc(h: Host, path: cstring, reader: ^Reader, storage: []byte) -> ([]byte, bool) {
    if len(storage) < PAGE_HEADER || len(storage) > 4<<20 {return nil, false}
    n := cj_input(h, path, reader, raw_data(storage), u32(len(storage)))
    if int(n) != len(storage) {return nil, false}
    total, _ := le.get_u64(storage[8:], .Little)
    if total != u64(len(storage)-PAGE_HEADER) {return nil, false}
    return storage[PAGE_HEADER:], true
}

publish :: proc(h: Host, path: cstring, data: []byte) -> bool {
    return len(data) <= 4<<20 && cj_publish(h, path, raw_data(data), u32(len(data))) == 0
}
