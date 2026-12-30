package irradiance

import "core:math"

CLUSTER_GRID :: [3]int{16, 9, 16}
CELL_COUNT :: CLUSTER_GRID.x * CLUSTER_GRID.y * CLUSTER_GRID.z
// Match sceneDirectLoop's verified work per draw. More lights add passes.
LIGHT_PAGE :: 256
DIRECT_RANGE :: u32(1 << 31)
Cluster_Box :: struct { lo, hi: [3]int }
Cluster_Index :: [CELL_COUNT]struct { first, last, count: u32 }

Cluster_Shape :: struct {
    sphere_pos: [3]f32, // enclosing sphere centre in view space (right, up, fwd)
    sphere_rad: f32,    // enclosing sphere radius
    apex: [3]f32,       // light origin in view space
    dir: [3]f32,        // light shine direction (-axis) in view space
    range: f32,         // light range along cone
    cone_cos: f32,      // > 0 spotlight, == 0 hemisphere, < 0 omni/tube
    cone_sin: f32,      // sqrt(max(0, 1 - cone_cos^2))
    z0, z1: f32,        // view-space z interval [max(z_near, sz - rad), min(z_far, sz + rad)]
    all: bool,          // directional light covers every cell
    empty: bool,        // outside view frustum
}

Cluster_Frustum :: struct {
    z_near, cluster_far, z_far: f32,
    tan_x, tan_y: f32,
}

@(private="file")
Cluster_Slices :: struct {
    z_edges: [CLUSTER_GRID.z + 1]f32,
    nx: [CLUSTER_GRID.x + 1]f32,
    ny: [CLUSTER_GRID.y + 1]f32,
    log_scale: f32,
    inv_tan_x, inv_tan_y: f32,
}

@(private="file")
build_slices :: proc(f: Cluster_Frustum, grid: [3]int) -> (s: Cluster_Slices) {
    ratio := max(f.cluster_far / max(f.z_near, 1e-4), 1.01)
    s.log_scale = f32(grid.z) / math.log2(ratio)
    s.inv_tan_x = 1.0 / max(f.tan_x, 1e-4)
    s.inv_tan_y = 1.0 / max(f.tan_y, 1e-4)
    for k in 0..=grid.z {
        if k == 0 {
            s.z_edges[k] = f.z_near
        } else if k == grid.z {
            s.z_edges[k] = max(f.z_far, f.cluster_far)
        } else {
            s.z_edges[k] = f.z_near * math.pow(ratio, f32(k) / f32(grid.z))
        }
    }
    for x in 0..=grid.x {
        s.nx[x] = (2.0 * f32(x) / f32(grid.x) - 1.0) * f.tan_x
    }
    for y in 0..=grid.y {
        s.ny[y] = (1.0 - 2.0 * f32(y) / f32(grid.y)) * f.tan_y
    }
    return
}

@(private="file")
slice_y_range :: proc(sy, r_slice, zn, zf, inv_tan_y: f32, rows: int) -> (ty0, ty1: int, ok: bool) {
    y_lo := sy - r_slice
    y_hi := sy + r_slice
    ndc_lo := (y_lo / (zf if y_lo >= 0 else zn)) * inv_tan_y
    ndc_hi := (y_hi / (zn if y_hi >= 0 else zf)) * inv_tan_y
    if ndc_hi < -1.0 || ndc_lo > 1.0 { return 0, -1, false }
    v0 := clamp(0.5 - 0.5 * ndc_hi, f32(0.0), f32(1.0))
    v1 := clamp(0.5 - 0.5 * ndc_lo, f32(0.0), f32(1.0))
    ty0 = clamp(int(math.floor(v0 * f32(rows))), 0, rows - 1)
    ty1 = clamp(int(math.floor(v1 * f32(rows))), 0, rows - 1)
    return ty0, ty1, ty0 <= ty1
}

@(private="file")
slice_x_range :: proc(sx, r_row, zn, zf, inv_tan_x: f32, cols: int) -> (tx0, tx1: int, ok: bool) {
    x_lo := sx - r_row
    x_hi := sx + r_row
    ndc_lo := (x_lo / (zf if x_lo >= 0 else zn)) * inv_tan_x
    ndc_hi := (x_hi / (zn if x_hi >= 0 else zf)) * inv_tan_x
    if ndc_hi < -1.0 || ndc_lo > 1.0 { return 0, -1, false }
    u0 := clamp(0.5 * ndc_lo + 0.5, f32(0.0), f32(1.0))
    u1 := clamp(0.5 * ndc_hi + 0.5, f32(0.0), f32(1.0))
    tx0 = clamp(int(math.floor(u0 * f32(cols))), 0, cols - 1)
    tx1 = clamp(int(math.floor(u1 * f32(cols))), 0, cols - 1)
    return tx0, tx1, tx0 <= tx1
}

