// Persistent reverse-Z depth atlas. Local lights always sample their coarse
// map, including while a higher-resolution copy is queued or retiring.
package simulation

import cfg "direct:cart/config"
import "core:math"
import "core:math/linalg"
import "core:mem"
import "core:slice"
import "computer:draw"
import "engine:archive"

SHADOW_ATLAS_ID :: 1 + u32(archive.Resource.Shadow_Atlas)
SHADOW_MAT_BUF_ID :: 1 + u32(archive.Resource.Shadow_Mats)
CUBE_SHADOW_NEAR :: f32(0.15)
Shadow_Rank :: struct { idx: u32, score: f32, age:u32 }
shadow_before :: proc(a,b: Shadow_Rank) -> bool {
    return a.score>b.score || (a.score==b.score && a.idx<b.idx)
}

Shadow_Rect :: struct { x, y, side: u32 }
Shadow_Page :: struct {
    rect: Shadow_Rect,
    valid, dirty: bool,
    updated: bool,
    wait_frames: u32,
}
Shadow_Lamp :: struct {
    id, kind, matrix_id: u32,
    pos, axis: Vec,
    reach, cone: f32,
    base, detail, motion: Shadow_Page,
    // A promotion slot stays owned until its weight reaches zero.
    weight: f32,
    wanted: bool,
    motion_faces: u32,
}
Shadow_Job :: struct {
    viewport: [4]u32,
    mat_index: u32,
    planes: [6]Clip_Plane,
    light_pos: Vec,
    light_range: f32,
    light_index: u32,
    layer: Shadow_Layer,
    first, end: u32,
    group_slot:u32,
}
Shadow_Layer :: enum { Base, Detail, Motion }
Shadow_Atlas_State :: struct {
    stats: Shadow_Stats,
    edge, limit, room_id, revision: u32,
    stream: Shadow_Stream,
    ready, invalid, moving: bool,
    extent, image_extent: [2]u32,
    sun_centre: Vec,
    lamps: []Shadow_Lamp,
    count, tick, requested, pending, updated, promoted, resident: u32,
    detail_top, detail_side, detail_cols, detail_count: u32,
    owners: []u32,
    mats: [][4][4]f32,
    mat_count, mat_buf_bytes: u32,
    jobs: []Shadow_Job,
    job_count: u32,
}
shadow_atlas: Shadow_Atlas_State
shadow_view: u32
shadow_freeze: bool

// CPU slices belong to the room arena. GPU allocations live with the device.
shadow_room_reset :: proc() {
    a:=&shadow_atlas
    a^={invalid=true,limit=a.limit,image_extent=a.image_extent,mat_buf_bytes=a.mat_buf_bytes,
        stream={row_bytes=a.stream.row_bytes,index_bytes=a.stream.index_bytes}}
}

shadow_invalidate :: proc() { shadow_atlas.invalid = true }

// The static and moving bands use matching 3x2 cube nets. Spots use one
// square. Keep each band independent of camera position and draw order.
Shadow_Shelf :: struct { x, y, height, width: u32 }

shadow_rect :: proc(s: ^Shadow_Shelf, edge, side, cols, rows: u32) -> Shadow_Rect {
    w,h := side*cols,side*rows
    if s.x+w>edge { s.x=0; s.y+=s.height; s.height=0 }
    rect := Shadow_Rect{s.x,s.y,side}
    s.x+=w
    s.width=max(s.width,s.x)
    s.height=max(s.height,h)
    return rect
}

