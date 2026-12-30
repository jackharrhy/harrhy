// The file holds direct light and coverage. Both first load and live edits
// gather reflected light from the same rectangular patch lattice using a
// sparse 64-ray cosine-weighted GPU BVH transport (O(64 * N) memory and work).
package simulation

import cfg "direct:cart/config"

import "core:math"
import "core:math/linalg"
import "core:mem"
import "core:slice"
import "computer:draw"
import fe "computer:posix"

import "engine:archive"
import "engine:irradiance"

RAD_SCENE :: 1+u32(archive.Resource.Scene)
RAD_PATHS :: 1+u32(archive.Resource.Paths)
RAD_FIRST :: 1+u32(archive.Resource.Bounce)
RAD_FINAL :: 1+u32(archive.Resource.Flux)
PATCH_METRES :: 1.25
RAD_RAYS :: irradiance.PATH_STRIDE
RAD_CHUNK_MAX :: u32(2 * 1024 * 1024)
rad_emitter_bytes: u32

Rad_Stage :: enum u8 {
    Idle,
    Upload_Charts,
    Upload_Scene,
    Upload_BVH,
    Trace_Paths,
    Exchange,
}

rad_stage: Rad_Stage
rad_pending, rad_geometry, rad_ready: bool
rad_previous: [][4]f32
rad_scene_cpu: [][4]f32
rad_bvh_words: []u32
rad_chart_offsets: []u32
rad_borders: []irradiance.Border
rad_chart_caps: []u32
rad_count, rad_slots, rad_charts: u32
rad_scene_bytes, rad_scene_sent: u32
rad_bvh_len, rad_bvh_bytes, rad_bvh_sent: u32
rad_paths_bytes, rad_first_bytes, rad_final_bytes: u32
rad_scene_live, rad_bvh_live, rad_paths_live, rad_first_live, rad_final_live: bool
rad_bvh_bound_this_frame: bool
rad_need_trace: bool
rad_trace_ray, rad_trace_page, rad_trace_pages: u32
rad_probe_lo, rad_probe_inv: Vec

// Clear CPU-arena-backed slices on room switch (!revising) while preserving GPU residency tracking.
radiosity_room_reset :: proc() {
    rad_previous = nil
    rad_scene_cpu = nil
    rad_bvh_words = nil
    rad_chart_offsets = nil
    rad_borders = nil
    rad_chart_caps = nil
    rad_stage = .Idle
    rad_ready = false
    rad_trace_ray, rad_trace_page = 0,0
}

Chart_View :: struct {
    pixels: [^]u8,
    finish,brush,part,feed,surface: u32,
    w,h,cols,rows: u32,
    p,u,v,rho: Vec,
    explicit_uv: bool,
}

read_chart :: proc(src: ^[]u8) -> (Chart_View,bool) {
    if len(src^)<60 { return {},false }
    p := raw_data(src^)
    w,h := word_at(p),word_at(p,4)
    header := u32(60)
    explicit_uv := false
    if w>>31!=0 {
        header = 68
        explicit_uv = (w & 0x40000000) != 0
        w &= 0x3fffffff
    }
    if len(src^)<int(header) { return {},false }
    if w<4 || h<4 || w>4097 || h>4097 || w*h*8>u32(len(src^))-header { return {},false }
    c := Chart_View{finish=word_at(p,56),pixels=p[header:],w=w,h=h,p=vec_at(p,8),u=vec_at(p,20),v=vec_at(p,32),rho=vec_at(p,44),explicit_uv=explicit_uv}
    if header==68 { c.brush,c.part=word_at(p,60),word_at(p,64) }
    src^ = src^[header+w*h*8:]
    c.cols = clamp(u32(math.ceil(length(c.u)*f32(w-3)/PATCH_METRES)),1,w-2)
    c.rows = clamp(u32(math.ceil(length(c.v)*f32(h-3)/PATCH_METRES)),1,h-2)
    return c,true
}