@(private="file")
shape_hits_cell :: proc(sh: ^Cluster_Shape, zn, zf, x_lo, x_hi, y_lo, y_hi: f32, rem2_y: f32) -> bool {
    sx := sh.sphere_pos.x
    dx := f32(0)
    if sx < x_lo { dx = x_lo - sx } else if sx > x_hi { dx = sx - x_hi }
    if dx * dx > rem2_y { return false }
    if sh.cone_cos >= 0.0 {
        cx := 0.5 * (x_lo + x_hi)
        cy := 0.5 * (y_lo + y_hi)
        cz := 0.5 * (zn + zf)
        hx := 0.5 * (x_hi - x_lo)
        hy := 0.5 * (y_hi - y_lo)
        hz := 0.5 * (zf - zn)
        vx := cx - sh.apex.x
        vy := cy - sh.apex.y
        vz := cz - sh.apex.z
        d := sh.dir
        proj := vx * d.x + vy * d.y + vz * d.z
        ext := abs(d.x) * hx + abs(d.y) * hy + abs(d.z) * hz
        if proj + ext < 0.0 || proj - ext > sh.range { return false }
        if sh.cone_cos > 0.0 {
            br := math.sqrt(hx * hx + hy * hy + hz * hz)
            vlen2 := vx * vx + vy * vy + vz * vz
            perp := math.sqrt(max(f32(0.0), vlen2 - proj * proj))
            if sh.cone_cos * perp - proj * sh.cone_sin > br { return false }
        }
    }
    return true
}

@(private="file")
shape_slice_range :: proc(sh: ^Cluster_Shape, f: Cluster_Frustum, sl: ^Cluster_Slices, grid_z: int) -> (sz0, sz1: int) {
    zn := max(f.z_near, 1e-4)
    sz0 = clamp(int(math.floor(math.log2(max(f32(1.0), sh.z0 / zn)) * sl.log_scale)), 0, grid_z - 1)
    sz1 = clamp(int(math.floor(math.log2(max(f32(1.0), min(sh.z1, f.cluster_far) / zn)) * sl.log_scale)), 0, grid_z - 1)
    if sh.z1 > f.cluster_far { sz1 = grid_z - 1 }
    return
}

measure_shapes :: proc(index: ^Cluster_Index, shapes: []Cluster_Shape, frustum: Cluster_Frustum, start, bytes: u32, grid := CLUSTER_GRID) -> (u32, bool) {
    index^ = {}
    cells := grid.x * grid.y * grid.z
    total := u64(start) + 2 * u64(cells)
    if total > u64(bytes) / 4 || u64(len(shapes)) >= u64(DIRECT_RANGE) { return 0, false }
    sl := build_slices(frustum, grid)
    for &sh, i in shapes {
        if sh.empty { continue }
        if sh.all {
            for c in 0..<cells {
                cell := &index[c]
                if cell.count == 0 { cell.first = u32(i) }
                cell.last = u32(i)
                cell.count += 1
            }
            continue
        }
        sz0, sz1 := shape_slice_range(&sh, frustum, &sl, grid.z)
        sy := sh.sphere_pos.y
        r2 := sh.sphere_rad * sh.sphere_rad
        for sz in sz0..=sz1 {
            zn, zf := sl.z_edges[sz], sl.z_edges[sz + 1]
            cz := clamp(sh.sphere_pos.z, zn, zf)
            dz := sh.sphere_pos.z - cz
            rem2 := r2 - dz * dz
            if rem2 <= 0 { continue }
            ty0, ty1, y_ok := slice_y_range(sy, math.sqrt(rem2), zn, zf, sl.inv_tan_y, grid.y)
            if !y_ok { continue }
            row_base := sz * grid.y
            for ty in ty0..=ty1 {
                ny_lo, ny_hi := sl.ny[ty + 1], sl.ny[ty]
                y_lo := min(ny_lo * zn, ny_lo * zf)
                y_hi := max(ny_hi * zn, ny_hi * zf)
                dy := f32(0)
                if sy < y_lo { dy = y_lo - sy } else if sy > y_hi { dy = sy - y_hi }
                rem2_y := rem2 - dy * dy
                if rem2_y <= 0 { continue }
                tx0, tx1, x_ok := slice_x_range(sh.sphere_pos.x, math.sqrt(rem2_y), zn, zf, sl.inv_tan_x, grid.x)
                if !x_ok { continue }
                row := (row_base + ty) * grid.x
                for tx in tx0..=tx1 {
                    nx_lo, nx_hi := sl.nx[tx], sl.nx[tx + 1]
                    x_lo := min(nx_lo * zn, nx_lo * zf)
                    x_hi := max(nx_hi * zn, nx_hi * zf)
                    if !shape_hits_cell(&sh, zn, zf, x_lo, x_hi, y_lo, y_hi, rem2_y) { continue }
                    cell := &index[row + tx]
                    if cell.count == 0 { cell.first = u32(i) }
                    cell.last = u32(i)
                    cell.count += 1
                }
            }
        }
    }
    for cell in index[:cells] {
        if cell.count != 0 && cell.last - cell.first + 1 != cell.count { total += u64(cell.count) }
    }
    if total > u64(bytes) / 4 { return 0, false }
    return u32(total), true
}

