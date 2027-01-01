// One FGS1 record. The C codec owns the format and validation. Carts encode
// the payload explicitly, including the clock, and validate it before commit.
package checkpoint

import fe "computer:posix"

foreign import codec "footbag.o"

Tag :: enum u32 { Bytes = 1, U32, I32, F32, Handle }
Field :: struct {
    id:     u32,
    tag:    Tag,
    arity:  u32,
    offset: u32,
}
@(private)
Buffer :: struct {
    data: [^]u8,
    len:  u32,
}

@(private, default_calling_convention="c")
foreign codec {
    cj_load_checkpoint :: proc(host: fe.Host, dst: [^]u8, size: u32) -> i32 ---
    fe_marshal_array :: proc(out: Buffer, stride, count: u32, fields: [^]Field, n: u32) -> i32 ---
    fe_marshal_validate_bytes :: proc(p:[^]u8, n:u32) -> i32 ---
    fb_libc_time_units_300 :: proc() -> u64 ---
    fe_wasm_restore_clock :: proc(t: u64) -> i32 ---
}

INVALID :: i32(fe.Error.Invalid)

valid :: proc(slab: []u8) -> bool {
    return len(slab) > 0 && u64(len(slab)) <= u64(max(u32)) &&
           fe_marshal_validate_bytes(raw_data(slab),u32(len(slab))) == 0
}

clock :: proc "contextless" () -> u64 {
    return fb_libc_time_units_300()
}

restore_clock :: proc "contextless" (time: u64) -> i32 {
    return fe_wasm_restore_clock(time)
}

// Reserve a typed array and return the full FGS1 byte count. The caller
// writes its little-endian records into the payload at the end.
begin_array :: proc "contextless" (out: [^]u8, cap, stride, count: u32, fields: []Field) -> i32 {
    if out == nil { return INVALID }
    return fe_marshal_array({out, cap}, stride, count, raw_data(fields), u32(len(fields)))
}

save :: proc "contextless" (out: [^]u8, cap: u32, fields: []Field, payload: []u8) -> i32 {
    n := begin_array(out,cap,u32(len(payload)),1,fields)
    if n < 0 { return n }
    copy(out[int(n)-len(payload):int(n)], payload)
    return n
}

// A byte sequence uses the allocation count. Field arity is only 16 bits.
save_bytes :: proc "contextless"(out:[^]u8, cap:u32, payload:[]u8) -> i32 {
    fields := [1]Field{{1,.Bytes,1,0}}
    n := begin_array(out,cap,1,u32(len(payload)),fields[:])
    if n < 0 { return n }
    copy(out[int(n)-len(payload):int(n)],payload)
    return n
}

// A missing mount means cold boot (0). A positive result means the exact
// schema matched. Keep the cart's live state untouched on every failure.
load :: proc "contextless" (host: fe.Host, fields: ^[$N]Field, payload: ^[$M]u8) -> i32 {
    HEADER :: 56 + 16*N
    SIZE :: HEADER + M
    slab, expected: [SIZE]u8
    n := cj_load_checkpoint(host, &slab[0], SIZE)
    if n == 0 {return 0}
    if n != SIZE || fe_marshal_validate_bytes(&slab[0], SIZE) != 0 {return INVALID}
    if fe_marshal_array({raw_data(expected[:]), SIZE}, M, 1, raw_data(fields[:]), N) != SIZE {
        return INVALID
    }
    for i in 0..<HEADER {
        if slab[i] != expected[i] { return INVALID }
    }
    copy(payload[:], slab[HEADER:])
    return SIZE
}
