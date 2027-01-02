// View-dependent selection lives in the cartridge. Each published room
// owns its derived bounds alongside the immutable instance stream.
// Repeated static prop/foliage batches are frustum + axial-wall culled on GPU
// via CULL_PROGRAM -> CULL_OUT_ID -> indirect.bento (zero per-frame CPU memcpy).
package simulation

import cfg "direct:cart/config"

import "core:math/linalg"
import "core:mem"
import "computer:draw"
import fe "computer:posix"
import "engine:archive"

CULL_BOUNDS_ID :: 1 + u32(archive.Resource.Cull_Bounds)
CULL_INSTANCES_ID :: 1 + u32(archive.Resource.Cull_Instances)
CULL_PARAMS_ID :: 1 + u32(archive.Resource.Cull_Params)
CULL_OUT_ID :: 1 + u32(archive.Resource.Cull_Out)
CULL_PARAMS_BYTES :: u32(256 * 4) // 64 vec4s = 1024 bytes
CULL_MAX_BLOCKS_PER_MESH :: u32(512)

visibility_mode := f32(1)
VIS_GROUP :: 4
Draw_Bounds :: struct { centre, half: Vec }
Clip_Plane :: struct { normal, extent: Vec, distance: f32 }
Draw_Sight :: struct {
    eye: Vec,
    barriers: [12]Barrier,
    used: int,
    camera, light: [6]Clip_Plane,
    shadows: bool,
}

GPU_Cull_State :: struct {
    ready: bool,
    uploaded: bool,
    mesh_count: u32,
    bounds_bytes: u32,
    instances_bytes: u32,
    out_bytes: u32,
    params_live: bool,
}

gpu_cull: GPU_Cull_State

cull_room_reset :: proc() {
    gpu_cull.ready = false
    gpu_cull.uploaded = false
    gpu_cull.mesh_count = 0
}

clip_plane :: proc(n: Vec, distance: f32) -> Clip_Plane {
    return {n,{abs(n.x),abs(n.y),abs(n.z)},distance}
}

sight :: proc(cam: ^draw.Camera, aspect: f32) -> Draw_Sight {
    f := facing(cam.yaw)*sine(cam.pitch+HALF_PI)
    f.y = sine(cam.pitch)
    r := Vec{sine(cam.yaw+HALF_PI),0,-sine(cam.yaw)}
    u := linalg.cross(r,f)
    a := cam.fov_deg*PI/360
    y := sine(a)/sine(a+HALF_PI)
    x := y*aspect
    v := Draw_Sight{eye=cam.pos}
    v.camera = {clip_plane(f*x+r,0),clip_plane(f*x-r,0),clip_plane(f*y+u,0),clip_plane(f*y-u,0),
                clip_plane(f,-cam.near_z),clip_plane(-f,cam.far_z)}
    grid: draw.Projection
    v.shadows = lens.shadows && shadow_grid(&grid,projection_edge,0,sky_direction()^,cam.pos)
    if v.shadows {
        for i in 0..<3 {
            t := grid.transform
            n := Vec{t[i],t[i+4],t[i+8]}
            v.light[2*i] = clip_plane(n,t[i+12]+(i==2 ? 0 : 1))
            v.light[2*i+1] = clip_plane(-n,1-t[i+12])
        }
    }
    return v
}

inside_planes :: proc(planes: ^[6]Clip_Plane, p,h: Vec) -> bool {
    for &plane in planes {
        if dot(plane.normal,p)+plane.distance+dot(plane.extent,h) < -0.001 { return false }
    }
    return true
}