fit_shapes :: proc(index: ^Cluster_Index, shapes: []Cluster_Shape, frustum: Cluster_Frustum, start, bytes: u32) -> (grid: [3]int, words: u32, ok: bool) {
    grid = CLUSTER_GRID
    for {
        words, ok = measure_shapes(index, shapes, frustum, start, bytes, grid)
        if ok || grid == {1, 1, 1} { return }
        axis := 0
        for k in 1..<3 { if grid[k] > grid[axis] { axis = k } }
        divisor := 3 if grid[axis] % 3 == 0 else 2
        grid[axis] /= divisor
    }
}

emit_shapes :: proc(index: ^Cluster_Index, shapes: []Cluster_Shape, frustum: Cluster_Frustum, words: []u32, start: u32, grid := CLUSTER_GRID) {
    cells := grid.x * grid.y * grid.z
    at := start + 2 * u32(cells)
    sparse := false
    for &cell, i in index[:cells] {
        slot := int(start) + 2 * i
        words[slot + 1] = cell.count
        if cell.count == 0 || cell.last - cell.first + 1 == cell.count {
            words[slot] = cell.first | DIRECT_RANGE
            cell.last = 0
        } else {
            sparse = true
            words[slot] = at
            cell.last = at
            at += cell.count
        }
    }
    if !sparse { return }
    sl := build_slices(frustum, grid)
    for &sh, i in shapes {
        if sh.empty { continue }
        if sh.all {
            for c in 0..<cells {
                cursor := &index[c].last
                if cursor^ == 0 { continue }
                words[cursor^] = u32(i)
                cursor^ += 1
            }
            continue
        }
        sz0, sz1 := shape_slice_range(&sh, frustum, &sl, grid.z)
        sy := sh.sphere_pos.y
        r2 := sh.sphere_rad * sh.sphere_rad
        for sz in sz0..=sz1 {
            zn, zf := sl.z_edges[sz], sl.z_edges[sz + 1]
            cz := clamp(sh.sphere_pos.z, zn, zf)
            dz := sh.sphere_pos.z - cz
            rem2 := r2 - dz * dz
            if rem2 <= 0 { continue }
            ty0, ty1, y_ok := slice_y_range(sy, math.sqrt(rem2), zn, zf, sl.inv_tan_y, grid.y)
            if !y_ok { continue }
            row_base := sz * grid.y
            for ty in ty0..=ty1 {
                ny_lo, ny_hi := sl.ny[ty + 1], sl.ny[ty]
                y_lo := min(ny_lo * zn, ny_lo * zf)
                y_hi := max(ny_hi * zn, ny_hi * zf)
                dy := f32(0)
                if sy < y_lo { dy = y_lo - sy } else if sy > y_hi { dy = sy - y_hi }
                rem2_y := rem2 - dy * dy
                if rem2_y <= 0 { continue }
                tx0, tx1, x_ok := slice_x_range(sh.sphere_pos.x, math.sqrt(rem2_y), zn, zf, sl.inv_tan_x, grid.x)
                if !x_ok { continue }
                row := (row_base + ty) * grid.x
                for tx in tx0..=tx1 {
                    cursor := &index[row + tx].last
                    if cursor^ == 0 { continue }
                    nx_lo, nx_hi := sl.nx[tx], sl.nx[tx + 1]
                    x_lo := min(nx_lo * zn, nx_lo * zf)
                    x_hi := max(nx_hi * zn, nx_hi * zf)
                    if !shape_hits_cell(&sh, zn, zf, x_lo, x_hi, y_lo, y_hi, rem2_y) { continue }
                    words[cursor^] = u32(i)
                    cursor^ += 1
                }
            }
        }
    }
}

