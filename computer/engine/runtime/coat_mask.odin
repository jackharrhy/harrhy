// The document owns paths. The GPU owns only a disposable coverage cache.
// Each chart uses its own metres-to-pixel transform, independent of luxels.
// Brush strokes are rasterized directly into COAT_MASK on the GPU via STROKE_PROGRAM
// (zero CPU pixel loops, zero full-buffer re-uploads during live brush drags).
package simulation

import cfg "direct:cart/config"

import "core:math"
import "core:math/linalg"
import "core:mem"
import "computer:draw"
import fe "computer:posix"
import kv "computer:kv3"

import "engine:archive"

COAT_MASK :: 1+u32(archive.Resource.Coating)
COAT_STROKES_ID :: 1+u32(archive.Resource.Coat_Strokes)
COAT_STROKES_HEADER_WORDS :: u32(12)
coat_bytes, coat_stroke_bytes: u32
coat_sent: u32

Coat_Segment :: struct {
    a: Vec,
    radius: f32,
    b: Vec,
    mode: f32,
    core, opacity, curve, first: f32,
}

Coat_Chart_Job :: struct {
    pixel_base: u32,
    w, h: u32,
    u_step, v_step: Vec,
    origin: Vec,
    brush, part: u32,
    normal: Vec,
    is_live: bool,
}

Coat_Dispatch :: struct {
    word_off, word_len: u32,
    total_pixels, seg_count: u32,
}

coat_live: struct {
    job: Coat_Chart_Job,
    stroke: Coat_Brush,
}

coat_jobs: []Coat_Chart_Job

coat_room_reset :: proc() {
    coat_live = {}
    coat_jobs = nil
}

@(private="file")
coat_plane_info :: proc(c: Chart_View) -> (origin, u_step, v_step, n: Vec, w, h: u32, matched, is_live: bool) {
    it := find_item(c.brush)
    if it == nil { return }
    b := &brush_tool
    active := b.used > 0 && b.id == c.brush && b.part == c.part
    paths := kv.get(it.value, "finish_strokes")
    if !active && paths == nil { return }
    rot := rotation_of(it.value)
    origin = rotate_brush(c.p - coat_origin(it.value), rot, true)
    u_dir := rotate_brush(linalg.normalize(c.u), rot, true)
    v_dir := rotate_brush(linalg.normalize(c.v), rot, true)
    n = linalg.cross(u_dir, v_dir)
    extent := [2]f32{length(c.u) * f32(c.w - 3), length(c.v) * f32(c.h - 3)}
    if !(extent.x > 0 && extent.y > 0) { return }
    w = u32(math.ceil(extent.x * 32)) + 1
    h = u32(math.ceil(extent.y * 32)) + 1
    scale := [2]f32{f32(w - 1), f32(h - 1)} / extent
    u_step = u_dir / scale.x
    v_step = v_dir / scale.y
    if paths != nil {
        for itp := paths.items; itp != nil; itp = itp.next {
            path := itp.value
            if kv.unsigned(kv.get(path, "part")) != c.part { continue }
            if dot(kv.point(kv.get(path, "normal")), n) < 0.9999 { continue }
            points := kv.get(path, "points")
            if points == nil || points.items == nil || abs(dot(kv.point(points.items.value) - origin, n)) > 0.005 { continue }
            matched = true
        }
    }
    if active && dot(b.normal, n) > 0.9999 && abs(dot(b.samples[0] - origin, n)) <= 0.005 {
        matched = true
        is_live = true
    }
    return
}