instance_bounds :: proc(m: ^Mesh, rows: []Draw_Bounds) {
    // Sampled terrain placement uses yaw only. Enclose its entire horizontal
    // rotation and fall back to a sphere for arbitrary orientations.
    radius, sphere: f32
    low, high := f32(1e30), f32(-1e30)
    for i in 0..<word_at(m.packet,4) {
        p := vec_at(m.packet,12+i*36)
        radius = max(radius,p.x*p.x+p.z*p.z)
        sphere = max(sphere,dot(p,p))
        low, high = min(low,p.y),max(high,p.y)
    }
    radius, sphere = sqrt(radius),sqrt(sphere)
    for &b,j in rows {
        i := u32(j)*VIS_GROUP
        lo,hi := Vec{1e30,1e30,1e30},Vec{-1e30,-1e30,-1e30}
        for k in i..<min(i+VIS_GROUP,m.repeated.count) {
            row := m.repeated.data[k*INSTANCE_BYTES:]
            p,s := vec_at(row,0),vec_at(row,28)
            w := radius*max(abs(s.x),abs(s.z))
            y0,y1 := low*s.y,high*s.y
            a,c := Vec{-w,min(y0,y1),-w},Vec{w,max(y0,y1),w}
            if float_at(row,12)!=0 || float_at(row,20)!=0 {
                d := sphere*max(abs(s.x),abs(s.y),abs(s.z))
                a,c = {-d,-d,-d},{d,d,d}
            }
            for axis in 0..<3 {
                lo[axis] = min(lo[axis],p[axis]+a[axis])
                hi[axis] = max(hi[axis],p[axis]+c[axis])
            }
        }
        b = {(lo+hi)*0.5,(hi-lo)*0.5+Vec{0.05,0.05,0.05}}
    }
}

Mesh_Visibility :: struct {
    blocks: []Draw_Bounds,
    visible: []u8,
    visible_bytes: int,
    strip: Draw_Bounds,
    cull_slot: i32,
    cull_word_off, cull_word_len: u32,
}

@(private="file")
mesh_gpu_cullable :: proc(m: ^Mesh, n_blocks: u32) -> bool {
    if m.repeated.count == 0 || n_blocks == 0 || n_blocks > CULL_MAX_BLOCKS_PER_MESH { return false }
    opts := mesh_options(m)
    if .Program_1 in opts || .Add in opts || .Input in opts || layer_texture(m.tex) { return false }
    return true
}

index_visibility :: proc(view: ^Room_View, stage: ^Room_View, limit: u32) {
    last_sight_valid = false
    gpu_cull.ready = false
    gpu_cull.uploaded = false
    gpu_cull.mesh_count = 0
    if !room_reserve(&stage.selection,u32(len(view.meshes)),0x7fffffff/size_of(Mesh_Visibility)) { return }
    view.selection = stage.selection[:len(view.meshes)]
    for &item in view.selection { item = {cull_slot = -1} }
    collect_walls(view,stage)
    for &m,i in view.meshes {
        if m.field == 0 || m.sweep != 0 { continue }
        g := &view.land[m.field-1]
        first := word_at(m.packet,4)
        last := first+word_at(m.packet,8)
        lo,hi := field_point(g,0,first),field_point(g,g.nx,last)
        for z in first..=last {
            for x in 0..=g.nx {
                h := field_height(g,x,z)
                lo.y,hi.y = min(lo.y,h),max(hi.y,h)
            }
        }
        view.selection[i].strip = {(hi+lo)*0.5,(hi-lo)*0.5}
    }
    // FBMD pages have world-space vertices. Reuse their exact bounds and
    // skip both transform upload and vertex-stage instance fetch for them.
    count, total: u32
    for &m in view.meshes {
        count += (m.repeated.count+VIS_GROUP-1)/VIS_GROUP
        total += m.repeated.count
    }
    if !room_reserve(&pool.compact,total*INSTANCE_BYTES,limit*INSTANCE_BYTES) { return }
    if !room_reserve(&stage.spatial,count,limit) { return }
    at, offset := u32(0), u32(0)
    cull_slot := i32(0)
    for &m,i in view.meshes {
        if m.repeated.count == 0 {
            if m.owner == 1 && m.finish != 0 && m.has_bounds && m.prototype == 0 &&
               m.deltas == 0 && m.input == "" && .Over not_in mesh_options(&m) {
                view.selection[i].blocks = (cast([^]Draw_Bounds)&m.material_bounds)[:1]
                view.selection[i].cull_slot = cull_slot
                cull_slot += 1
            }
            continue
        }
        n := (m.repeated.count+VIS_GROUP-1)/VIS_GROUP
        instance_bounds(&m,stage.spatial[at:at+n])
        end := offset+m.repeated.count*INSTANCE_BYTES
        view.selection[i].blocks = stage.spatial[at:at+n]
        view.selection[i].visible = pool.compact[offset:end]
        if mesh_gpu_cullable(&m, n) {
            view.selection[i].cull_slot = cull_slot
            cull_slot += 1
        }
        offset = end
        at += n
    }
    gpu_cull.mesh_count = u32(cull_slot)
}