layout_shadows :: proc(edge,side: u32, moving: bool) -> bool {
    a := &shadow_atlas
    shelf: Shadow_Shelf
    for &p in a.lamps[:a.count] {
        if p.kind==3 {
            p.base.rect = shadow_rect(&shelf,edge,min(edge/4,side*4,512),2,1)
        }
    }
    for layer in 0..<2 {
        if layer==1 && !moving { break }
        tile := side if layer==0 else min(side,64)
        for kind in ([?]u32{2,1}) {
            for &p in a.lamps[:a.count] {
                if p.kind!=kind { continue }
                page := &p.base if layer==0 else &p.motion
                page.rect = shadow_rect(&shelf,edge,tile,3 if kind==2 else 1,2 if kind==2 else 1)
                if shelf.y+shelf.height>edge { return false }
            }
        }
    }
    a.detail_top = shelf.y+shelf.height
    a.detail_side = min(side*2,512)
    a.detail_cols = edge/(3*a.detail_side)
    a.detail_count = min(a.requested,a.detail_cols*((edge-a.detail_top)/(2*a.detail_side)))
    // Reserve every possible promotion once. Switching detail owners while
    // walking must never reallocate the backing or evict a base shadow.
    a.extent = {shelf.width,a.detail_top}
    if a.detail_count>0 {
        rows:=(a.detail_count+a.detail_cols-1)/a.detail_cols
        a.extent.x=max(shelf.width,min(a.detail_count,a.detail_cols)*3*a.detail_side)
        a.extent.y+=rows*2*a.detail_side
    }
    return true
}

shadow_kind :: proc(l: ^Scene_Light, i: u32) -> u32 {
    if !l.shadows { return 0 }
    if i==scene_lights.sun_index { return 3 }
    if l.range<=0 { return 0 }
    return 1 if l.cone>0.15 else 2
}

shadow_reset :: proc(eye: Vec, moving: bool) -> bool {
    a:=&shadow_atlas
    n:=scene_lights.count
    if !room_reserve(&a.lamps,n,~u32(0)) { return false }
    a.count=n
    a.ready=false
    a.requested=0
    a.mat_count=0
    a.resident,a.promoted,a.updated,a.pending=0,0,0,0
    a.job_count=0
    a.moving=moving
    a.sun_centre=eye
    faces:=u32(0)
    for &p,i in a.lamps[:n] {
        l:=&scene_lights.lights[i]
        p={id=l.room_index,kind=shadow_kind(l,u32(i)),pos=l.pos,axis=l.axis,reach=l.range,cone=l.cone}
        if p.kind==0 { continue }
        p.base.dirty=true
        p.motion.dirty=moving && p.kind!=3
        p.matrix_id=a.mat_count
        if p.kind==3 { a.mat_count+=2; faces+=2; continue }
        if p.kind==1 { a.mat_count+=1 }
        faces += 6 if p.kind==2 else 1
        a.requested+=1
    }
    a.detail_count=0
    if faces==0 { a.invalid=false; return true }
    // Prefer 128 px or better for the complete scene, then spend spare
    // area on detail. Grow only to the host's texture and residency offer.
    edge:=min(a.limit,2048)
    side:=min(edge/4,256)
    for side>=4 {
        if layout_shadows(edge,side,moving) {
            if a.detail_count>0 || a.requested==0 || side<=128 { break }
        }
        if side==128 && edge<a.limit && edge<4096 { edge*=2; continue }
        side/=2
    }
    if side<4 {
        // Try a larger backing only when the scene cannot fit at minimum detail.
        for edge<a.limit {
            edge*=2
            if layout_shadows(edge,4,moving) { side=4; break }
        }
        if side<4 {
            // A legal map must remain playable even on a host whose depth
            // offer cannot represent every light at the minimum PCF size.
            a.edge=0
            a.pending=a.requested
            a.mat_count,a.detail_count=0,0
            a.room_id,a.revision=room,session.revision
            a.invalid=false
            return true
        }
    }
    if !room_reserve(&a.owners,a.detail_count,~u32(0)) { return false }
    for &owner in a.owners[:a.detail_count] { owner=0 }
    // Matrices published to the light loop are only needed for spots and
    // cascades. The remaining matrices are private to caster submissions.
    jobs:=faces*(2 if moving else 1)+a.detail_count*6
    if !room_reserve(&a.jobs,jobs,~u32(0)) ||
       !room_reserve(&a.mats,a.mat_count+jobs,~u32(0)) { return false }
    a.edge=edge
    a.tick=view_clock
    a.room_id=room
    a.revision=session.revision
    a.invalid=false
    return true
}