// Pack COAT_MASK layout (headers, fog, directories, chart dimensions, zeroed pixel slots)
// and record GPU stroke rasterization jobs without touching any pixels on CPU.
coat_pack :: proc(v: ^Room_View, data: []u32, jobs_out: ^[]Coat_Chart_Job, job_count: ^u32) -> u64 {
    fog := transmute([8]u32)room_fog()
    table := pack_layers(data)
    if table == 0 { return 0 }
    fog_start := (table + 63) &~ u64(63)
    used: u64
    plane_index := 0
    if job_count != nil { job_count^ = 0 }
    for &m in v.meshes {
        if !mapped(&m) { continue }
        if used == 0 {
            used = fog_start + len(fog)
            if len(data) > 0 { copy(data[fog_start:], fog[:]) }
        }
        m.coat = {COAT_MASK, u32(fog_start * 4), size_of(fog)}
        start := (used + 63) &~ u64(63)
        cursor := start + len(fog) + 1 + 3 * u64(m.rad_rows)
        row := u32(0)
        src := m.packet[m.n:m.n+m.image_bytes]
        for len(src) > 0 {
            c, ok := read_chart(&src)
            if !ok { break }
            words := u64(0)
            if in_document() {
                origin, u_step, v_step, n, w, h, matched, is_live := coat_plane_info(c)
                if matched {
                    words = 2 + 2 * u64(w) * u64(h)
                    if len(data) > 0 && cursor + words <= u64(len(data)) {
                        data[cursor + 0] = w
                        data[cursor + 1] = h
                        if jobs_out != nil && job_count != nil && int(job_count^) < len(jobs_out^) {
                            jobs_out^[job_count^] = Coat_Chart_Job{
                                pixel_base = u32(cursor + 2),
                                w = w, h = h,
                                u_step = u_step, v_step = v_step,
                                origin = origin,
                                brush = c.brush, part = c.part, normal = n,
                                is_live = is_live,
                            }
                            job_count^ += 1
                        }
                    } else if job_count != nil {
                        job_count^ += 1
                    }
                }
            }
            entry := u32(cursor - start) if words > 0 else u32(0)
            applied: u32
            if preview_faces != {} || table > 4 {
                face := chart_face(c)
                surface := surface_key(image_index(m.tex) + 1, c.finish >> 24)
                if table > 4 { applied = layer_at(face, surface) }
                for target, i in preview_faces {
                    if matches_target(target, face, surface) { entry |= u32(i + 1) << 30 }
                }
            }
            plane:=&coat_geometry.planes[plane_index]
            plane_index+=1
            if entry!=0 || applied!=0 || plane.end>plane.first {
                if len(data)>0 {
                    at:=start+len(fog)+1+3*u64(row)
                    data[at],data[at+1]=entry,applied
                    if plane.end>plane.first {
                        data[at+2]=u32(cursor+words-start)
                        copy(data[cursor+words:],coat_geometry.words[plane.first:plane.end])
                    }
                }
                cursor+=words+u64(plane.end-plane.first)
                used=cursor
            }
            row+=c.h
        }
        if used>start && len(data)>0 {
            copy(data[start:],fog[:])
            if brush_tool.mode!=0 { data[start+len(fog)]=brush_tool.view }
            m.coat={COAT_MASK,u32(start*4),u32((used-start)*4)}
        }
    }
    return used
}

@(private="file")
write_stroke_header :: proc(dst: [^]u32, off, pixel_base, w, h: u32, clear_first: bool, u_step, v_step: Vec) {
    dst[off + 0] = pixel_base
    dst[off + 1] = w
    dst[off + 2] = h
    dst[off + 3] = 1 if clear_first else 0
    dst[off + 4] = transmute(u32)u_step.x
    dst[off + 5] = transmute(u32)u_step.y
    dst[off + 6] = transmute(u32)u_step.z
    dst[off + 7] = 0
    dst[off + 8] = transmute(u32)v_step.x
    dst[off + 9] = transmute(u32)v_step.y
    dst[off + 10] = transmute(u32)v_step.z
    dst[off + 11] = 0
}