// Upload immutable GPU scatter buffers once per room and dispatch CULL_PROGRAM on camera change.
prepare_gpu_cull :: proc(r: draw.Ring, v: ^Room_View, cam: ^draw.Camera, aspect: f32) -> fe.Error {
    if gpu_cull.mesh_count == 0 || visibility_mode == 0 || session.using_screen { return .None }
    if !gpu_cull.uploaded {
        total_blocks, total_insts, out_words := u32(0), u32(0), u32(0)
        for &m, i in v.meshes {
            if i >= len(v.selection) || v.selection[i].cull_slot < 0 { continue }
            total_blocks += u32(len(v.selection[i].blocks))
            total_insts += m.repeated.count
            // Each mesh slot starts on a 64-word (256-byte) boundary for portable GPU_Range offsets.
            slot_off := (out_words + 63) &~ u32(63)
            slot_len := 48 + max(1,m.repeated.count)
            v.selection[i].cull_word_off = slot_off
            v.selection[i].cull_word_len = slot_len
            out_words = slot_off + slot_len
        }
        // The binding still needs a nonempty buffer in all-static rooms.
        bounds_words := gpu_cull.mesh_count * 8 + total_blocks * 8
        bounds_bytes := bounds_words * 4
        insts_bytes := max(1,total_insts) * INSTANCE_BYTES
        out_bytes := ((out_words + 63) &~ u32(63)) * 4
        space, sent := draw.tail(r)
        if u64(bounds_bytes) + u64(insts_bytes) + 2 * 1024 * 1024 > u64(len(space)) || sent + 512 >= assets.commands {
            return .None
        }

        saved := arena.used
        defer arena.used = saved
        bptr := cast([^]u32)room_memory(bounds_bytes)
        iptr := cast([^]u8)room_memory(insts_bytes)
        if bptr == nil || iptr == nil { return .Overflow }
        if total_insts == 0 { mem.zero_slice(iptr[:insts_bytes]) }

        block_cursor, inst_cursor := u32(0), u32(0)
        blocks_base := gpu_cull.mesh_count * 8
        for &m, i in v.meshes {
            if i >= len(v.selection) || v.selection[i].cull_slot < 0 { continue }
            slot := u32(v.selection[i].cull_slot)
            blks := v.selection[i].blocks
            n_blk := u32(len(blks))
            d := slot * 8
            bptr[d + 0] = block_cursor
            bptr[d + 1] = n_blk
            bptr[d + 2] = inst_cursor
            bptr[d + 3] = max(1,m.repeated.count)
            bptr[d + 4] = v.selection[i].cull_word_off
            bptr[d + 5] = 0
            bptr[d + 6] = 0
            bptr[d + 7] = 0
            for &b, k in blks {
                o := blocks_base + (block_cursor + u32(k)) * 8
                bptr[o + 0] = transmute(u32)b.centre.x
                bptr[o + 1] = transmute(u32)b.centre.y
                bptr[o + 2] = transmute(u32)b.centre.z
                bptr[o + 3] = 0
                bptr[o + 4] = transmute(u32)b.half.x
                bptr[o + 5] = transmute(u32)b.half.y
                bptr[o + 6] = transmute(u32)b.half.z
                bptr[o + 7] = 0
            }
            if m.repeated.count > 0 { copy(iptr[inst_cursor * INSTANCE_BYTES:(inst_cursor + m.repeated.count) * INSTANCE_BYTES],
                 m.repeated.data[:m.repeated.count * INSTANCE_BYTES]) }
            block_cursor += n_blk
            inst_cursor += m.repeated.count
        }

        if gpu_cull.bounds_bytes != 0 && gpu_cull.bounds_bytes != bounds_bytes {
            draw.storage(r, CULL_BOUNDS_ID, 0) or_return
            gpu_cull.bounds_bytes = 0
        }
        if gpu_cull.instances_bytes != 0 && gpu_cull.instances_bytes != insts_bytes {
            draw.storage(r, CULL_INSTANCES_ID, 0) or_return
            gpu_cull.instances_bytes = 0
        }
        if gpu_cull.out_bytes != 0 && gpu_cull.out_bytes != out_bytes {
            draw.storage(r, CULL_OUT_ID, 0) or_return
            gpu_cull.out_bytes = 0
        }
        draw.storage(r, CULL_BOUNDS_ID, bounds_bytes, 0, mem.slice_to_bytes(bptr[:bounds_words])) or_return
        draw.storage(r, CULL_INSTANCES_ID, insts_bytes, 0, iptr[:insts_bytes]) or_return
        if gpu_cull.out_bytes == 0 {
            draw.storage(r, CULL_OUT_ID, out_bytes) or_return
        }
        gpu_cull.bounds_bytes = bounds_bytes
        gpu_cull.instances_bytes = insts_bytes
        gpu_cull.out_bytes = out_bytes
        gpu_cull.uploaded = true
        gpu_cull.ready = false
    }

    vis := sight(cam, aspect)
    pick_walls(&vis, v.walls)
    if gpu_cull.ready && last_sight_valid && last_sight == vis {
        return .None
    }

    params: [256]u32
    put4 :: proc(dst: ^[256]u32, vec_idx: u32, v: [4]f32) {
        o := vec_idx * 4
        dst[o + 0] = transmute(u32)v.x
        dst[o + 1] = transmute(u32)v.y
        dst[o + 2] = transmute(u32)v.z
        dst[o + 3] = transmute(u32)v.w
    }
    put4(&params, 0, {vis.eye.x, vis.eye.y, vis.eye.z, f32(vis.used)})
    put4(&params, 1, {1 if vis.shadows else 0, f32(gpu_cull.mesh_count), 0, 0})
    for i in u32(0)..<6 {
        p := vis.camera[i]
        put4(&params, 2 + i * 2, {p.normal.x, p.normal.y, p.normal.z, p.distance})
        put4(&params, 2 + i * 2 + 1, {p.extent.x, p.extent.y, p.extent.z, 0})
    }
    for i in u32(0)..<6 {
        p := vis.light[i]
        put4(&params, 14 + i * 2, {p.normal.x, p.normal.y, p.normal.z, p.distance})
        put4(&params, 14 + i * 2 + 1, {p.extent.x, p.extent.y, p.extent.z, 0})
    }
    for i in u32(0)..<u32(vis.used) {
        b := vis.barriers[i]
        put4(&params, 26 + i * 2, {f32(b.axis), b.sign, b.distance, 0})
        put4(&params, 26 + i * 2 + 1, {b.slopes[0], b.slopes[1], b.slopes[2], b.slopes[3]})
    }
    // Copy current sun_block header (rows 0..10) into vec4 50..60 (words 200..243).
    copy_rows := min(len(light_rows), 11)
    for k in 0..<copy_rows {
        put4(&params, 50 + u32(k), light_rows[k])
    }

    draw.storage(r, CULL_PARAMS_ID, CULL_PARAMS_BYTES, 0, mem.slice_to_bytes(params[:])) or_return
    gpu_cull.params_live = true
    param_range := draw.GPU_Range{CULL_PARAMS_ID, 0, CULL_PARAMS_BYTES}
    draw.dispatch_buffer(r, cfg.CULL_PROGRAM, CULL_OUT_ID, gpu_cull.mesh_count,
        {CULL_BOUNDS_ID, 0}, {f32(gpu_cull.mesh_count), 0, 0, 0}, &param_range) or_return
    gpu_cull.ready = true
    return .None
}

