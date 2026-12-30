package scene

// Row-major XZ lattice. Padding includes the largest displacement and the
// footprint of every layer which uses this span, in world units.
Rows :: struct {
    columns, rows: u32,
    start_z, spacing, padding: f32,
}

// A single contiguous span preserves draw order and original instance IDs.
// Project the four frustum rays onto the ground. All geometry is at or
// above ground, so the possible Z extent also includes the eye. With a
// horizon in view the far bound is open and we keep the whole population.
visible_rows :: proc(grid: Rows, cam: Orbit, pixels: [2]f32, aspect: f32) -> Span {
    assert(grid.columns > 0 && grid.rows <= max(u32)/grid.columns)
    assert(grid.spacing > 0 && grid.padding >= 0)
    all := Span{0,grid.columns*grid.rows}
    if min(pixels.x,pixels.y) <= 0 || cam.eye.y <= 0 { return all }
    ratio := pixels.x/pixels.y
    half := cam.lens*max(1,aspect/ratio)
    // Allow a two-pixel fringe for filtering and sample positions.
    x := cam.right*(half*ratio*(1+4/pixels.x))
    y := cam.up*(half*(1+4/pixels.y))
    lo, hi := cam.eye.z, cam.eye.z
    for i in 0..<4 {
        ray := -cam.back + (i&1 == 0 ? x : -x) + (i&2 == 0 ? y : -y)
        if ray.y >= -0.0001 { return all }
        z := cam.eye.z - cam.eye.y*ray.z/ray.y
        lo, hi = min(lo,z), max(hi,z)
    }
    limit := f32(grid.rows)
    first := u32(clamp((lo-grid.padding-grid.start_z)/grid.spacing, 0, limit))
    end := u32(clamp((hi+grid.padding-grid.start_z)/grid.spacing+1, 0, limit))
    return {first*grid.columns, (end-first)*grid.columns}
}