shadow_rank :: proc(cam: ^draw.Camera) -> u32 {
    a:=&shadow_atlas
    _,_,forward:=scene_camera_basis(cam)
    n:=u32(0)
    for &p,i in a.lamps[:a.count] {
        if p.kind!=1 && p.kind!=2 { continue }
        delta:=p.pos-cam.pos
        dist:=max(0.1,length(delta))
        // A large light volume behind the eye may still cover the foreground.
        coverage:=clamp((dot(delta,forward)+p.reach)/dist,0.05,1)
        score:=coverage*p.reach/dist
        if p.detail.rect.side!=0 { score*=1.35 }
        scene_lights.ranks[n]={u32(i),score,0}
        n+=1
    }
    ranked:=scene_lights.ranks[:n]
    slice.sort_by(ranked,shadow_before)
    if !shadow_freeze || !a.ready {
        for &p in a.lamps[:a.count] { p.wanted=false }
        for r in ranked[:min(n,a.detail_count)] { a.lamps[r.idx].wanted=true }
    }
    dt:=min(1,f32(view_clock-a.tick)/45)
    a.tick=view_clock
    for &owner in a.owners[:a.detail_count] {
        if owner==0 { continue }
        p:=&a.lamps[owner-1]
        if p.wanted {
            if p.detail.valid { p.weight=min(1,p.weight+dt) }
        } else {
            p.weight=max(0,p.weight-dt)
            if p.weight==0 { p.detail={}; owner=0 }
        }
    }
    cursor:=u32(0)
    for r in ranked {
        p:=&a.lamps[r.idx]
        if !p.wanted || p.detail.rect.side!=0 { continue }
        for cursor<a.detail_count && a.owners[cursor]!=0 { cursor+=1 }
        if cursor==a.detail_count { break }
        a.owners[cursor]=r.idx+1
        side:=a.detail_side
        p.detail={rect={(cursor%a.detail_cols)*3*side,a.detail_top+cursor/a.detail_cols*2*side,side},dirty=true}
    }
    return n
}

// Right-handed Reverse-Z perspective matrix (near -> 1.0, far -> 0.0).
// Matches the engine's camera convention: up = cross(right, forward).
shadow_persp_rz :: proc(pos, right, up, forward: Vec, fov_x, fov_y, near, far: f32) -> [4][4]f32 {
    sx := 1.0 / max(fov_x, 0.001)
    sy := 1.0 / max(fov_y, 0.001)
    span := max(far - near, 0.001)
    a := -near / span
    b := (near * far) / span
    return {
        {right.x * sx, right.y * sx, right.z * sx, -dot(right, pos) * sx},
        {up.x * sy, up.y * sy, up.z * sy, -dot(up, pos) * sy},
        {forward.x * a, forward.y * a, forward.z * a, -dot(forward, pos) * a + b},
        {forward.x, forward.y, forward.z, -dot(forward, pos)},
    }
}

// Right-handed Reverse-Z orthographic matrix (d in [-half_z, +half_z] -> [1.0, 0.0]).
shadow_ortho_rz :: proc(pos, right, up, forward: Vec, half_xy, half_z: f32) -> [4][4]f32 {
    s := 1.0 / max(half_xy, 0.001)
    sz := -0.5 / max(half_z, 0.001)
    return {
        {right.x * s, right.y * s, right.z * s, -dot(right, pos) * s},
        {up.x * s, up.y * s, up.z * s, -dot(up, pos) * s},
        {forward.x * sz, forward.y * sz, forward.z * sz, -dot(forward, pos) * sz + 0.5},
        {0, 0, 0, 1},
    }
}

@(private)
shadow_frustum_planes :: proc(pos, right, up, forward: Vec, fov_x, fov_y, near, far: f32, ortho: bool) -> (planes: [6]Clip_Plane) {
    for axis, i in ([2]Vec{right, up}) {
        half := fov_x if i == 0 else fov_y
        for sign, j in ([2]f32{1, -1}) {
            n := axis * sign
            if !ortho { n += forward * half }
            planes[2 * i + j] = clip_plane(n, (half if ortho else 0) - dot(n, pos))
        }
    }
    if ortho {
        planes[4] = clip_plane(forward, half_z_near(near) - dot(forward, pos))
        planes[5] = clip_plane(-forward, far + dot(forward, pos))
    } else {
        planes[4] = clip_plane(forward, -near - dot(forward, pos))
        planes[5] = clip_plane(-forward, far + dot(forward, pos))
    }
    return
}

