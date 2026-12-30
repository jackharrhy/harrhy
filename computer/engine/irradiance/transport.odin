package irradiance

// One word per cosine ray. visibility.storage and exchange.storage share this stride.
PATH_STRIDE :: u32(64)
TRACE_BATCH :: u32(8)

path_bytes :: proc(patches: u64, limit: u32, pages: u32 = 1) -> (u32, bool) {
    stride := PATH_STRIDE
    if pages > 1 { stride += 3*TRACE_BATCH }
    if patches > u64(limit)/(4*u64(stride)) { return 0, false }
    return u32(patches)*(4*stride), true
}

trace_batch :: proc(first: u32) -> u32 {
    if first >= PATH_STRIDE { return 0 }
    return min(TRACE_BATCH, PATH_STRIDE-first)
}

// Match tracePage and patchPage in bvh.bento. The dispatch finishing the
// traversal also searches the first chunk of the hit cell.
trace_pages :: proc(nodes, candidates: u32) -> u32 {
    return 1 + (max(nodes,1)-1)/2048 + (max(candidates,1)-1)/256
}

SHADOW_STEPS :: u32(1024)

shadow_pages :: proc(nodes: u32) -> u32 {
    return 1+(max(nodes,1)-1)/SHADOW_STEPS
}
