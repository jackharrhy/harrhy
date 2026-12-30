// One borrowed field supplies collision, editable heights and indexed
// strips. Neighbouring strips read identical samples at their common edge.
package simulation

import "core:math"
import "engine:mesh"

Height_Field :: struct {
    id, nx, nz: u32,
    x, z, samples: [^]u8,
    scale: f32,
    level: u32,
}

// Height, lighting index, four material weights, canopy and cavity.
FIELD_SAMPLE :: 14

axis_at :: proc(axis: [^]u8, i: u32) -> f32 { return float_at(axis, i*4) }

sample_at :: proc(g: ^Height_Field, x, z: u32) -> [^]u8 {
    return g.samples[FIELD_SAMPLE*(z*(g.nx+1)+x):]
}

field_height :: proc(g: ^Height_Field, x, z: u32) -> f32 {
    return float_at(sample_at(g, x, z))
}

field_point :: proc(g: ^Height_Field, x, z: u32) -> Vec {
    return {axis_at(g.x, x), field_height(g, x, z), axis_at(g.z, z)}
}

valid_axis :: proc(axis: [^]u8, n: u32) -> bool {
    prev := axis_at(axis, 0)
    if !(prev >= -1e10) { return false }
    for i in 1..=n {
        next := axis_at(axis, i)
        if !(prev < next) { return false }
        prev = next
    }
    return prev <= 1e10
}

field_data_bytes :: proc(g: ^Height_Field) -> u32 {
    n := (g.nx+1)*(g.nz+1)
    return 4*(g.nx+g.nz+2) + ((FIELD_SAMPLE*n+3) &~ 3)
}

changed_samples :: proc(a, b: ^Height_Field, changes: ^Changes) -> Changed_Records {
    src: [^]u8
    if b != nil && a.nx == b.nx && a.nz == b.nz { src = b.samples }
    return changed_records(a.samples,src,(a.nx+1)*(a.nz+1),FIELD_SAMPLE,changes)
}

field_read :: proc(out: ^Height_Field, src: ^[]u8, colors: u32, prior: ^Height_Field = nil, diff: ^Changes = nil) -> bool {
    left := u32(len(src^))
    data := raw_data(src^)
    if left < 16 { return false }
    g := Height_Field{
        id = word_at(data), nx = word_at(data, 4), nz = word_at(data, 8),
        scale = float_at(data, 12),
    }
    if g.nx == 0 || g.nz == 0 || g.nx > 1024 || g.nz > 1024 ||
       !(g.scale > 0 && g.scale < 1e10) { return false }
    size := 16 + field_data_bytes(&g)
    if size > left { return false }
    g.x = data[16:]
    g.z = g.x[4*(g.nx+1):]
    g.samples = g.z[4*(g.nz+1):]
    if !valid_axis(g.x, g.nx) || !valid_axis(g.z, g.nz) { return false }
    // The finest lattice is implicit. Physics never depends on a viewer.
    // A short partial cell at a crop must not coarsen the entire field.
    pitch: f32
    for i in 0..<g.nx { pitch = max(pitch,axis_at(g.x,i+1)-axis_at(g.x,i)) }
    for j in 0..<g.nz { pitch = max(pitch,axis_at(g.z,j+1)-axis_at(g.z,j)) }
    g.level = 1
    for g.level < 16 && pitch >= 1.9*f32(g.level) { g.level *= 2 }
    spans := changed_samples(&g,prior,diff)
    for {
        first,end,ok := next_records(&spans)
        if !ok { break }
        for i in first..<end {
            s := g.samples[FIELD_SAMPLE*i:]
            y := float_at(s)
            if !(y >= -1e10 && y <= 1e10) || word_at(s, 4) >= colors { return false }
        }
    }
    out^ = g
    src^ = src^[size:]
    return true
}

// Include both cells when a bound falls exactly on a shared edge. Search
// the rounded coordinates on disk, including the very last row and column.
field_cell :: proc(axis: [^]u8, n: u32, p: f32, high: bool = false) -> u32 {
    lo, hi := u32(0), n
    for hi-lo > 1 {
        mid := lo+(hi-lo)/2
        a := axis_at(axis, mid)
        if a < p || (high && a == p) { lo = mid } else { hi = mid }
    }
    return lo
}

fine_axis :: proc(axis: [^]u8, n,i,k: u32) -> f32 {
    j := min(i/k,n-1)
    a,b := axis_at(axis,j),axis_at(axis,j+1)
    return a+(b-a)*(f32(i-j*k)/f32(k))
}