patches :: proc(c: Chart_View, dst: [^][4]f32) {
    normal := linalg.normalize(linalg.cross(c.u,c.v))
    // Integrate covered samples instead of picking one lucky texel near a hole.
    for y in 0..<c.rows {
        for x in 0..<c.cols {
            index := 4*(y*c.cols+x)
            sum,pos: Vec
            covered: u32
            for j in y*(c.h-2)/c.rows..<(y+1)*(c.h-2)/c.rows {
                for i in x*(c.w-2)/c.cols..<(x+1)*(c.w-2)/c.cols {
                    q := c.pixels[8*((j+1)*c.w+i+1):]
                    if q[7]==0 { continue }
                    sum += Vec{spill_linear[q[0]],spill_linear[q[1]],spill_linear[q[2]]}*(255/f32(max(1,q[3])))
                    pos += c.p+c.u*f32(i)+c.v*f32(j)
                    covered += 1
                }
            }
            area := length(linalg.cross(c.u,c.v))*f32(covered)*f32((c.w-3)*(c.h-3))/f32((c.w-2)*(c.h-2))
            count := f32(max(1,covered))
            dst[index] = {0,0,0,area}
            dst[index].xyz = pos/count+normal*0.002
            dst[index+1] = {normal.x,normal.y,normal.z,0}
            dst[index+2] = {}
            dst[index+2].xyz = sum/count
            dst[index+3] = {}
            dst[index+3].xyz = c.rho
        }
    }
}

// Read chart endpoints from the same packed UVs used by the receiver.
// Only complete borders may share light. Cuts and missing corners clamp.
chart_edges :: proc(c: Chart_View, chart, row: u32, points: ^[]u8, edges: []irradiance.Edge) -> int {
    corners: [4]irradiance.Corner
    for len(points^) >= 36 {
        p := raw_data(points^)
        uv := word_at(p,32)
        x,y := (uv&65535)>>4,uv>>20
        if y >= row+c.h { break }
        points^ = points^[36:]
        if (x==1 || x==c.w-2) && (y==row+1 || y==row+c.h-2) {
            corners[u32(x>1)+2*u32(y>row+1)] = {vec_at(p),vec_at(p,12)}
        }
    }
    count := 0
    for pair,side in ([4][2]int{{0,2},{1,3},{0,1},{2,3}}) {
        a,b := corners[pair.x],corners[pair.y]
        if a.n=={} || b.n=={} || a.p==b.p { continue }
        vertical := side<2
        delta := c.w if vertical else u32(1)
        length := c.h-2 if vertical else c.w-2
        start := c.w+1+u32(pair.x&1)*(c.w-3)+u32(pair.x>>1)*(c.h-3)*c.w
        complete := true
        for k in 0..<length {
            if c.pixels[8*(start+k*delta)+7]==0 { complete=false; break }
        }
        if !complete { continue }
        first := rad_chart_offsets[chart]+u32(pair.x&1)*(c.cols-1)+u32(pair.x>>1)*(c.rows-1)*c.cols
        edges[count] = {a,b,chart,u32(side),first,c.cols if vertical else 1,c.rows if vertical else c.cols}
        count += 1
    }
    return count
}

mapped :: proc(m: ^Mesh) -> bool { return m.image_bytes!=0 && sheet_texture(m.tex) }

// Material batches split and merge when a finish changes. Give each chart
// a geometric order so visibility links survive those draw-order changes.
Chart_Order :: struct {
    p,u,v: Vec,
    w,h,count,index: u32,
}

chart_before :: proc(a,b: Chart_Order) -> bool {
    for axis in 0..<3 {
        if a.p[axis]!=b.p[axis] { return a.p[axis]<b.p[axis] }
        if a.u[axis]!=b.u[axis] { return a.u[axis]<b.u[axis] }
        if a.v[axis]!=b.v[axis] { return a.v[axis]<b.v[axis] }
    }
    if a.w!=b.w { return a.w<b.w }
    if a.h!=b.h { return a.h<b.h }
    return a.index<b.index
}