in_view :: proc(v: ^Draw_Sight, b: Draw_Bounds) -> bool {
    if !inside_planes(&v.camera,b.centre-v.eye,b.half) || occluded(v,b.centre-v.eye,b.half) {
        return v.shadows && inside_planes(&v.light,b.centre,b.half)
    }
    return true
}

// Exact pose reuse only. A room publish, even with an identical camera,
// invalidates every material range before the next draw.
last_sight_valid: bool
last_sight: Draw_Sight

draw_visible :: proc(r: draw.Ring, m: ^Mesh, id: u32, options: draw.Options, v: ^Draw_Sight, reuse: bool, part: ^Mesh_Visibility) -> bool {
    flags := options
    emit :: proc(r:draw.Ring, m:^Mesh, id:u32, options,flags:draw.Options, eye:Vec, rows:[]u8) -> bool {
        for page in 0..<light_draws(options,m.finish!=0) {
            if .Program_1 in options && tile_texture(m.tex) {
                if !sun_program(r,cfg.TERRAIN_PROGRAM,{eye.x,eye.y,eye.z,0}) { return false }
            } else if m.finish != 0 {
                a2c := f32(1) if (lens.msaa && !session.using_screen && .Over not_in options && .Add not_in options) else f32(0)
                if !bind_material(r,m.tex,options,{0,1,a2c+f32(2*page),f32(m.finish)}) { return false }
            } else if !bind_material(r,m.tex,options) { return false }
            cutout := page == 0 && !(.Program_1 in options && tile_texture(m.tex)) && .Over not_in flags && .Add not_in flags
            if draw.encoded_instances(r,id,rows,m.tex,scene_options(light_options(flags,page),cutout),1|CAST_LAYER) != .None { return false }
        }
        return true
    }
    if tile_texture(m.tex) { flags -= {.Program_1} }

    // GPU Indirect Culling path: zero CPU instance memcpy; CULL_OUT_ID drives indirect.bento directly.
    if visibility_mode != 0 && gpu_cull.ready && part.cull_slot >= 0 && !session.using_screen {
        a2c := f32(1) if (lens.msaa && .Over not_in flags && .Add not_in flags) else f32(0)
        args := [4]f32{-1, 1 if m.finish != 0 else 0, a2c, f32(m.finish)}
        if m.repeated.count == 0 {
            args.x = -2
            if sheet_coverage(m.tex) == .Opaque { args.z = 0 }
        }
        if .Over in flags { args = {-1, 1, 0, 0} }
        block := draw.GPU_Range{CULL_OUT_ID, part.cull_word_off * 4, part.cull_word_len * 4}
        prog := material_program_id()
        identity := draw.instance({})
        for page in 0..<light_draws(flags,m.finish!=0) {
            params := args
            params.z += f32(2*page)
            if draw.mesh_program(r, prog, {sheet_array_for(m.tex), CULL_INSTANCES_ID}, params,
                repeat = max(1,m.repeated.count) | draw.GPU_INDIRECT, block = &block) != .None { return false }
            if draw.encoded_instances(r, id, mem.ptr_to_bytes(&identity), m.tex, scene_options(light_options(flags,page), page == 0 && .Over not_in flags && .Add not_in flags), 1) != .None { return false }
        }
        return true
    }

    rows := m.repeated.data[:m.repeated.count*INSTANCE_BYTES]
    scratch := part.visible
    if visibility_mode == 0 || len(part.blocks) == 0 || len(rows)>len(scratch) {
        return emit(r,m,id,options,flags,v.eye,rows)
    }
    bytes := part.visible_bytes
    if !reuse {
        bytes = 0
        for &b,i in part.blocks {
            if !in_view(v,b) { continue }
            start := i*VIS_GROUP*INSTANCE_BYTES
            bytes += copy(scratch[bytes:],rows[start:min(len(rows),start+VIS_GROUP*INSTANCE_BYTES)])
        }
        part.visible_bytes = bytes
    }
    if bytes == 0 { return true }
    return emit(r,m,id,options,flags,v.eye,scratch[:bytes])
}