// A nil destination counts the same paths that will be emitted. Each chart
// has a separate aligned binding range in the single transaction upload.
coat_segments :: proc(job: ^Coat_Chart_Job, dst: []Coat_Segment, start: int) -> int {
    count := 0
    if start == 0 {
        it := find_item(job.brush)
        if it == nil { return -1 }
        if paths := kv.get(it.value, "finish_strokes"); paths != nil {
            for item := paths.items; item != nil; item = item.next {
                path := item.value
                if kv.unsigned(kv.get(path, "part")) != job.part { continue }
                if dot(kv.point(kv.get(path, "normal")), job.normal) < 0.9999 { continue }
                points := kv.get(path, "points")
                if points == nil || points.items == nil { continue }
                a := kv.point(points.items.value) - job.origin
                if abs(dot(a, job.normal)) > 0.005 { continue }
                seg := Coat_Segment{
                    radius = f32(kv.number(kv.get(path, "radius"))),
                    mode = f32(kv.unsigned(kv.get(path, "mode"))),
                    core = clamp(f32(kv.number(kv.get(path, "hardness"))), 0, 1),
                    opacity = clamp(f32(kv.number(kv.get(path, "opacity"), 1)), 0, 1),
                    curve = f32(kv.unsigned(kv.get(path, "falloff"))),
                    first = 1,
                }
                for pt := points.items; pt != nil; pt = pt.next {
                    b, ok := kv.try_point(pt.value)
                    if !ok { return -1 }
                    seg.a, seg.b = a, b - job.origin
                    if dst != nil { dst[count] = seg }
                    a, seg.first = seg.b, 0
                    count += 1
                }
            }
        }
    }
    if job.is_live {
        b := &brush_tool
        for i in start..<b.used {
            if dst != nil {
                dst[count] = {b.samples[max(i-1, 0)] - job.origin, b.radius,
                    b.samples[i] - job.origin, f32(coat_mode(b)), b.profile.core,
                    b.profile.opacity, f32(b.profile.curve), 1 if i == 0 else 0}
            }
            count += 1
        }
    }
    return count
}

dispatch_coat :: proc(u: ^Transfers, jobs: []Coat_Chart_Job, start: int) -> fe.Error {
    if len(jobs) == 0 { return .None }
    r := u.ring
    dispatches := wear_scratch(Coat_Dispatch, len(jobs))
    if dispatches == nil { return .No_Memory }
    size, runs: u64
    for &job, i in jobs {
        n := coat_segments(&job, nil, start)
        if n <= 0 { return .Invalid }
        runs += (u64(n)+63)/64
        off := (size + 63) &~ u64(63)
        size = off + u64(COAT_STROKES_HEADER_WORDS) + u64(n) * (size_of(Coat_Segment)/4)
        if size > u64(min(u32(0x7fff_ffff),scene_storage_limit))/4 { return .No_Memory }
        dispatches[i] = {u32(off), u32(size-off), job.w*job.h, u32(n)}
    }
    // Storage, optional release and 64-byte dispatch packets must fit
    // together. Retry before writing anything to the checked command ring.
    _, sent := draw.tail(r)
    release := u64(1) if size*4 > u64(coat_stroke_bytes) && coat_stroke_bytes != 0 else u64(0)
    need := ((24 + size*4 + 15) &~ u64(15)) + release*32 + runs*64
    if need > u64(len(upload_space(u)))+8 || u64(sent+u.events)+1+release+runs > u64(assets.commands) {
        return .Overflow
    }
    buf := wear_scratch(u32, int(size))
    if buf == nil { return .No_Memory }
    mem.zero_slice(buf)
    for &job, i in jobs {
        d := dispatches[i]
        write_stroke_header(raw_data(buf), d.word_off, job.pixel_base, job.w, job.h, start == 0, job.u_step, job.v_step)
        segs := cast([^]Coat_Segment)&buf[d.word_off + COAT_STROKES_HEADER_WORDS]
        if coat_segments(&job, segs[:d.seg_count], start) != int(d.seg_count) { return .Invalid }
    }
    bytes := u32(size * 4)
    if bytes > coat_stroke_bytes && coat_stroke_bytes != 0 {
        draw.storage(r, COAT_STROKES_ID, 0) or_return
    }
    capacity := max(bytes, coat_stroke_bytes)
    draw.storage(r, COAT_STROKES_ID, capacity, 0, mem.slice_to_bytes(buf)) or_return
    coat_stroke_bytes = capacity
    for d in dispatches {
        args := draw.GPU_Range{COAT_STROKES_ID, d.word_off * 4, d.word_len * 4}
        for k := u32(0); k < d.seg_count; k += 64 {
            draw.dispatch_buffer(r, cfg.STROKE_PROGRAM, COAT_MASK, d.total_pixels, {},
                {f32(d.total_pixels), f32(k), f32(min(u32(64), d.seg_count-k)), 1 if k == 0 && start == 0 else 0}, &args) or_return
        }
    }
    return .None
}