@(private="file")
release_rad_buffer :: proc(r: draw.Ring, id: u32, live: ^bool, bytes: ^u32) -> fe.Error {
    if !live^ { return .None }
    draw.storage(r, id, 0) or_return
    live^ = false
    bytes^ = 0
    return .None
}

@(private="file")
room_sky_ambient :: proc() -> Vec {
    packet := live_room.lighting
    if len(packet) >= 13 {
        sv := irradiance.view(packet)
        return {f32(sv.ambient[0].x), f32(sv.ambient[0].y), f32(sv.ambient[0].z)}
    }
    return scene_lights.ambient[0]
}

// Phase 1 of radiosity (runs inside upload_frame): prepares CPU patch + BVH buffers
// and streams chart row tables, RAD_SCENE, and RAD_BVH in <= 2 MiB chunks across frames.
bake_exchange :: proc(u: ^Transfers, v: ^Room_View) -> fe.Error {
    if rad_pending {
        n, slots, charts: u32
        for &m in v.meshes {
            if !mapped(&m) { continue }
            if m.rad_id != resource(.Chart, slots) { m.image_dirty = 1 }
            m.rad_id = resource(.Chart, slots)
            slots += 1
            src := m.packet[m.n:m.n+m.image_bytes]
            rows := u32(0)
            for len(src) > 0 {
                c, ok := read_chart(&src)
                if !ok { return .Invalid }
                charts += 1
                // Links are the largest per-patch binding. Check before narrowing.
                if _, fits := irradiance.path_bytes(u64(n) + u64(c.cols)*u64(c.rows), scene_storage_limit); !fits { return .No_Memory }
                n += c.cols * c.rows
                rows += c.h
            }
            m.rad_rows = rows
        }
        // Charts belong to the room arena. On travel only the number of
        // previous GPU bindings survives. Live edits retain unchanged slots.
        keep := min(slots, u32(len(rad_chart_caps)))
        for rad_slots > keep {
            i := rad_slots - 1
            draw.storage(u.ring, resource(.Chart, i), 0) or_return
            if i < u32(len(rad_chart_caps)) { rad_chart_caps[i] = 0 }
            rad_slots = i
        }
        if slots > u32(len(rad_chart_caps)) {
            previous := rad_chart_caps
            if !room_reserve(&rad_chart_caps, slots, max(u32)/size_of(u32)) { return .No_Memory }
            for &capacity in rad_chart_caps { capacity = 0 }
            copy(rad_chart_caps, previous)
        }
        if n == 0 {
            release_rad_buffer(u.ring, RAD_SCENE, &rad_scene_live, &rad_scene_bytes) or_return
            release_rad_buffer(u.ring, RAD_BVH_ID, &rad_bvh_live, &rad_bvh_bytes) or_return
            release_rad_buffer(u.ring, RAD_PATHS, &rad_paths_live, &rad_paths_bytes) or_return
            release_rad_buffer(u.ring, RAD_FIRST, &rad_first_live, &rad_first_bytes) or_return
            release_rad_buffer(u.ring, RAD_FINAL, &rad_final_live, &rad_final_bytes) or_return
            rad_count, rad_slots, rad_charts = 0, 0, 0
            rad_pending, rad_geometry, rad_ready = false, false, false
            rad_stage = .Idle
            return .None
        }

        resize_grid := n != rad_count || !rad_final_live
        if resize_grid || rad_geometry {
            for &m in v.meshes {
                if mapped(&m) && m.image_dirty == 0 { m.image_dirty = BINDINGS_ONLY }
            }
        }

        if !room_reserve(&rad_chart_offsets, charts, 0x3fffffff) { return .No_Memory }
        if !room_reserve(&rad_scene_cpu, 4 * n, 0x3fffffff) { return .No_Memory }
        reuse := !resize_grid && len(rad_previous) >= int(4 * n)
        if !room_reserve(&rad_previous, 4 * n, 0x3fffffff) { return .No_Memory }

        // Deterministic geometric ordering so visibility links survive finish splits/merges.
        {
            saved := arena.used
            defer arena.used = saved
            order := cast([^]Chart_Order)room_memory(charts * size_of(Chart_Order))
            if order == nil { return .No_Memory }
            at := u32(0)
            for &m in v.meshes {
                if !mapped(&m) { continue }
                src := m.packet[m.n:m.n+m.image_bytes]
                for len(src) > 0 {
                    c, ok := read_chart(&src)
                    if !ok { return .Invalid }
                    order[at] = {c.p, c.u, c.v, c.w, c.h, c.cols * c.rows, at}
                    at += 1
                }
            }
            slice.sort_by(order[:charts], chart_before)
            first := u32(0)
            for entry in order[:charts] {
                rad_chart_offsets[entry.index] = first
                first += entry.count
            }
        }

        if !room_reserve(&rad_borders, charts, 0x7fffffff/size_of(irradiance.Border)) { return .No_Memory }
        {
            saved := arena.used
            defer arena.used = saved
            bytes := u64(charts)*4*size_of(irradiance.Edge)
            if bytes > 0x7fffffff { return .No_Memory }
            scratch := cast([^]irradiance.Edge)room_memory(u32(bytes))
            if scratch == nil { return .No_Memory }
            edges := scratch[:4*charts]
            used := 0
            at := u32(0)
            for &m in v.meshes {
                if !mapped(&m) { continue }
                src := m.packet[m.n:m.n+m.image_bytes]
                points := m.packet[12:12+36*word_at(m.packet,4)]
                row := u32(0)
                for len(src) > 0 {
                    c, ok := read_chart(&src)
                    if !ok { return .Invalid }
                    c.rho *= cfg.sheet_albedo[image_index(m.tex)]
                    patches(c, raw_data(rad_scene_cpu[4 * rad_chart_offsets[at]:]))
                    rad_borders[at] = {}
                    used += chart_edges(c, at, row, &points, edges[used:])
                    row += c.h
                    at += 1
                }
            }
            irradiance.join_edges(edges[:used],rad_borders[:charts])
        }

        // A revision arriving mid-bake cannot borrow incomplete links.
        need_trace := !reuse || !rad_ready || rad_geometry || !rad_bvh_live || !rad_paths_live
        if !need_trace {
            ambient := room_sky_ambient()
            for c,i in ambient {
                if rad_bvh_words[12+i] != transmute(u32)c { need_trace = true }
            }
        }
        for i := u32(0); i < 4 * n; i += 4 {
            if !need_trace && (rad_scene_cpu[i] != rad_previous[i] || rad_scene_cpu[i+1].xyz != rad_previous[i+1].xyz) {
                need_trace = true
            }
            for k in i..<i + 4 { rad_previous[k] = rad_scene_cpu[k] }
            rad_scene_cpu[i+1].w = 0
        }

        // Build stackless GPU BVH + 32x16x32 Patch Spatial Grid when geometry changed.
        if need_trace {
            // The trace binds this header before the first lighting pass can patch it.
            if !collect_scene_lights(v) { return .No_Memory }
            lo, hi, _ := compute_probe_bounds(v, player_eye())
            size := hi - lo
            inv := Vec{1.0 / max(size.x, 0.01), 1.0 / max(size.y, 0.01), 1.0 / max(size.z, 0.01)}
            rad_probe_lo, rad_probe_inv = lo, inv
            words, ok := build_rad_bvh(rad_scene_cpu[:4 * n], n, lo, inv, room_sky_ambient(), &rad_bvh_words)
            if !ok { return .No_Memory }
            rad_bvh_len = words
            grid := rad_bvh_words[3]
            peak := u32(0)
            for c in u32(0)..<PATCH_GRID_CELLS { peak = max(peak,rad_bvh_words[grid+2*c+1]) }
            rad_trace_pages = irradiance.trace_pages(rad_bvh_words[0],peak)
        }
        // Require a little headroom in the TX ring before releasing/allocating GPU buffers so we never half-commit.
        if len(upload_space(u)) < 2048 { return .Overflow }

        // Release any GPU buffers whose capacities changed.
        want_scene := n * 64
        want_bvh := rad_bvh_len * 4
        want_paths, fits := irradiance.path_bytes(u64(n),scene_storage_limit,rad_trace_pages)
        if !fits { return .No_Memory }
        want_first := n * 32
        want_final := n * 64
        // Reuse one cursor per patch and emitter lane for long shadow rays.
        if rad_bvh_words[0] > irradiance.SHADOW_STEPS { want_final += n*32 }
        if rad_scene_live && rad_scene_bytes != want_scene {
            release_rad_buffer(u.ring, RAD_SCENE, &rad_scene_live, &rad_scene_bytes) or_return
        }
        if need_trace && rad_bvh_live && rad_bvh_bytes != want_bvh {
            release_rad_buffer(u.ring, RAD_BVH_ID, &rad_bvh_live, &rad_bvh_bytes) or_return
        }
        if rad_paths_live && rad_paths_bytes != want_paths {
            release_rad_buffer(u.ring, RAD_PATHS, &rad_paths_live, &rad_paths_bytes) or_return
        }
        if rad_first_live && rad_first_bytes != want_first {
            release_rad_buffer(u.ring, RAD_FIRST, &rad_first_live, &rad_first_bytes) or_return
        }
        if rad_final_live && rad_final_bytes != want_final {
            release_rad_buffer(u.ring, RAD_FINAL, &rad_final_live, &rad_final_bytes) or_return
        }

        // Ensure RAD_FINAL exists immediately (zeroed on GPU) so receiver draws stay valid
        // while progressive tracing completes on large maps.
        if !rad_final_live {
            draw.storage(u.ring, RAD_FINAL, want_final) or_return
            rad_final_live, rad_final_bytes = true, want_final
        }
        if !rad_first_live {
            draw.storage(u.ring, RAD_FIRST, want_first) or_return
            rad_first_live, rad_first_bytes = true, want_first
        }
        if !rad_paths_live {
            draw.storage(u.ring, RAD_PATHS, want_paths) or_return
            rad_paths_live, rad_paths_bytes = true, want_paths
        }

        rad_count, rad_slots, rad_charts = n, slots, charts
        rad_scene_bytes, rad_scene_sent = want_scene, 0
        rad_bvh_bytes, rad_bvh_sent = want_bvh, 0
        rad_need_trace = need_trace
        rad_trace_ray, rad_trace_page = 0,0
        rad_ready = false
        rad_pending, rad_geometry = false, false
        rad_stage = .Upload_Charts
    }

    if rad_stage == .Upload_Charts {
        at := u32(0)
        for &m in v.meshes {
            if !mapped(&m) { continue }
            src := m.packet[m.n:m.n+m.image_bytes]
            if m.image_dirty == 0 {
                for len(src) > 0 {
                    _, ok := read_chart(&src)
                    if !ok { return .Invalid }
                    at += 1
                }
                continue
            }
            headers := m.image_dirty == BINDINGS_ONLY
            bytes := 32 * m.rad_rows
            if !headers { bytes += m.image_bytes }
            if u64(bytes) + 1024 > u64(len(upload_space(u))) { return .Overflow }

            saved := arena.used
            defer arena.used = saved
            table := cast([^]u32)room_memory(bytes)
            if table == nil { return .No_Memory }
            row, cursor := u32(0), 8 * m.rad_rows
            for len(src) > 0 {
                c, ok := read_chart(&src)
                if !ok { return .Invalid }
                base := rad_chart_offsets[at]
                at += 1
                for y in 0..<c.h {
                    k := 8 * (row + y)
                    table[k+6],table[k+7] = 0,0
                    table[k+5] = c.finish
                    table[k], table[k+1] = cursor + 2 * y * c.w, base
                    table[k+2], table[k+3], table[k+4] = (row << 16) | (c.w - 3), (c.rows << 16) | c.cols, (c.h - 3) | (u32(0x80000000) if c.explicit_uv else 0)
                }
                // Each chart has at least four rows. Preserve the entire
                // header even in the gutter where MSAA can extrapolate UVs.
                border := rad_borders[at-1]
                for side in 0..<4 {
                    k := 8*(row+u32(side))
                    table[k+6],table[k+7] = border.first[side],border.stride[side]
                }
                if !headers { copy(mem.slice_to_bytes(table[cursor:cursor+2*c.w*c.h]), c.pixels[:8*c.w*c.h]) }
                row += c.h
                cursor += 2 * c.w * c.h
            }
            slot := image_index(m.rad_id)
            cap := 4 * cursor
            if rad_chart_caps[slot] != 0 && rad_chart_caps[slot] != cap {
                draw.storage(u.ring, m.rad_id, 0) or_return
                rad_chart_caps[slot] = 0
            }
            words := 8 * m.rad_rows if headers else cursor
            draw.storage(u.ring, m.rad_id, cap, data = mem.slice_to_bytes(table[:words])) or_return
            rad_chart_caps[slot] = cap
            m.image_dirty = 0
        }
        rad_stage = .Upload_Scene
    }

    if rad_stage == .Upload_Scene {
        src_bytes := mem.slice_to_bytes(rad_scene_cpu[:4 * rad_count])
        for rad_scene_sent < rad_scene_bytes {
            avail := u32(len(upload_space(u)))
            if avail < 4096 { return .Overflow }
            rem := rad_scene_bytes - rad_scene_sent
            chunk := min(rem, min(RAD_CHUNK_MAX, (avail - 2048) &~ u32(15)))
            if chunk == 0 { return .Overflow }
            draw.storage(u.ring, RAD_SCENE, rad_scene_bytes, rad_scene_sent, src_bytes[rad_scene_sent:rad_scene_sent+chunk]) or_return
            rad_scene_live = true
            rad_scene_sent += chunk
            if rad_scene_sent < rad_scene_bytes { return .Overflow }
        }
        rad_stage = .Upload_BVH if rad_need_trace else .Exchange
        if rad_need_trace { return .Overflow }
    }

    if rad_stage == .Upload_BVH {
        src_bytes := mem.slice_to_bytes(rad_bvh_words[:rad_bvh_len])
        for rad_bvh_sent < rad_bvh_bytes {
            avail := u32(len(upload_space(u)))
            if avail < 4096 { return .Overflow }
            rem := rad_bvh_bytes - rad_bvh_sent
            chunk := min(rem, min(RAD_CHUNK_MAX, (avail - 2048) &~ u32(15)))
            if chunk == 0 { return .Overflow }
            draw.storage(u.ring, RAD_BVH_ID, rad_bvh_bytes, rad_bvh_sent, src_bytes[rad_bvh_sent:rad_bvh_sent+chunk]) or_return
            rad_bvh_live = true
            rad_bvh_sent += chunk
            if rad_bvh_sent < rad_bvh_bytes { return .Overflow }
        }
        rad_stage = .Trace_Paths
        return .Overflow
    }

    return .None
}