light_passes :: proc(index: ^Cluster_Index) -> u32 {
    largest := u32(1)
    for cell in index^ { largest = max(largest,cell.count) }
    return 1 + (largest-1)/LIGHT_PAGE
}

// A cell whose members are consecutive needs no index payload. In particular,
// a room full of overlapping lights stores each light just once.
measure :: proc(index: ^Cluster_Index, bounds: []Cluster_Box, start, bytes: u32, grid := CLUSTER_GRID) -> (u32, bool) {
    index^ = {}
    cells := grid.x*grid.y*grid.z
    total := u64(start) + 2*u64(cells)
    if total > u64(bytes)/4 || u64(len(bounds)) >= u64(DIRECT_RANGE) { return 0,false }
    // Consecutive equal extents occur with large ranges and collocated lights.
    // Count a run once instead of walking every cell for every lamp.
    for i := 0; i < len(bounds); {
        b := bounds[i]
        end := i+1
        for end < len(bounds) && bounds[end] == b { end += 1 }
        for z in b.lo.z..<b.hi.z {
            for y in b.lo.y..<b.hi.y {
                row := (z * grid.y + y) * grid.x
                for x in b.lo.x..<b.hi.x {
                    cell := &index[row+x]
                    if cell.count == 0 { cell.first = u32(i) }
                    cell.last = u32(end-1)
                    cell.count += u32(end-i)
                }
            }
        }
        i = end
    }
    for cell in index[:cells] {
        if cell.count != 0 && cell.last-cell.first+1 != cell.count { total += u64(cell.count) }
    }
    if total > u64(bytes)/4 { return 0,false }
    return u32(total),true
}

// Merge adjacent cells under storage pressure. A coarser grid can add
// candidates, never remove one. Shading checks the actual influence radius.
fit_clusters :: proc(index: ^Cluster_Index, bounds: []Cluster_Box, start, bytes: u32) -> (grid: [3]int, words: u32, ok: bool) {
    grid = CLUSTER_GRID
    for {
        words,ok = measure(index,bounds,start,bytes,grid)
        if ok || grid == {1,1,1} { return }
        axis := 0
        for k in 1..<3 { if grid[k] > grid[axis] { axis = k } }
        divisor := 3 if grid[axis]%3 == 0 else 2
        grid[axis] /= divisor
        for &b in bounds {
            b.lo[axis] /= divisor
            b.hi[axis] = (b.hi[axis]+divisor-1)/divisor
        }
    }
}

// Directory pairs are (first light | DIRECT_RANGE, count) or
// (absolute index-list word, count). Reuse last as a scatter cursor.
emit_clusters :: proc(index: ^Cluster_Index, bounds: []Cluster_Box, words: []u32, start: u32, grid := CLUSTER_GRID) {
    cells := grid.x*grid.y*grid.z
    at := start + 2*u32(cells)
    sparse := false
    for &cell,i in index[:cells] {
        slot := int(start)+2*i
        words[slot+1] = cell.count
        if cell.count == 0 || cell.last-cell.first+1 == cell.count {
            words[slot] = cell.first | DIRECT_RANGE
            cell.last = 0
        } else {
            sparse = true
            words[slot] = at
            cell.last = at
            at += cell.count
        }
    }
    if !sparse { return }
    for b,i in bounds {
        for z in b.lo.z..<b.hi.z {
            for y in b.lo.y..<b.hi.y {
                row := (z * grid.y + y) * grid.x
                for x in b.lo.x..<b.hi.x {
                    cursor := &index[row+x].last
                    if cursor^ == 0 { continue }
                    words[cursor^] = u32(i)
                    cursor^ += 1
                }
            }
        }
    }
}