fine_cell :: proc(axis: [^]u8, n: u32, p: f32, k: u32, high := false) -> u32 {
    base := field_cell(axis,n,p,high)*k
    lo,hi := base,base+k
    for hi-lo > 1 {
        mid := (lo+hi)/2
        a := fine_axis(axis,n,mid,k)
        if a < p || (high && a == p) { lo = mid } else { hi = mid }
    }
    return lo
}

fine_point :: proc(g: ^Height_Field, i,j,k: u32) -> Vec {
    y := mesh.curved_height(g,g.nx,g.nz,i,j,k,field_height)
    return {fine_axis(g.x,g.nx,i,k),y,fine_axis(g.z,g.nz,j,k)}
}

Field_Cursor :: struct {
    field, x, z, x0, x1, z1: u32,
    second: bool,
}

next_field_face :: proc(q: ^Query) -> bool {
    c := &q.grid
    for c.field == 0 || c.z > c.z1 {
        if c.field >= q.scene.fields { return false }
        g := &q.scene.land[c.field]
        c.field += 1
        if q.hi.x < axis_at(g.x, 0) || q.lo.x > axis_at(g.x, g.nx) ||
           q.hi.z < axis_at(g.z, 0) || q.lo.z > axis_at(g.z, g.nz) {
            c.z, c.z1 = 1, 0
            continue
        }
        level := 1 if q.base_terrain else max(1,g.level)
        c.x0 = fine_cell(g.x, g.nx, q.lo.x, level)
        c.x1 = fine_cell(g.x, g.nx, q.hi.x, level, true)
        c.z = fine_cell(g.z, g.nz, q.lo.z, level)
        c.z1 = fine_cell(g.z, g.nz, q.hi.z, level, true)
        c.x, c.second = c.x0, false
    }
    g := &q.scene.land[c.field-1]
    f := &q.current[0]
    level := 1 if q.base_terrain else max(1,g.level)
    // A ray crosses only part of each terrain row. Swept volumes and area
    // queries retain the entire rectangle. Include both cells at a seam.
    if !c.second && c.x == c.x0 && abs(q.ray_delta.z) > 0.00001 {
        z0 := fine_axis(g.z,g.nz,c.z,level)
        z1 := fine_axis(g.z,g.nz,c.z+1,level)
        t0 := clamp((z0-q.ray_start.z)/q.ray_delta.z,0,1)
        t1 := clamp((z1-q.ray_start.z)/q.ray_delta.z,0,1)
        a := q.ray_start.x + q.ray_delta.x*t0
        b := q.ray_start.x + q.ray_delta.x*t1
        // Padding must never rewind past the row start. Crossing x0
        // again would restart the same row indefinitely.
        c.x = max(c.x0,fine_cell(g.x,g.nx,min(a,b)-0.001,level))
        c.x1 = fine_cell(g.x,g.nx,max(a,b)+0.001,level,true)
    }
    f.a = fine_point(g, c.x, c.z, level)
    opposite := fine_point(g, c.x+1, c.z+1, level)
    if c.second {
        f.b, f.c = opposite, fine_point(g, c.x+1, c.z, level)
        c.x += 1
        if c.x > c.x1 {
            c.x = c.x0
            c.z += 1
        }
    } else {
        f.b, f.c = fine_point(g, c.x, c.z+1, level), opposite
    }
    c.second = !c.second
    return true
}

// Interpolate over the same diagonal as the physical and rendered triangles.
field_surface :: proc(g: ^Height_Field, p: ^Vec) -> bool {
    if p.x < axis_at(g.x, 0) || p.x > axis_at(g.x, g.nx) ||
       p.z < axis_at(g.z, 0) || p.z > axis_at(g.z, g.nz) { return false }
    x := fine_cell(g.x, g.nx, p.x, max(1,g.level))
    z := fine_cell(g.z, g.nz, p.z, max(1,g.level))
    a, b := fine_point(g, x, z, max(1,g.level)), fine_point(g, x+1, z+1, max(1,g.level))
    u, v := (p.x-a.x)/(b.x-a.x), (p.z-a.z)/(b.z-a.z)
    h := u < v ? fine_point(g,x,z+1,max(1,g.level)).y : fine_point(g,x+1,z,max(1,g.level)).y
    p.y = a.y + max(u,v)*(h-a.y) + min(u,v)*(b.y-h)
    return true
}