// Time-slice dispatches, but never publish a partial batch to exchange.
step_radiosity :: proc(r: draw.Ring, v: ^Room_View) -> fe.Error {
    rad_bvh_bound_this_frame = false
    if rad_count == 0 || !rad_scene_live || !rad_paths_live || !rad_first_live || !rad_final_live {
        return .None
    }
    if rad_stage == .Trace_Paths {
        if !rad_bvh_live { return .None }
        bvh_range := draw.GPU_Range{RAD_BVH_ID, 0, rad_bvh_bytes}
        batches := u32(8) if rad_count <= 4096 else u32(2)
        for _ in u32(0)..<batches {
            if rad_trace_ray >= RAD_RAYS { break }
            batch := irradiance.trace_batch(rad_trace_ray)
            mode := u32(0) if rad_trace_pages == 1 else (1 if rad_trace_page == 0 else 2)
            draw.dispatch_buffer(r,cfg.VISIBILITY_PROGRAM,RAD_PATHS,rad_count*batch,{RAD_SCENE,0},
                {f32(rad_count),f32(rad_trace_ray),f32(batch),f32(mode)},&bvh_range) or_return
            rad_bvh_bound_this_frame = true
            rad_trace_page += 1
            if rad_trace_page == rad_trace_pages {
                rad_trace_page = 0
                rad_trace_ray += batch
            }
        }
        if rad_trace_ray >= RAD_RAYS {
            rad_stage = .Exchange
        }
    }
    if rad_stage == .Exchange {
        paths_range := draw.GPU_Range{RAD_PATHS, 0, rad_paths_bytes}
        // Pass 0: 1st bounce (direct * albedo -> RAD_FIRST)
        draw.dispatch_buffer(r, cfg.EXCHANGE_PROGRAM, RAD_FIRST, rad_count, {RAD_SCENE, RAD_FINAL},
            {f32(rad_count), 0.0, 0.0, 0.0}, &paths_range) or_return
        // Pass 1: 2nd bounce ((direct + bounce1) * albedo -> RAD_FINAL lower half)
        draw.dispatch_buffer(r, cfg.EXCHANGE_PROGRAM, RAD_FINAL, rad_count, {RAD_SCENE, RAD_FIRST},
            {f32(rad_count), 1.0, 0.0, 0.0}, &paths_range) or_return
        rad_stage = .Idle
        rad_ready = true
        spill_dirty = true
        probes_invalidate()
    }
    return .None
}

