package graphics

import "core:bytes"

RESOLVE_DEPTH :: 5

// Repainting or resizing a pane can require a new resolve while both guest
// clocks are stationary. Only the corresponding clock advances a compute pass.
Optics :: struct {
    half, groups: [2]u32,
    meter, adapt, depth: bool,
}

optics :: proc(size: [2]u32, root: ^[80]byte, previous: ^[16]byte) -> (p: Optics) {
    for n,i in size {
        p.half[i] = n/2+n%2
        p.groups[i] = n/64+u32(n%64!=0)
    }
    p.depth = root[3]==RESOLVE_DEPTH
    p.meter = root[1]!=0 && !bytes.equal(previous[:12],root[:12])
    p.adapt = root[2]!=0 && !bytes.equal(previous[:],root[:16])
    return
}

// The revision and transform both participate in the cache key. Changes to
// colour or exposure alone leave the projected depth map intact.
Projection :: struct {
    side, mask: u32,
    redraw, resize: bool,
}

projection :: proc(key, old: ^[80]byte) -> Projection {
    side := word(key[:],4)
    return {side,word(key[:],8),old==nil || old^!=key^,old==nil || word(old[:],4)!=side}
}
