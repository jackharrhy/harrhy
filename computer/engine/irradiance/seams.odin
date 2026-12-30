package irradiance

import "core:math/linalg"
import "core:slice"

// For each chart edge, the neighbouring patch strip in local traversal
// order. Zero means clamp. The first patch is one-based so patch 0 is valid.
Border :: struct {
    first, stride: [4]u32,
}

Corner :: struct {
    p, n: [3]f32,
}

Edge :: struct {
    a, b: Corner,
    chart, side, first, stride, count: u32,
}

@(private)
before :: proc(a, b: [3]f32) -> bool {
    for x, i in a {
        if x != b[i] { return x < b[i] }
    }
    return false
}

@(private)
edge_before :: proc(a, b: Edge) -> bool {
    if a.a.p != b.a.p { return before(a.a.p, b.a.p) }
    return before(a.b.p, b.b.p)
}

@(private)
connect :: proc(dst: []Border, a, b: Edge) {
    first, stride := b.first, b.stride
    if a.side >> 2 != b.side >> 2 {
        first += (b.count-1)*stride
        stride = 0-stride
    }
    side := a.side & 3
    dst[a.chart].first[side] = first+1
    dst[a.chart].stride[side] = stride
}

// Match the actual mesh vertices, never nearby planes. A discontinuous
// normal, a non-manifold edge or a different sampling grid ends the filter.
join_edges :: proc(edges: []Edge, dst: []Border) {
    for &e in edges {
        if before(e.b.p, e.a.p) {
            e.a, e.b = e.b, e.a
            e.side |= 4
        }
    }
    slice.sort_by(edges, edge_before)
    for i := 0; i < len(edges); {
        a := edges[i]
        j := i+1
        for j < len(edges) && edges[j].a.p == a.a.p && edges[j].b.p == a.b.p { j += 1 }
        if j == i+2 {
            b := edges[i+1]
            if a.chart != b.chart && a.count == b.count &&
               linalg.dot(a.a.n, b.a.n) > 0.99999 && linalg.dot(a.b.n, b.b.n) > 0.99999 {
                connect(dst, a, b)
                connect(dst, b, a)
            }
        }
        i = j
    }
}