// A blocker is a proven pair of opaque axis-aligned triangles. Never
// infer solidity from a mesh AABB, a collision hull or a room name.
Wall_Rect :: struct {
    axis: int,
    plane, left, right, bottom, top: f32,
}

wall_union :: proc(a: ^Wall_Rect, b: Wall_Rect) -> bool {
    if a.axis != b.axis || a.plane != b.plane { return false }
    if a.bottom == b.bottom && a.top == b.top && a.left <= b.right && a.right >= b.left {
        a.left,a.right = min(a.left,b.left),max(a.right,b.right)
        return true
    }
    if a.left == b.left && a.right == b.right && a.bottom <= b.top && a.top >= b.bottom {
        a.bottom,a.top = min(a.bottom,b.bottom),max(a.top,b.top)
        return true
    }
    return false
}

collect_walls :: proc(view: ^Room_View, stage: ^Room_View) {
    // The mesh decoder already verified indices. Only static surface
    // materials qualify. Omit movable objects, generated terrain and glass.
    count := 0
    for &m in view.meshes {
        if m.owner > 1 || m.n == 0 || m.field != 0 || m.sweep != 0 || m.repeated.count != 0 ||
           m.prototype != 0 || !(m.finish != 0 || sheet_texture(m.tex)) { continue }
        vertices := m.packet[12:]
        indices := vertices[36*word_at(m.packet,4):]
        n := word_at(m.packet,8)
        for i := u32(0); i+6 <= n; i += 6 {
            ix := indices[i*4:]
            a := vec_at(vertices,36*word_at(ix))
            c := vec_at(vertices,36*word_at(ix,8))
            if abs(a.y-c.y)<1 { continue }
            axis := 0 if a.x==c.x else 2
            side := 2-axis
            if a[axis]!=c[axis] || abs(a[side]-c[side])<1 { continue }
            if a!=vec_at(vertices,36*word_at(ix,12)) || c!=vec_at(vertices,36*word_at(ix,16)) { continue }
            b := vec_at(vertices,36*word_at(ix,4))
            d := vec_at(vertices,36*word_at(ix,20))
            l,r := a,c
            l.y,r.y = c.y,a.y
            if !((b==l && d==r) || (b==r && d==l)) { continue }
            rect := Wall_Rect{axis,a[axis],min(a[side],c[side]),max(a[side],c[side]),min(a.y,c.y),max(a.y,c.y)}
            // Coalesce neighbours regardless of the tessellation density.
            for count>0 && wall_union(&rect,stage.walls[count-1]) { count -= 1 }
            if count == len(stage.walls) {
                old := stage.walls
                if !room_reserve(&stage.walls,u32(count+1),0x7fffffff/size_of(Wall_Rect)) { return }
                copy(stage.walls,old[:count])
            }
            stage.walls[count] = rect
            count += 1
        }
    }
    view.walls = stage.walls[:count]
}