// Displays and work lights share the same GPU visibility and spill pass.
screen_light := f32(1)
spill_dirty, spill_active: bool
spill_scale: f32

// The spill estimator only decodes byte channels. Keep its cubic sRGB
// approximation and accumulation order identical for screens and patches.
spill_linear: [256]f32

init_spill_curve :: proc() {
    for &v, i in spill_linear {
        c := f32(i) / 255
        v = c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878)
    }
}

// Cache the running sum at row boundaries, rather than summing each row
// independently. Resuming here preserves the original floating-point order.
screen_mean :: proc(pixels: []u8, width, first, end: int, sums: []Vec) -> Vec {
    rgba := cast([^][4]u8)raw_data(pixels)
    count := len(pixels)/4
    height := count/width
    cached := len(sums) >= height
    start := first if cached else 0
    r, g, b: f32
    if start > 0 {
        prior := sums[start-1]
        r,g,b = prior.x,prior.y,prior.z
    }
    for y in start..<height {
        for i in y*width..<(y+1)*width {
            p := rgba[i]
            r += spill_linear[p[0]]
            g += spill_linear[p[1]]
            b += spill_linear[p[2]]
        }
        if cached {
            sum := Vec{r,g,b}
            if start > 0 && y+1 == end && end < height && sums[y] == sum {
                return sums[height-1] / f32(count)
            }
            sums[y] = sum
        }
    }
    return Vec{r,g,b} / f32(count)
}

