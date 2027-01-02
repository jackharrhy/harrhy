package rules

// The last pages hold Slug streams and compositor records. All streams grow
// towards higher addresses, so relocate in reverse order on overlapping moves.
place_slug :: proc "contextless"(v: ^Inventory, sizes: [16]u32, pages: u32) {
    src := address_base(v)+uintptr(v.pages-v.slug_pages)*65536
    dst := address_base(v)+uintptr(v.pages-pages)*65536
    for i in 0..<len(sizes) { src += uintptr(v.slug_sizes[i]); dst += uintptr(sizes[i]) }
    ptrs: [16][^]u8
    for i := len(sizes)-1; i >= 0; i -= 1 {
        n := v.slug_sizes[i]
        src -= uintptr(n)
        dst -= uintptr(sizes[i])
        ptrs[i] = cast([^]u8)dst
        if src != dst && n != 0 { copy(ptrs[i][:n], (cast([^]u8)src)[:n]) }
    }
    v.pool_curves = (cast([^]f32)ptrs[0])[:sizes[0]/4]
    v.pool_bands = (cast([^]u32)ptrs[1])[:sizes[1]/4]
    v.pool_shapes = ptrs[2][:sizes[2]]
    v.pool_clips = ptrs[3][:sizes[3]]
    v.pool_instances = ptrs[4][:sizes[4]]
    v.pack_bands = (cast([^]u32)ptrs[5])[:sizes[5]/4]
    v.static_insts = ptrs[6][:sizes[6]]
    v.static_clips = ptrs[7][:sizes[7]]
    v.import_ports = (cast([^]import_port_t)ptrs[8])[:sizes[8]/size_of(import_port_t)]
    v.sb_vps = (cast([^]sb_vp_t)ptrs[9])[:sizes[9]/size_of(sb_vp_t)]
    v.prep_sb_vps = (cast([^]sb_vp_t)ptrs[10])[:sizes[10]/size_of(sb_vp_t)]
    v.sb_ctls = (cast([^]sb_ctl_t)ptrs[11])[:sizes[11]/size_of(sb_ctl_t)]
    v.prep_sb_ctls = (cast([^]sb_ctl_t)ptrs[12])[:sizes[12]/size_of(sb_ctl_t)]
    v.sb_routes = (cast([^]sb_route_t)ptrs[13])[:sizes[13]/size_of(sb_route_t)]
    v.prep_sb_routes = (cast([^]sb_route_t)ptrs[14])[:sizes[14]/size_of(sb_route_t)]
    v.batches = (cast([^]vec_draw_batch_t)ptrs[15])[:sizes[15]/size_of(vec_draw_batch_t)]
    v.slug_sizes, v.slug_pages = sizes, pages
}

reserve_slug :: proc "contextless"(v: ^Inventory, counts: [8]u32, batches:u32) -> bool {
    strides := [8]u64{24,4,32,16,40,4,40,16}
    sizes := v.slug_sizes
    directory := max(v.band_base, counts[2])
    for count,i in counts {
        need := u64(count)*strides[i]
        if i == 1 { need += u64(directory)*4 }
        if need > u64(v.storage_bytes) || need > u64(max(i32))-15 { return false }
        sizes[i] = max(sizes[i], (u32(need)+15)&~u32(15))
    }
    batch_bytes:=u64(batches)*size_of(vec_draw_batch_t)
    if batch_bytes>u64(max(i32))-15 {return false}
    sizes[15]=max(sizes[15],(u32(batch_bytes)+15)&~u32(15))
    if !resize_streams(v,sizes) { return false }
    v.prepared_directory = directory
    return true
}

resize_streams :: proc "contextless"(v:^Inventory,sizes:[16]u32) -> bool {
    total: u64
    for n in sizes { total+=u64(n) }
    if total>u64(max(i32)) { return false }
    if sizes != v.slug_sizes {
        pages := u32((total+65535)/65536)
        extra := pages-v.slug_pages
        if extra > 65535-v.pages || commit_pages(v,v.pages,extra)==0 { return false }
        v.slug_pages += extra
        place_slug(v,sizes,pages)
    }
    return true
}

reserve_records :: proc "contextless"(v:^Inventory, index:int, stride, n:u32) -> bool {
    sizes:=v.slug_sizes
    if n<=sizes[index]/stride { return true }
    bytes:=max(u64(n)*u64(stride),2*u64(sizes[index]),256)
    if bytes>u64(max(i32))-15 { return false }
    sizes[index]=(u32(bytes)+15)&~u32(15)
    if index!=8 { sizes[index+1]=sizes[index] }
    old:=len(v.import_ports)
    if !resize_streams(v,sizes) { return false }
    for &slot in v.import_ports[old:] { slot={} }
    return true
}

// A discarded transaction may retain capacity, but cannot publish new indices.
publish_directory :: proc "contextless"(v: ^Inventory) {
    directory := v.prepared_directory
    if directory > v.band_base {
        delta := directory-v.band_base
        b := v.pool_bands
        copy(b[directory:], b[v.band_base:v.static_band_end])
        for i in 0..<v.static_shapes {
            b[i] += delta
            base := b[i]
            for k in 0..<b[base]*b[base] {
                at := base+1+2*k
                if b[at+1] != 0 { b[at] += delta }
            }
        }
        for id in v.slab_order[:v.slab_order_len] { v.slabs[id].band_off += delta }
        v.static_band_end += delta
        v.band_base = directory
        v.band_moved = true
    }
}