@(private)
half_z_near :: proc(v: f32) -> f32 { return -v }

// 6 cube-face bases matching lighting.bento sampleCubeShadow bit-for-bit.
// Every face satisfies up == cross(right, forward) so CCW back-face culling stays intact.
CUBE_FWD := [6]Vec{
    { 1,  0,  0}, {-1,  0,  0},
    { 0,  1,  0}, { 0, -1,  0},
    { 0,  0,  1}, { 0,  0, -1},
}
CUBE_RIGHT := [6]Vec{
    { 0,  0,  1}, { 0,  0, -1},
    { 1,  0,  0}, { 1,  0,  0},
    {-1,  0,  0}, { 1,  0,  0},
}
CUBE_UP := [6]Vec{
    { 0,  1,  0}, { 0,  1,  0},
    { 0,  0,  1}, { 0,  0, -1},
    { 0,  1,  0}, { 0,  1,  0},
}

// Emit or count shadow-casting draws across one shadow job's frustum.
@(private)
shadow_job_draws :: proc(r: draw.Ring, v: ^Room_View, job: ^Shadow_Job, block: ^draw.GPU_Range,
                         state: ^draw.GPU_State, count_only: bool) -> (count: u32, payload_bytes: u64, inst_count: u32, ok: bool) {
    sun:=shadow_atlas.lamps[job.light_index].kind==3
    if job.layer==.Motion || sun {
        s:=&shadow_atlas.stream
        if count_only && !shadow_select(s,job,sun) { return }
        for first:=job.first; first<job.end; {
            c:=s.casters[s.indices[first]]
            last:=first+1
            for last<job.end && last-first<max_batch {
                next:=s.casters[s.indices[last]]
                if next.mesh!=c.mesh || next.tex!=c.tex || next.finish!=c.finish { break }
                last+=1
            }
            n:=last-first
            count+=1
            inst_count+=n
            payload_bytes+=1024+INSTANCE_BYTES+u64(n)*4
            if !count_only {
                vp:=job.viewport
                if draw.gpu_view(r,viewport=&vp,scissor=&vp,state=state)!=.None { return }
                args:=[4]f32{f32(job.mat_index*4),f32(c.finish),0,f32(first+1)}
                if draw.mesh_program(r,cfg.SHADOW_CAST_PROGRAM,{SHADOW_IDS,SHADOW_ROWS},args,repeat=n,block=block)!=.None { return }
                opts:=draw.Options{.Linear,.Repeat} if c.finish!=0 else draw.Options{}
                identity:=draw.instance({})
                if draw.encoded_instances(r,c.mesh,mem.ptr_to_bytes(&identity),c.tex,opts,1)!=.None { return }
            }
            first=last
        }
        if count_only && group_shadow(job,sun) {
            b:=&group_set.shadows
            reach:=f32(0) if sun else job.light_range
            if !group_view(b,job.planes,{},job.light_pos,reach,shadow_atlas.mats[job.mat_index][:]) {return}
            job.group_slot=b.used
            tile:=job.viewport
            w,h:=f32(shadow_atlas.extent.x),f32(shadow_atlas.extent.y)
            sx,sy:=f32(tile[2])/w,f32(tile[3])/h
            b.views[b.used-1][13]={sx,sy,2*f32(tile[0])/w+sx-1,1-2*f32(tile[1])/h-sy}
        }
        if job.group_slot!=0 && count_only {
            // Every face reserves worst-case instances. All faces share one draw.
            inst_count+=group_set.count
            payload_bytes+=256+u64(group_set.count)*4
            if job.group_slot==1 {count+=1; payload_bytes+=1024+INSTANCE_BYTES}
        }
        if !sun { ok=true; return }
    }
    for &m,index in v.meshes {
        if shadow_skip(&m) || shadow_movable(&m) { continue }
        id, tex, finish: u32
        rows: []u8
        it:=draw.instance({})
        id = archive.mesh_id(index + 1)
        if m.finish != 0 { tex, finish = m.tex, m.finish }
        if m.repeated.count > 0 {
            rows = sun_rows(v, index, &job.planes)
            if len(rows) == 0 { continue }
        } else {
            if m.prototype != 0 { id = archive.mesh_id(int(m.prototype)) }
            else if m.n == 0 { continue }
            if m.field != 0 && m.sweep == 0 && index < len(v.selection) {
                b := v.selection[index].strip
                if !inside_planes(&job.planes, b.centre, b.half) { continue }
            }
            if !entity_instance(v, &m, &it) { continue }
            if m.prototype != 0 { it.pos += m.translation }
            source := int(m.prototype) - 1 if m.prototype != 0 else index
            if !optics_intersects(v, source, it, &job.planes) { continue }
        }
        count += 1
        n_inst := u32(len(rows) / INSTANCE_BYTES) if len(rows) > 0 else u32(1)
        inst_count += n_inst
        // Each shadow draw emits 3 commands (gpu_view + mesh_program + draw_instances);
        // account for both raw TX payload and the 256-byte decoded reserve per command.
        payload_bytes += u64(len(rows) if len(rows) > 0 else INSTANCE_BYTES) + 1024
        if count_only { continue }
        vp := job.viewport
        if draw.gpu_view(r, viewport = &vp, scissor = &vp, state = state) != .None { return }
        if draw.mesh_program(r, cfg.SHADOW_CAST_PROGRAM, args = {f32(job.mat_index * 4), f32(finish), 0, 0}, block = block) != .None { return }
        opts := draw.Options{.Linear, .Repeat} if finish != 0 else draw.Options{}
        if len(rows) > 0 {
            if draw.encoded_instances(r, id, rows, tex, opts, 1) != .None { return }
        } else {
            batch, valid := draw.begin(r, id, 1, tex, opts, 1)
            if !valid { return }
            draw.push(&batch, it)
            if draw.finish(&batch) != .None { return }
        }
    }
    ok = true
    return
}