upload_coat :: proc(u: ^Transfers, v: ^Room_View) -> fe.Error {
    r := u.ring
    // Edits and room changes invalidate the entire packed directory, even
    // when the replacement has exactly the same byte count.
    if coat_dirty { coat_sent = 0 }
    if !build_coat_geometry(v) { return .No_Memory }
    b, prev := &brush_tool, &coat_live.stroke
    if coat_live.job.is_live && b.used > prev.used && b.revision == prev.revision &&
       b.id == prev.id && b.part == prev.part && b.normal == prev.normal &&
       b.view == prev.view && b.profile == prev.profile && b.radius == prev.radius &&
       coat_mode(b) == coat_mode(prev) {
        saved := arena.used
        defer arena.used = saved
        dispatch_coat(u, (cast([^]Coat_Chart_Job)&coat_live.job)[:1], prev.used) or_return
        prev.used = b.used
        coat_dirty = false
        return .None
    }
    coat_live = {}
    job_count := u32(0)
    n := coat_pack(v, nil, nil, &job_count)
    if n > u64(min(u32(0x7fff_ffff),scene_storage_limit))/4 { return .No_Memory }
    bytes := u32(n * 4)
    if job_count > 0 {
        if !room_reserve(&coat_jobs, job_count, 0x3fffffff) { return .No_Memory }
    }

    saved := arena.used
    defer arena.used = saved
    if bytes != 0 {
        p := cast([^]u32)room_memory(bytes)
        if p == nil { return .No_Memory }
        mem.zero(p, int(bytes))
        actual_jobs := u32(0)
        if coat_pack(v, p[:n], &coat_jobs, &actual_jobs) != n { return .Invalid }
        if actual_jobs != job_count { return .Invalid }
        if coat_bytes != 0 && bytes != coat_bytes {
            if len(upload_space(u)) < 32 { return .Overflow }
            draw.storage(r, COAT_MASK, 0) or_return
            coat_sent, coat_bytes = 0, 0
        }
        if coat_sent < bytes {
            // tail already excludes the envelope. Reserve the storage header
            // and align partial writes to a complete packet boundary.
            space := len(upload_space(u))
            if space < 32 { return .Overflow }
            count := min(bytes-coat_sent, u32(space-16) &~ 15)
            data := mem.slice_to_bytes(p[:n])
            draw.storage(r, COAT_MASK, bytes, coat_sent, data[coat_sent:][:count]) or_return
            coat_bytes, coat_dirty = bytes, false
            coat_sent += count
            if coat_sent < bytes { return .None }
        }
        dispatch_coat(u, coat_jobs[:actual_jobs], 0) or_return
        for job in coat_jobs[:actual_jobs] {
            if !job.is_live { continue }
            if coat_live.job.is_live { coat_live = {}; break }
            coat_live = {job, b^}
        }
    } else if coat_bytes != 0 {
        if len(upload_space(u)) < 32 { return .Overflow }
        draw.storage(r, COAT_MASK, 0) or_return
        coat_bytes = 0
    }
    coat_sent, coat_dirty = 0, false
    return .None
}
