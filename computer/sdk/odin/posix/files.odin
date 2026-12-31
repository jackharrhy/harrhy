package fe

import le "core:encoding/endian"

Host :: distinct rawptr

Error :: enum i32 {
    None        =  0,
    Invalid     = -1,
    No_Memory   = -2,
    Not_Found   = -3,
    Unsupported = -4,
    Overflow    = -5,
    Again       = -6,
}

foreign import fe "footbag.o"

@(private, default_calling_convention="c")
foreign fe {
    fe_read_file :: proc(host: Host, path: cstring, dst: [^]u8, cap: u32) -> i32 ---
    fe_read_at :: proc(host: Host, path: cstring, offset: u32, dst: [^]u8, cap: u32) -> i32 ---
}

@(private)
prefix :: proc "contextless" (dst: []u8, n: i32) -> ([]u8, Error) {
    if n < 0 { return nil, Error(n) }
    if int(n) > len(dst) { return nil, .Invalid }
    return dst[:n], .None
}

// STAT can distinguish an empty mount from an absent one. It also lets a
// caller plan bounded positional reads before borrowing command-ring space.
file_size :: proc(host: Host, path: string) -> (u32, Error) {
    if len(path) == 0 || len(path) > 512 { return 0, .Invalid }
    req: [4+512]u8
    reply: [4]u8
    le.put_u32(req[:4], .Little, u32(len(path)))
    copy(req[4:], path)
    VFS_STAT :: 1
    got := fe_sys(host, VFS_STAT, raw_data(req[:]), u32(len(path)+4), raw_data(reply[:]), 4)
    if got < 0 { return 0, Error(got) }
    if got != 4 { return 0, .Invalid }
    size, _ := le.get_u32(reply[:], .Little)
    return size, .None
}

// Read a complete file. The C reader handles response-sized chunks.
read_file :: proc "contextless" (host: Host, path: cstring, dst: []u8) -> ([]u8, Error) {
    if len(dst) > 0x7fffffff { return nil, .Overflow }
    return prefix(dst, fe_read_file(host, path, raw_data(dst), u32(len(dst))))
}

// Make one positional read. The returned slice may be shorter than dst.
read_at :: proc "contextless" (host: Host, path: cstring, offset: u32, dst: []u8) -> ([]u8, Error) {
    if len(dst) > 0x7fffffff { return nil, .Overflow }
    return prefix(dst, fe_read_at(host, path, offset, raw_data(dst), u32(len(dst))))
}

// Resolve "kind:name" at init, then pass the one-based handle with .Input.
// Stream the manifest so a large layout needs no persistent guest storage.
named_input :: proc(host: Host, declaration: string) -> (u32, Error) {
    length, err := file_size(host, "mnt/inputs")
    if err != .None { return 0, err }
    buf: [256]byte
    offset, handle := u32(0), u32(1)
    matched := 0
    for offset < length {
        part, status := read_at(host, "mnt/inputs", offset, buf[:min(length-offset,len(buf))])
        if status != .None { return 0, status }
        if len(part) == 0 { return 0, .Invalid }
        for ch in part {
            if ch == ',' {
                if matched == len(declaration) && matched > 0 { return handle, .None }
                matched = 0
                handle += 1
            } else if matched >= 0 && matched < len(declaration) && ch == declaration[matched] {
                matched += 1
            } else {
                matched = -1
            }
        }
        offset += u32(len(part))
    }
    if matched == len(declaration) && matched > 0 { return handle, .None }
    return 0, .Not_Found
}

// The same VFS operations address mounted media beyond a Wasm32 pointer.
// A narrow host may answer STAT with its four-byte result.
file_size64 :: proc(host: Host, path: string) -> (u64, Error) {
    if len(path) == 0 || len(path) > 512 { return 0, .Invalid }
    req: [4+512]u8
    reply: [8]u8
    le.put_u32(req[:4], .Little, u32(len(path)))
    copy(req[4:], path)
    n := fe_sys(host, 1, raw_data(req[:]), u32(len(path)+4), raw_data(reply[:]), 8)
    if n < 0 { return 0, Error(n) }
    if n != 4 && n != 8 { return 0, .Invalid }
    size, _ := le.get_u64(reply[:], .Little)
    return size, .None
}

read_at64 :: proc(host: Host, path: string, offset: u64, dst: []u8, try_read := false) -> ([]u8, Error) {
    if len(path) == 0 || len(path) > 512 || len(dst) == 0 { return nil, .Invalid }
    if len(dst) > 4<<20 || offset > max(u64)-u64(len(dst)) { return nil, .Overflow }
    req: [16+512]u8
    le.put_u32(req[:4], .Little, u32(offset))
    le.put_u32(req[4:], .Little, u32(len(dst)))
    at, flag := 12, u32(0)
    if offset+u64(len(dst)) > u64(max(u32)) {
        at, flag = 16, 0x80000000
        le.put_u32(req[12:], .Little, u32(offset>>32))
    }
    le.put_u32(req[8:], .Little, u32(len(path))|flag)
    copy(req[at:], path)
    when ODIN_ARCH == .wasm32 {
        VFS_TRY_READ :: 11
        if try_read {
            n := fe_sys(host, VFS_TRY_READ, raw_data(req[:]), u32(len(path)+at), raw_data(dst), u32(len(dst)))
            if n != i32(Error.Unsupported) { return prefix(dst,n) }
        }
    }
    n := fe_sys(host, 2, raw_data(req[:]), u32(len(path)+at), raw_data(dst), u32(len(dst)))
    return prefix(dst,n)
}