// A retained depth attachment can be loaded without discarding the other
// lights. Clear a reused rectangle with one reverse-Z far-plane triangle.
clear_shadow_rect :: proc(r: draw.Ring, rect: Shadow_Rect, kind: u32, block: ^draw.GPU_Range) -> bool {
    vp:=[4]u32{rect.x,rect.y,rect.side,rect.side}
    if kind==2 { vp[2]*=3; vp[3]*=2 }
    if kind==3 { vp[2]*=2 }
    state:=draw.gpu_state()
    state.format=.D32
    state.compare=.Always
    state.depth_write=true
    state.color_mask=0
    state.clear_depth=0
    if draw.gpu_view(r,viewport=&vp,scissor=&vp,state=&state)!=.None { return false }
    if draw.mesh_program(r,cfg.SHADOW_CAST_PROGRAM,args={0,0,1,0},block=block)!=.None { return false }
    batch,ok:=draw.begin(r,archive.game_mesh(.Shadow_Clear),1,0,{},1)
    if !ok { return false }
    draw.push(&batch,draw.instance({}))
    return draw.finish(&batch)==.None
}

shadow_page :: proc(p:^Shadow_Lamp, layer:Shadow_Layer) -> ^Shadow_Page {
    switch layer {
    case .Base: return &p.base
    case .Detail: return &p.detail
    case .Motion: return &p.motion
    }
    return nil
}

