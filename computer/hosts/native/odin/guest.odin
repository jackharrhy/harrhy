package host

import "base:runtime"
import "core:mem"
import le "core:encoding/endian"

// The embedding VM lends non-overlapping byte slices only after admit_io.
// No alignment assumption on guest memory. DSP scratch belongs to the device.
@(export)
fb_guest_spatial :: proc "c"(a: ^Spatial, op: u32, req,out: []byte, ram: int, timings: [^][2]u64) -> i32 {
    context = runtime.default_context()
    if len(req)%4 != 0 || len(req) < 4 { return -1 }
    if a == nil { return -3 }
    resize(&a.input,len(req)/4)
    src := a.input[:]
    copy(mem.slice_to_bytes(src),req)
    if op == 0x4156 {
        if len(out) != 4 { return -1 }
        for x in src { if !(x >= -1e6 && x <= 1e6) { return -1 } }
        if src[0] == 0 { a.scene_bytes = 0 }
        if src[0] == 1 || src[0] == 4 {
            if len(req) > ram-a.scene_bytes { return -5 }
            a.scene_bytes += len(req)
        }
        if !fb_scene(a,raw_data(src),len(src)) { return -3 }
        for &x in out { x = 0 }
        return 4
    }
    samples := len(out)/8
    headers := len(src)-samples
    if headers <= 0 || headers%4 != 0 || samples == 0 || len(out)%8 != 0 { return -1 }
    count := headers/4
    if samples%(count*160) != 0 { return -1 }
    resize(&a.output,2*samples)
    ok := fb_spatial_batch(a,raw_data(src),raw_data(a.output),count,samples/count,ram/65536,timings)
    if ok != 1 { return -3 if ok == 0 else -1 }
    copy(out,mem.slice_to_bytes(a.output[:]))
    return i32(len(out))
}

@(export)
fb_guest_caps :: proc "c"(req,out,v1,v2,gpu: []byte, schema_gpu: u32) -> i32 {
    context = runtime.default_context()
    if len(req) != 4 { return -1 }
    src: []byte
    switch le.unchecked_get_u32le(req) {
    case 1: src = v1
    case 2: src = v2
    case schema_gpu: if len(gpu) >= 12 { src = gpu[:12] }
    case schema_gpu + (1<<24): if len(gpu) == 16 { src = gpu }
    }
    if len(src) == 0 { return -4 }
    if len(out) < len(src) { return -5 }
    return i32(copy(out,src))
}

@(export)
fb_guest_cvar :: proc "c"(req,out: []byte) -> i32 {
    context = runtime.default_context()
    if len(req) < 9 || len(req) > 520 || len(out) < 4 { return -1 }
    if le.unchecked_get_u32le(req)&0x7f800000 == 0x7f800000 ||
       int(le.unchecked_get_u32le(req[4:])) != len(req)-8 { return -1 }
    return i32(copy(out,req[:4]))
}

@(export)
fb_guest_file :: proc "c"(read: bool, size,offset: u64, count: u32, limit: uint, dst: []byte) -> i32 {
    context = runtime.default_context()
    if !read {
        if len(dst) == 8 {
            _ = le.put_u64(dst,.Little,size)
            return 8
        }
        if len(dst) < 4 || size > u64(max(u32)) { return -5 }
        _ = le.put_u32(dst,.Little,u32(size))
        return 4
    }
    if offset > size { return -1 }
    n := min(u64(count),size-offset)
    if n > u64(limit) || n > u64(len(dst)) { return -5 }
    return i32(n)
}