// At a shared survey vertex both strips must agree on a single gradient.
// Only weld touching boundaries at the same elevation.
field_normal :: proc(fields: []Height_Field,g: ^Height_Field,x,z:u32) -> Vec {
    own := local_gradient(g,x,z)
    if x > 0 && x < g.nx && z > 0 && z < g.nz { return normal(own) }
    p := field_point(g,x,z)
    sum := Vec{}
    for &other in fields {
        if p.x < axis_at(other.x,0) || p.x > axis_at(other.x,other.nx) ||
           p.z < axis_at(other.z,0) || p.z > axis_at(other.z,other.nz) { continue }
        i := field_cell(other.x,other.nx,p.x,true)
        j := field_cell(other.z,other.nz,p.z,true)
        if axis_at(other.x,i) < p.x { i += 1 }
        if axis_at(other.z,j) < p.z { j += 1 }
        if i > 0 && i < other.nx && j > 0 && j < other.nz { continue }
        if field_point(&other,i,j) == p { sum += local_gradient(&other,i,j) }
    }
    return normal(sum) if sum.y > 0 else normal(own)
}

local_gradient :: proc(g: ^Height_Field, x, z: u32) -> Vec {
    a, b := max(x,1)-1, min(x+1,g.nx)
    c, d := max(z,1)-1, min(z+1,g.nz)
    // Smooth the gradient across each edge, retaining the one-cell edit halo.
    // Divide by world distance because the survey axes are irregular.
    ac, ad := field_height(g,a,c), field_height(g,a,d)
    bc, bd := field_height(g,b,c), field_height(g,b,d)
    dx := (ac-bc + 2*(field_height(g,a,z)-field_height(g,b,z)) + ad-bd)/(4*(axis_at(g.x,b)-axis_at(g.x,a)))
    dz := (ac-ad + 2*(field_height(g,x,c)-field_height(g,x,d)) + bc-bd)/(4*(axis_at(g.z,d)-axis_at(g.z,c)))
    return {dx,1,dz}
}

strip_size :: proc(g: ^Height_Field, start, rows: u32) -> u32 {
    if rows == 0 || start >= g.nz || rows > g.nz-start { return 0 }
    nv, ni := (g.nx+1)*(rows+1), 6*g.nx*rows
    if nv > 65536 || ni > 196608 { return 0 }
    return 12 + nv*36 + ni*4
}

strip_vertex :: proc(fields: []Height_Field,m: ^Ground_Mesh,g: ^Height_Field,x,z:u32,layered:b32) {
    p := field_point(g, x, z)
    s := sample_at(g, x, z)
    u, v := p.x*g.scale, p.z*g.scale
    if layered {
        u = f32(word_at(s, 8) & 0xffffff)
        v = f32(word_at(s, 10) >> 8)
    }
    ground_vertex(m, p, field_normal(fields,g, x, z), u, v, word_at(s, 4))
}


Clip_Box :: struct { x,z,r,b: u32 }
Clip :: struct {
    boxes: [4]Clip_Box,
    active: bool,
    extra, indices: u32,
}

clip_for :: proc(g: ^Height_Field, first,rows: u32, eye: Vec) -> Clip {
    clip: Clip
    // Coarsest to finest. Overlapping boxes replace the previous pitch.
    for &box,i in clip.boxes {
        k := u32(2)<<uint(i)
        if k > g.level { break }
        pitch := f32(g.level/k)
        snap := max(8,pitch*2)
        x := math.floor(eye.x/snap+0.5)*snap
        z := math.floor(eye.z/snap+0.5)*snap
        r := pitch*12
        if x+r < axis_at(g.x,0) || x-r > axis_at(g.x,g.nx) ||
           z+r < axis_at(g.z,first) || z-r > axis_at(g.z,first+rows) { break }
        box = {field_cell(g.x,g.nx,x-r,true),field_cell(g.z,g.nz,z-r,true),
               field_cell(g.x,g.nx,x+r)+1,field_cell(g.z,g.nz,z+r)+1}
        if box.r <= box.x || box.b <= box.z { box = {}; break }
        cells := (box.r-box.x)*(min(first+rows,box.b)-max(first,box.z))
        old := k/2
        vertices := (k+1)*(k+1)
        if old > 1 { vertices -= (old+1)*(old+1) }
        nv := clip.extra+cells*vertices
        ni := clip.indices+cells*6*(k*k-old*old)
        if (g.nx+1)*(rows+1)+nv > 65536 || 6*g.nx*rows+ni > 196608 {
            box = {}
            break
        }
        clip.active,clip.extra,clip.indices = true,nv,ni
    }
    return clip
}

clip_pitch :: proc(clip: ^Clip,x,z:u32) -> u32 {
    k := u32(1)
    for box in clip.boxes {
        if x < box.x || x >= box.r || z < box.z || z >= box.b { break }
        k *= 2
    }
    return k
}