shadow_projection :: proc(idx:u32, layer:Shadow_Layer) {
    a:=&shadow_atlas
    p:=&a.lamps[idx]
    rect:=shadow_page(p,layer).rect
    if rect.side==0 { return }
    faces:=6 if p.kind==2 else (2 if p.kind==3 else 1)
    for f in 0..<faces {
        mi:=a.mat_count+a.job_count
        tile:=rect.side
        tx:=rect.x+u32(f%3)*tile
        ty:=rect.y+u32(f/3)*tile
        pos:=p.pos
        near:=CUBE_SHADOW_NEAR
        far:=max(p.reach,near+0.08)
        fwd,right,up:Vec
        half:=f32(1)
        if p.kind==2 {
            fwd,right,up=CUBE_FWD[f],CUBE_RIGHT[f],CUBE_UP[f]
        } else {
            fwd=normal(-p.axis)
            ref:=Vec{0,1,0}
            if abs(fwd.y)>0.98 { ref={1,0,0} }
            right=normal(linalg.cross(fwd,ref))
            up=linalg.cross(right,fwd)
            c:=clamp(p.cone,0.15,0.999)
            half=math.sqrt(max(0.0001,1-c*c))/c
        }
        if p.kind==3 {
            half=24 if f==0 else 96
            step:=2*half/f32(tile)
            x:=math.floor(dot(a.sun_centre,right)/step+0.5)*step
            y:=math.floor(dot(a.sun_centre,up)/step+0.5)*step
            pos=right*x+up*y+fwd*dot(a.sun_centre,fwd)
            near,far=-160,160
            a.mats[mi]=shadow_ortho_rz(pos,right,up,fwd,half,far)
        } else {
            a.mats[mi]=shadow_persp_rz(pos,right,up,fwd,half,half,near,far)
        }

        planes:=shadow_frustum_planes(pos,right,up,fwd,half,half,near,far,p.kind==3)
        a.jobs[a.job_count]={{tx,ty,tile,tile},mi,planes,pos,far,idx,layer,0,0,0}
        a.job_count+=1
    }
}

// Refresh policy is expressed in depth samples. Ring and lease limits are
// checked separately so an entire cube commits or stays resident unchanged.
Shadow_Stats :: struct {
    pixels: u64,
    oldest, capacity, oversize, commands, motion: u32,
}
shadow_period := f32(4)
shadow_area :: proc(p:^Shadow_Lamp) -> u64 {
    side:=u64(p.motion.rect.side)
    return side*side*(6 if p.kind==2 else 1)
}

shadow_motion_order :: proc(n:u32) -> u64 {
    a:=&shadow_atlas
    total:u64
    ranks:=scene_lights.ranks[:n]
    for &r in ranks {
        p:=&a.lamps[r.idx]
        if !p.motion.dirty || !p.base.valid || p.motion.rect.side==0 {continue}
        total+=shadow_area(p)
        p.motion.wait_frames=min(p.motion.wait_frames+1,0x00ff_ffff)
        a.stats.oldest=max(a.stats.oldest,p.motion.wait_frames)
        // Age dominates. Projected coverage breaks ties within a cohort.
        r.age=p.motion.wait_frames
    }
    slice.sort_by(ranks,proc(x,y:Shadow_Rank) -> bool {
        return x.age>y.age if x.age!=y.age else shadow_before(x,y)
    })
    period:=u64(max(1,shadow_period))
    return (total+period-1)/period
}

Shadow_Queue :: struct {
    motion_target:u64,
    cmds,instances,batches:u32,
    bytes:u64,
}