update_spill :: proc(r: draw.Ring, v: ^Room_View) -> fe.Error {
    if !spill_dirty && spill_scale == screen_light { return .None }
    if !rad_ready || rad_count == 0 || !rad_bvh_live || !rad_scene_live || !rad_final_live {
        if rad_count == 0 || screen_light == 0 {
            spill_scale = screen_light
            spill_active = false
            spill_dirty = false
        }
        return .None
    }
    spill_scale = screen_light
    spill_active = false
    if screen_light <= 0 {
        spill_dirty = false
        return .None
    }

    saved := arena.used
    defer arena.used = saved
    screens := 0
    for &m in v.meshes { if m.tex == CRT_TEXTURE { screens += 1 } }
    words := (screens + int(workspace.bus_count))*3
    emitters := wear_scratch([4]f32, words)
    if len(emitters) != words { return .No_Memory }
    emit_count := u32(0)
    for &m in v.meshes {
        if m.tex != CRT_TEXTURE { continue }
        a := actor_at(v.actors[(m.owner & 65535) - 2])
        b := boards[a.port]
        if b.image == 0 || b.radiance == {} { continue }
        it := draw.instance({})
        if !entity_instance(v, &m, &it) { continue }
        src := m.packet
        if m.prototype != 0 {
            src = v.meshes[m.prototype - 1].packet
            it.pos += m.translation
        }
        if word_at(src, 4) < 3 { continue }
        verts := src[12:]
        face := normal(vec_at(verts, 12))
        lo, hi := vec_at(verts, 0), vec_at(verts, 0)
        for j in 1..<word_at(src, 4) {
            p := vec_at(verts, j * 36)
            for k in 0..<3 { lo[k] = min(lo[k], p[k]); hi[k] = max(hi[k], p[k]) }
        }
        pos := (lo + hi) * 0.5 + it.pos + face * 0.04
        size := hi - lo
        area := size.y * sqrt(size.x * size.x + size.z * size.z)
        if area <= 0 { continue }
        emitters[3 * emit_count + 0] = {pos.x, pos.y, pos.z, area}
        emitters[3 * emit_count + 1] = {face.x, face.y, face.z, 0}
        peak := max(b.radiance.x, b.radiance.y, b.radiance.z)
        rgb := b.radiance * (320 / (1 + 19 * peak))
        emitters[3 * emit_count + 2] = {rgb.x, rgb.y, rgb.z, 0}
        emit_count += 1
    }
    if workspace.bus_count > 0 {
        for ref in v.actors {
            a := actor_at(ref)
            if a.kind != .Workspace || a.gone { continue }
            bus := performance_bus(a.id)
            if bus == nil || bus.light == {} { continue }
            pos := lamp_center(a) + Vec{0,-0.11,0.12}
            bus.emitter = pos
            emitters[3 * emit_count + 0] = {pos.x, pos.y, pos.z, 0}
            emitters[3 * emit_count + 1] = {0,-1,0, WORK_REACH_SQ}
            emitters[3 * emit_count + 2] = {bus.light.x, bus.light.y, bus.light.z, 0}
            emit_count += 1
        }
    }

    if emit_count > 0 {
        bytes := emit_count * 48
        if bytes > scene_storage_limit { return .No_Memory }
        if bytes > rad_emitter_bytes && rad_emitter_bytes != 0 {
            draw.storage(r, RAD_EMITTERS_ID, 0) or_return
        }
        capacity := max(rad_emitter_bytes, bytes)
        draw.storage(r, RAD_EMITTERS_ID, capacity, 0, mem.slice_to_bytes(emitters[:3*emit_count])) or_return
        rad_emitter_bytes = capacity
        emit_range := draw.GPU_Range{RAD_EMITTERS_ID, 0, bytes}
        for first := u32(0); first < emit_count; first += 8 {
            width := f32(min(u32(8),emit_count-first))
            for page in 0..<irradiance.shadow_pages(rad_bvh_words[0]) {
                draw.dispatch_buffer(r,cfg.SPILL_PROGRAM,RAD_FINAL,rad_count,{RAD_SCENE,RAD_BVH_ID},
                    {f32(rad_count),width if page == 0 else -width,screen_light,f32(first)},&emit_range) or_return
            }
        }
        spill_active = true
    }
    spill_dirty = false
    return .None
}