Barrier :: struct {
    axis: int,
    sign, distance, weight: f32,
    slopes: [4]f32,
}

// Keep a small set of the most useful nearby occluders. Dropping one
// can only add work. The room and the visibility data swap together.
pick_walls :: proc(vis: ^Draw_Sight, walls: []Wall_Rect) {
    for w in walls {
        a := w.axis
        d := w.plane-vis.eye[a]
        dist := abs(d)
        if dist<0.25 || dist>100 { continue }
        x := vis.eye[2-a]
        y := vis.eye.y
        dx := max(0,w.left-x,x-w.right)
        dy := max(0,w.bottom-y,y-w.top)
        weight := (w.right-w.left)*(w.top-w.bottom)/(dist*dist+dx*dx+dy*dy)
        if weight < 0.045 { continue }
        at := vis.used
        for at>0 && vis.barriers[at-1].weight<weight { at -= 1 }
        if at == len(vis.barriers) { continue }
        vis.used = min(vis.used+1,len(vis.barriers))
        for j := vis.used-1; j>at; j-=1 { vis.barriers[j] = vis.barriers[j-1] }
        vis.barriers[at] = {a,d>0 ? 1 : -1,dist,weight,
            {(w.left-x+0.01)/dist,(w.right-x-0.01)/dist,(w.bottom-y+0.01)/dist,(w.top-y-0.01)/dist}}
    }
}

occluded :: proc(vis: ^Draw_Sight, p,h: Vec) -> bool {
    for &w in vis.barriers[:vis.used] {
        a := w.axis
        t := w.sign*p[a]
        if t-h[a] <= w.distance { continue }
        x := 2-a
        s := w.slopes
        if p[x]-h[x] <= s[0]*t+abs(s[0])*h[a] || p[x]+h[x] >= s[1]*t-abs(s[1])*h[a] { continue }
        if p.y-h.y > s[2]*t+abs(s[2])*h[a] && p.y+h.y < s[3]*t-abs(s[3])*h[a] { return true }
    }
    return false
}