// Reserve a complete light at a time. Failed reservations leave its old
// page intact and queued. Never publish a partly rendered cube.
queue_shadow :: proc(q:^Shadow_Queue,r:draw.Ring,v:^Room_View,idx:u32,layer:Shadow_Layer) -> bool {
    a:=&shadow_atlas
    p:=&a.lamps[idx]
    page:=shadow_page(p,layer)
    if !page.dirty || page.rect.side==0 { return true }
    if layer==.Motion && a.stats.pixels>=q.motion_target {
        a.pending+=1
        return true
    }
    prior:=a.stream.used
    prior_groups:=group_set.shadows.used
    start:=a.job_count
    shadow_projection(idx,layer)
    draws,instances:=u32(0),u32(0)
    bytes:=u64(0)
    for j in start..<a.job_count {
        n,b,k,ok:=shadow_job_draws(r,v,&a.jobs[j],nil,nil,true)
        if !ok { return false }
        draws+=n
        instances+=k
        bytes+=b
    }
    if draws==0 && prior_groups==group_set.shadows.used && layer==.Motion {
        page.valid=false
        page.wait_frames=0
        page.dirty=false
        a.stream.used=prior
        a.job_count=start
        return true
    }
    if a.ready { draws+=1; instances+=1; bytes+=1024+INSTANCE_BYTES }
    slots:=u64(group_set.shadows.used)*u64(group_set.count)
    if draws*3>q.cmds || bytes>q.bytes || instances>q.instances ||
       slots>u64(max_batch) || (slots+64)*4>u64(scene_storage_limit) {
        a.stream.used=prior
        a.job_count=start
        if instances>q.instances {a.stats.capacity+=1}
        if bytes>q.bytes {a.stats.oversize+=1}
        if draws*3>q.cmds {a.stats.commands+=1}
        group_set.shadows.used=prior_groups
        a.pending+=1
        return true
    }
    if p.kind!=2 {
        for f in start..<a.job_count { a.mats[p.matrix_id+(f-start)]=a.mats[a.mat_count+f] }
    }
    q.cmds-=draws*3
    q.instances-=instances
    q.bytes-=bytes
    q.batches+=draws
    if layer==.Motion {
        a.stats.pixels+=shadow_area(p)
        a.stats.motion+=1
        page.wait_frames=0
        p.motion_faces=0
        for j in start..<a.job_count {
            if a.jobs[j].group_slot!=0 || a.jobs[j].first!=a.jobs[j].end { p.motion_faces|=1<<(j-start) }
        }
    }
    page.valid=true
    page.updated=true
    page.dirty=false
    a.updated+=1
    return true
}

shadow_publish :: proc() {
    a:=&shadow_atlas
    a.resident,a.promoted=0,0
    for &p,i in a.lamps[:a.count] {
        if !p.base.valid { continue }
        l:=&scene_lights.lights[i]
        l.shadow_kind=u8(p.kind)
        l.shadow_slot=p.matrix_id
        t:=p.base.rect
        l.tile_x,l.tile_y=u16(t.x),u16(t.y)
        l.tile_w,l.tile_h=u16(t.side),u16(t.side)
        l.bias_scale=48/f32(t.side) if p.kind==3 else 1.65
        if p.kind==3 { continue }
        a.resident+=1
        if p.detail.valid && p.weight>0 { a.promoted+=1 }
    }
}

