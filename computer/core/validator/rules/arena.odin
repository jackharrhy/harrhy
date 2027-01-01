package rules

import vm "core:mem/virtual"
import "base:intrinsics"

grow_arena :: proc "contextless"(v: ^Inventory, old, pages: u32) -> i32 {
    if commit_pages(v,old,pages)==0 { return 0 }
    if v.slug_pages != 0 && pages != 0 {
        saved := v.slug_pages
        v.slug_pages += pages
        place_slug(v,v.slug_sizes,saved)
    }
    return 1
}

commit_pages :: proc "contextless"(lease: ^Inventory, old, pages: u32) -> i32 {
    if pages == 0 { return 1 }
    when ODIN_ARCH == .wasm32 {
        when #config(SHARED_HOST_HEAP, false) {
            return reserve_wasm(lease,pages)
        } else {
            // A standalone validator owns the entire address space. Its
            // native presenter holds staging offsets across transactions.
            if intrinsics.wasm_memory_grow(0, uintptr(pages)) < 0 { return 0 }
        }
    } else {
        if vm.commit(rawptr(uintptr(lease) + uintptr(old)*65536), uint(pages)*65536) != nil { return 0 }
    }
    lease.pages = old + pages
    return 1
}

address_base :: proc "contextless"(lease: ^Inventory) -> uintptr {
    when ODIN_ARCH == .wasm32 { return 0 }
    else { return uintptr(lease) }
}
rawptr_offset :: proc "contextless"(p: [^]$T, n: int) -> [^]T { return p[n:] }
pre_inc :: proc "contextless"(p: ^u32) -> u32 { p^ += 1; return p^ }
pre_dec :: proc "contextless"(p: ^u32) -> u32 { p^ -= 1; return p^ }
post_inc :: proc "contextless"(p: ^u32) -> u32 { v := p^; p^ += 1; return v }
host_calls :: max(u32)

initialize :: proc "contextless"(v: ^Inventory, pages: u32) {
    v.storage_bytes = FE_GPU_BUFFER_MAX_BYTES
    v.pages = pages
    v.arena_start = pages
    v.tx_buf = raw_data(v.initial_stage[:])
    v.staging_bytes = len(v.initial_stage)
    memory_limits(v, max(u32)/65536, max(u32)/1024)
}