// Stitch the finer ring to the coarser edge without skirts.
clip_edge :: proc(g: ^Height_Field,p: ^Vec,x,z,i,j,k,step:u32,horizontal:bool) {
    if step >= k { return }
    stride := k/step
    offset := (i if horizontal else j)%stride
    if offset == 0 { return }
    a,b := x*k+i,z*k+j
    dx,dz := u32(horizontal),u32(!horizontal)
    lo := fine_point(g,a-dx*offset,b-dz*offset,k)
    hi := fine_point(g,a+dx*(stride-offset),b+dz*(stride-offset),k)
    p.y = lo.y+(hi.y-lo.y)*(f32(offset)/f32(stride))
}

// Refine the paint and irradiance with the surface. Palette indices
// are opaque, so resolve each corner before filtering its channels.
patch_bytes :: proc(corners: [4][^]u8, offset, i,j,k: u32, count: u32) -> (packed: u32) {
    for channel in 0..<count {
        at := offset+channel
        top := u32(corners[0][at])*(k-i)+u32(corners[1][at])*i
        bottom := u32(corners[2][at])*(k-i)+u32(corners[3][at])*i
        value := (top*(k-j)+bottom*j+k*k/2)/(k*k)
        packed |= value << (8*channel)
    }
    return
}

clip_patch :: proc(fields: []Height_Field,m: ^Ground_Mesh,g: ^Height_Field,x,z,k: u32,layered: b32,clip: ^Clip) {
    left := clip_pitch(clip,max(x,1)-1,z)
    right := k if x+1 == g.nx else clip_pitch(clip,x+1,z)
    top := clip_pitch(clip,x,max(z,1)-1)
    bottom := k if z+1 == g.nz else clip_pitch(clip,x,z+1)
    a,b := field_normal(fields,g,x,z),field_normal(fields,g,x+1,z)
    c,d := field_normal(fields,g,x,z+1),field_normal(fields,g,x+1,z+1)
    corners := [4][^]u8{sample_at(g,x,z),sample_at(g,x+1,z),sample_at(g,x,z+1),sample_at(g,x+1,z+1)}
    lights: [4][^]u8
    for corner,index in corners { lights[index] = m.palette[8*word_at(corner,4):] }
    base := m.count
    for j in 0..=k {
        for i in 0..=k {
            u,v := f32(i)/f32(k),f32(j)/f32(k)
            n := normal((a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v)
            p := fine_point(g,x*k+i,z*k+j,k)
            if i == 0 || i == k { clip_edge(g,&p,x,z,i,j,k,left if i == 0 else right,false) }
            if j == 0 || j == k { clip_edge(g,&p,x,z,i,j,k,top if j == 0 else bottom,true) }
            tu,tv := p.x*g.scale,p.z*g.scale
            if layered {
                tu = f32(patch_bytes(corners,8,i,j,k,3))
                tv = f32(patch_bytes(corners,11,i,j,k,3))
            }
            ground_lit_vertex(m,p,n,tu,tv,patch_bytes(lights,0,i,j,k,4),patch_bytes(lights,4,i,j,k,4))
            if i < k && j < k {
                h := base+j*(k+1)+i
                ground_quad(m,{h,h+k+1,h+k+2,h,h+k+2,h+1})
            }
        }
    }
}

strip_write :: proc(out: [^]u8,id: u32,g: ^Height_Field,start,rows: u32,layered: b32,palette: [^]u8,detail: Clip,fields: []Height_Field) {
    clip := detail
    w := g.nx+1
    m := ground_mesh(out,id,w*(rows+1)+clip.extra,6*g.nx*rows+clip.indices,palette)
    for z in start..=start+rows {
        for x in 0..<w { strip_vertex(fields,&m,g,x,z,layered) }
    }
    for z in 0..<rows {
        for x in 0..<g.nx {
            k := clip_pitch(&clip,x,z+start)
            if k > 1 { clip_patch(fields,&m,g,x,z+start,k,layered,&clip); continue }
            i := z*w+x
            ground_quad(&m,{i,i+w,i+w+1,i,i+w+1,i+1})
        }
    }
}

terrain_detail :: proc(v: ^Room_View, eye: Vec) -> bool {
    pending := false
    for &m,i in v.meshes {
        if m.field == 0 || m.sweep != 0 { continue }
        g := &v.land[m.field-1]
        clip := clip_for(g,word_at(m.packet,4),word_at(m.packet,8),eye)
        if clip != m.clip {
            m.clip,m.updates,v.dirty[i] = clip,{},1
        }
        pending ||= v.dirty[i] != 0
    }
    return pending
}
