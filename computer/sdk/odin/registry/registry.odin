// Native C results, never wire images. The shared codec resolves chains,
// owns the FBR1 schema and copies strings out of the parser arena.
package registry

Entry :: struct {
    category, source, bytes, flags: u32,
    id: [24]u8, title: [32]u8, summary: [48]u8,
    host: [48]u8, path: [56]u8, digest: [32]u8,
}
Document :: struct {
    version: u32, host: [48]u8, title: [32]u8,
    chain_count: u32, chains: [8][48]u8,
    count: u32, entries: [32]Entry,
}
Flat :: struct {
    source_count, count: u32,
    sources: [16]struct { depth, flags, count: u32, host: [48]u8 },
    entries: [64]Entry,
}
#assert(size_of(Entry) == 256 && size_of(Document) == 8668 && size_of(Flat) == 17352)

CYCLE_SKIPPED :: 2

foreign import codec "footbag.o"
@(private, default_calling_convention="c")
foreign codec {
    fb_odin_read_registry :: proc(p: [^]u8, n: u32, out: ^Flat) -> i32 ---
    fb_odin_read_source :: proc(p: [^]u8, n: u32, work: [^]u8, cap: u32, out: ^Document) -> i32 ---
    fb_odin_valid_host :: proc(p: [^]u8, n: u32) -> i32 ---
    fb_reg_flatten :: proc(p: [^]Document, n, root: u32, out: ^Flat) -> i32 ---
    fb_reg_encode_fbr1 :: proc(src: ^Flat, p: [^]u8, cap: u32) -> i32 ---
}

valid_host :: proc(host: string) -> bool {
    return host != "" && u64(len(host)) <= u64(max(u32)) && fb_odin_valid_host(raw_data(host),u32(len(host))) == 1
}

parse :: proc(src: string, work: []u64, out: ^Document) -> bool {
    if len(work) == 0 || u64(len(work)) > u64(max(u32))/8 || len(src) == 0 || u64(len(src)) > u64(max(u32)) { return false }
    return fb_odin_read_source(raw_data(src),u32(len(src)),cast([^]u8)raw_data(work),u32(len(work))*8,out) == 1
}

flatten :: proc(docs: []Document, root: int, out: ^Flat) -> bool {
    if root < 0 || root >= len(docs) || u64(len(docs)) > u64(max(u32)) { return false }
    return fb_reg_flatten(raw_data(docs),u32(len(docs)),u32(root),out) == 1
}

encode :: proc(src: ^Flat, storage: []u8) -> []u8 {
    if len(storage) == 0 || u64(len(storage)) > u64(max(u32)) { return nil }
    n := fb_reg_encode_fbr1(src,raw_data(storage),u32(len(storage)))
    if n <= 0 || int(n) > len(storage) { return nil }
    return storage[:n]
}

decode :: proc(src: []u8, out: ^Flat) -> bool {
    return len(src) > 0 && u64(len(src)) <= u64(max(u32)) && fb_odin_read_registry(raw_data(src),u32(len(src)),out) == 1
}