render_shadow_atlas :: proc(r: draw.Ring, v: ^Room_View, cam: ^draw.Camera) -> bool {
    a:=&shadow_atlas
    if !lens.shadows || a.limit<32 || scene_lights.count==0 {
        a.promoted,a.updated,a.pending=0,0,0
        a.ready=false
        a.count,a.mat_count,a.requested,a.resident=0,0,0,0
        return true
    }
    moving:=len(v.actors)>0 || optics_count>0 || optics_recording
    reset:=a.invalid || a.count!=scene_lights.count || a.room_id!=room || a.revision!=session.revision || (moving && !a.moving)
    if !reset {
        for &p,i in a.lamps[:a.count] {
            l:=&scene_lights.lights[i]
            if p.id!=l.room_index || p.kind!=shadow_kind(l,u32(i)) { reset=true; break }
            for page in ([?]^Shadow_Page{&p.base,&p.motion,&p.detail}) { page.updated=false }
            if p.pos!=l.pos || p.axis!=l.axis || p.reach!=l.range || p.cone!=l.cone {
                p.pos,p.axis,p.reach,p.cone=l.pos,l.axis,l.range,l.cone
                p.base.dirty,p.motion.dirty,p.detail.dirty=true,true,true
            }
        }
    }
    if reset && !shadow_reset(cam.pos,moving) { return false }
    if a.edge==0 || (a.requested==0 && a.mat_count==0) { return true }
    group_set.shadows.used=0
    if !collect_shadow_instances(&a.stream,v) { return false }
    a.updated,a.pending,a.job_count=0,0,0
    a.stats={}
    n:=shadow_rank(cam)
    space,sent:=draw.tail(r)
    q:=Shadow_Queue{
        cmds=(assets.commands-sent)/2 if assets.commands>sent+256 else 0,
        bytes=u64(len(space))/2,instances=instances_left(r)/2,
    }
    last_sight_valid=false
    sun:=scene_lights.sun_index
    if sun<a.count && a.lamps[sun].kind==3 {
        p:=&a.lamps[sun]
        if !shadow_freeze && length(cam.pos-a.sun_centre)>8 {
            for k in 0..<3 { a.sun_centre[k]=math.floor(cam.pos[k]/8+0.5)*8 }
            p.base.dirty=true
        }
        if !queue_shadow(&q,r,v,sun,.Base) { return false }
    }
    for layer in ([?]Shadow_Layer{.Base,.Motion,.Detail}) {
        if layer==.Motion {q.motion_target=shadow_motion_order(n)}
        if layer==.Detail {
            // Restore the original camera priority for static detail.
            slice.sort_by(scene_lights.ranks[:n],shadow_before)
        }
        for rank in scene_lights.ranks[:n] {
            p:=&a.lamps[rank.idx]
            if layer!=.Base && !p.base.valid { continue }
            if !queue_shadow(&q,r,v,rank.idx,layer) { return false }
        }
    }
    if !group_dispatch(r,&group_set.shadows,1) {return false}
    if !upload_shadow_instances(r,&a.stream) { return false }
    if a.job_count==0 { shadow_publish(); return true }
    mat_bytes:=(a.mat_count+a.job_count)*64
    if mat_bytes>a.mat_buf_bytes {
        if a.mat_buf_bytes!=0 && draw.storage(r,SHADOW_MAT_BUF_ID,0)!=.None { return false }
        a.mat_buf_bytes=mat_bytes
    }
    if draw.storage(r,SHADOW_MAT_BUF_ID,a.mat_buf_bytes,data=mem.slice_to_bytes(a.mats[:a.mat_count+a.job_count]))!=.None { return false }
    block:=draw.GPU_Range{SHADOW_MAT_BUF_ID,0,mat_bytes}
    state:=draw.gpu_state()
    state.format=.D32
    state.compare=.Greater_Equal
    state.depth_write=true
    state.color_mask=0
    state.clear_depth=0
    state.depth_bias=-2
    state.depth_bias_slope=-16
    if a.image_extent!={} && a.image_extent!=a.extent {
        if draw.release_image(r,SHADOW_ATLAS_ID)!=.None { return false }
    }
    a.image_extent=a.extent
    if draw.mesh_target(r,{SHADOW_ATLAS_ID,a.extent.x,a.extent.y,.Depth_Only,1},q.batches,retain=.D32,
                        load=.Load if a.ready else .Clear)!=.None { return false }
    drawn:=u32(0)
    for &job,i in a.jobs[:a.job_count] {
        if a.ready && (i==0 || a.jobs[i-1].light_index!=job.light_index || a.jobs[i-1].layer!=job.layer) {
            p:=&a.lamps[job.light_index]
            if !clear_shadow_rect(r,shadow_page(p,job.layer).rect,p.kind,&block) { return false }
            drawn+=1
        }
        batches,_,_,ok:=shadow_job_draws(r,v,&job,&block,&state,false)
        if !ok { return false }
        drawn+=batches
    }
    // Submit after every page clear. The shader confines fragments to their
    // original face even when a triangle crosses a cube-map seam.
    if group_set.shadows.used>0 {
        vp:=[4]u32{0,0,a.extent.x,a.extent.y}
        if draw.gpu_view(r,viewport=&vp,scissor=&vp,state=&state)!=.None {return false}
        total:=group_set.count*group_set.shadows.used
        ids:=draw.GPU_Range{resource(.Root_Lists,1),0,(total+64)*4}
        args:=[4]f32{f32(group_set.count),0,0,-1}
        if draw.mesh_program(r,cfg.SHADOW_CAST_PROGRAM,{resource(.Root_Views,1),GROUP_ROWS},args,repeat=total|draw.GPU_INDIRECT,block=&ids)!=.None {return false}
        identity:=draw.instance({})
        if draw.encoded_instances(r,group_set.mesh,mem.ptr_to_bytes(&identity),0,{},1)!=.None {return false}
        drawn+=1
    }
    if drawn!=q.batches { return false }
    a.ready=true
    shadow_publish()
    return true
}
