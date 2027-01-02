package simulation

import cfg "direct:cart/config"

import "core:math/linalg"
import "core:mem"
import "computer:draw"
import "computer:pins"
import "engine:archive"

OPTICS_CAM_BLOCK_ID :: 1+u32(archive.Resource.Camera_Block)
OPTICS_PROJ_BLOCK_ID :: 1+u32(archive.Resource.Projector_Block)

MAX_OPTICS_CAMERAS :: 16
MAX_OPTICS_PROJECTORS :: 24

Optics_Camera_Mode :: enum u8 { Depth, Color }

Optics_Camera :: struct {
    active: bool,
    ready: bool,
    dirty: bool,
    mode: Optics_Camera_Mode,
    pos, right, up, forward: Vec,
    fov_x, fov_y: f32, // half-width/height (ortho) or tan(half-angle) (persp)
    near, far: f32,
    ortho: bool,
    size: u32,
    tex_id: u32,
    period: u32,
    last_tick: u32,
}

Optics_Projector :: struct {
    active: bool,
    pos, right, up, forward: Vec,
    fov_x, fov_y: f32, // half-width/height (ortho) or tan(half-angle) (persp)
    near, far: f32,
    ortho: bool,
    tex_id: u32,
    depth_tex, resolution: u32,
    external:bool,
    intensity: f32,
}

Optics_Batch :: struct {
    mesh, tex: u32,
    rows: []u8,
    color_only: bool,
    local: Draw_Bounds,
    revision: u32,
}
optics_cameras: [MAX_OPTICS_CAMERAS]Optics_Camera
optics_projectors: [MAX_OPTICS_PROJECTORS]Optics_Projector
optics_batches: []Optics_Batch
optics_count: u32
optics_history: []u8
optics_recording, optics_ready: bool
optics_tick: u32

optics_proj_data: [MAX_OPTICS_PROJECTORS][6][4]f32

optics_camera_set :: proc(slot: int, cam: Optics_Camera) {
    if slot < 0 || slot >= MAX_OPTICS_CAMERAS { return }
    prev := optics_cameras[slot]
    next := cam
    next.forward = normal(next.forward)
    next.right = normal(next.right-next.forward*dot(next.right,next.forward))
    next.up = linalg.cross(next.right,next.forward)
    next.active = true
    next.dirty = true
    if next.tex_id == 0 { next.tex_id = resource(.Camera,u32(slot)) }
    if next.size == 0 { next.size = 128 }
    if !next.ortho { next.near = max(next.near,0.001) }
    if next.far <= next.near { next.far = next.near + 1.0 }
    if prev.active && prev.tex_id == next.tex_id && prev.size == next.size && prev.ready {
        next.ready = true
        next.last_tick = prev.last_tick
        next.dirty = prev.dirty || next.mode!=prev.mode || next.period==0
    }
    optics_cameras[slot] = next
}

optics_camera_clear :: proc(slot: int) {
    if slot < 0 || slot >= MAX_OPTICS_CAMERAS { return }
    optics_cameras[slot] = {}
}

optics_projector_set :: proc(slot: int, proj: Optics_Projector) {
    if slot < 0 || slot >= MAX_OPTICS_PROJECTORS { return }
    next := proj
    next.active = proj.tex_id != 0
    next.forward = normal(next.forward)
    next.right = normal(next.right-next.forward*dot(next.forward,next.right))
    next.up = normal(linalg.cross(next.forward,next.right))
    if dot(next.up,proj.up)<0 { next.up = -next.up }
    if !next.ortho { next.near = max(next.near,0.001) }
    if next.resolution == 0 { next.resolution = 512 }
    if next.far <= next.near { next.far = next.near + 1.0 }
    if next.intensity <= 0 { next.intensity = 1.0 }
    optics_projectors[slot] = next
}

optics_projector_clear :: proc(slot: int) {
    if slot < 0 || slot >= MAX_OPTICS_PROJECTORS { return }
    optics_projectors[slot] = {}
}

// The offscreen pass precedes game draws. Retain the last complete set of
// instance rows. Never keep a pointer into a previous command ring.
optics_remember :: proc(mesh,tex:u32, rows:[]u8, color_only:=false, local:=Draw_Bounds{}, revision:u32=0) -> bool {
    old := optics_batches
    if !room_reserve(&optics_batches,optics_count+1,0x7fffffff/size_of(Optics_Batch)) { return false }
    if len(old)!=len(optics_batches) { copy(optics_batches,old) }
    optics_batches[optics_count] = {mesh,tex,rows,color_only,local,revision}
    optics_count += 1
    return true
}

optics_save :: proc() -> bool {
    optics_ready = true
    total: u64
    for b in optics_batches[:optics_count] { total += u64(len(b.rows)) }
    if total>0x7fffffff || !room_reserve(&optics_history,u32(total),0x7fffffff) { return false }
    rest := optics_history
    for &b in optics_batches[:optics_count] {
        n := copy(rest,b.rows)
        b.rows = rest[:n]
        rest = rest[n:]
    }
    return true
}

optics_planes :: proc(c:^Optics_Camera) -> (planes:[6]Clip_Plane) {
    for axis,i in ([2]Vec{c.right,c.up}) {
        half := c.fov_x if i==0 else c.fov_y
        for sign,j in ([2]f32{1,-1}) {
            n := axis*sign
            if !c.ortho { n += c.forward*half }
            planes[2*i+j] = clip_plane(n,(half if c.ortho else 0)-dot(n,c.pos))
        }
    }
    planes[4] = clip_plane(c.forward,-c.near-dot(c.forward,c.pos))
    planes[5] = clip_plane(-c.forward,c.far+dot(c.forward,c.pos))
    return
}

// Share bounds between prototype instances and reset them with the room's
// visibility index. Deforming meshes must remain conservative.
mesh_local_bounds :: proc(v:^Room_View, index:int) -> Draw_Bounds {
    m := &v.meshes[index]
    if m.sweep!=0 || m.deltas!=0 || m.field!=0 || index>=len(v.selection) { return {} }
    b := &v.selection[index].strip
    if b.half==(Vec{}) {
        n := word_at(m.packet,4)
        if n==0 || 12+u64(n)*36>u64(m.n) { return {} }
        lo,hi := vec_at(m.packet,12),vec_at(m.packet,12)
        for j in 1..<n {
            p := vec_at(m.packet,12+36*j)
            for k in 0..<3 { lo[k]=min(lo[k],p[k]); hi[k]=max(hi[k],p[k]) }
        }
        b^ = {(lo+hi)*0.5,(hi-lo)*0.5+Vec{0.01,0.01,0.01}}
    }
    return b^
}

optics_intersects :: proc(v:^Room_View, index:int, it:draw.Instance, planes:^[6]Clip_Plane) -> bool {
    b := instance_box(mesh_local_bounds(v,index),it)
    return b.half=={} || inside_planes(planes,b.centre,b.half)
}

// Both passes visit the same transformed room geometry. Instance groups
// use the projector frustum, independent of what the player's eye sees.
optics_scene :: proc(r:draw.Ring,v:^Room_View,c:^Optics_Camera,program:u32,block:^draw.GPU_Range,slot:int,count_only:bool) -> (count:u32,ok:bool) {
    planes := optics_planes(c)
    last_sight_valid = false
    for index in 0..<len(v.meshes)+int(optics_count) {
        id,tex:u32
        color_only:=false
        rows: []u8
        it := draw.instance({})
        if index<len(v.meshes) {
            m := &v.meshes[index]
            if m.owner==PORTAL_MESH || is_sky(m.owner) || m.owner & WIRE_MESH!=0 { continue }
            if m.input!="" { continue } // A capture cannot sample its own presentation input.
            id,tex = archive.mesh_id(index+1),m.tex
            if m.repeated.count>0 {
                rows = sun_rows(v,index,&planes)
                if len(rows)==0 { continue }
            } else {
                if m.prototype!=0 { id = archive.mesh_id(int(m.prototype)) }
                else if m.n==0 { continue }
                if m.field!=0 && m.sweep==0 && index<len(v.selection) {
                    b := v.selection[index].strip
                    if !inside_planes(&planes,b.centre,b.half) { continue }
                }
                if !entity_instance(v,m,&it) { continue }
                if m.prototype!=0 { it.pos += m.translation }
                source := int(m.prototype)-1 if m.prototype!=0 else index
                if !optics_intersects(v,source,it,&planes) { continue }
            }
            if (!tile_texture(tex) && !sheet_texture(tex)) || !assets.resident[image_index(tex)][int(sheet_texture(tex))] { tex=0 }
        } else {
            b := optics_batches[index-len(v.meshes)]
            color_only=b.color_only
            if color_only && (program!=cfg.CAPTURE_PROGRAM || c.mode==.Depth) {continue}
            id,tex,rows = b.mesh,b.tex,b.rows
        }
        count += 1
        if count_only { continue }
        opts:draw.Options
        inputs:[2]u32
        args:[4]f32
        if program!=cfg.CAPTURE_PROGRAM {
            p := &optics_projectors[slot]
            tex,inputs.x,args.x = p.tex_id,p.depth_tex,f32(slot)
            opts = scene_options({.Linear,.Over,.Add})
            if p.external {opts+={.Input}}
        } else if color_only { opts={.Over} }
        else if c.mode==.Depth || tex==c.tex_id { tex=0 }
        else if index<len(v.meshes) && tex!=0 {
            args,opts=capture_surface(&v.meshes[index],tex,0)
        }
        if draw.mesh_program(r,program,inputs,args,block=block)!=.None { return }
        if len(rows)>0 {
            if draw.encoded_instances(r,id,rows,tex,opts,1)!=.None { return }
        } else {
            batch,valid := draw.begin(r,id,1,tex,opts,1)
            if !valid { return }
            draw.push(&batch,it)
            if draw.finish(&batch)!=.None { return }
        }
    }
    if group_set.count!=0 {
        count+=1
        if !count_only {
            if program==cfg.CAPTURE_PROGRAM {
                if !group_draw(r,0,u32(slot),group_set.mesh,program,{}, {1,0,0,-1}) {return}
            } else {
                p:=&optics_projectors[slot]
                opts:=scene_options({.Linear,.Over,.Add})
                if p.external {opts+={.Input}}
                if !group_draw(r,0,projection_slot[slot]+1,group_set.mesh,program,opts,{2,0,0,-1},p.tex_id,p.depth_tex) {return}
            }
        }
    }
    ok = true
    return
}

optics_build_view_proj :: proc(cam: ^Optics_Camera) -> [4][4]f32 {
    r := cam.right
    u := cam.up
    f := cam.forward
    p := cam.pos
    n := cam.near
    fa := cam.far
    inv_span := 1.0 / max(fa - n, 0.001)
    if cam.ortho {
        sx := 1.0 / max(cam.fov_x, 0.001)
        sy := 1.0 / max(cam.fov_y, 0.001)
        return {
            {r.x * sx, r.y * sx, r.z * sx, -dot(r, p) * sx},
            {u.x * sy, u.y * sy, u.z * sy, -dot(u, p) * sy},
            {f.x * inv_span, f.y * inv_span, f.z * inv_span, -(dot(f, p) + n) * inv_span},
            {0, 0, 0, 1},
        }
    }
    sx := 1.0 / max(cam.fov_x, 0.001)
    sy := 1.0 / max(cam.fov_y, 0.001)
    a := fa * inv_span
    b := -fa * n * inv_span
    return {
        {r.x * sx, r.y * sx, r.z * sx, -dot(r, p) * sx},
        {u.x * sy, u.y * sy, u.z * sy, -dot(u, p) * sy},
        {f.x * a, f.y * a, f.z * a, -dot(f, p) * a + b},
        {f.x, f.y, f.z, -dot(f, p)},
    }
}

// Offscreen Render_Camera pre-pass. Runs IN THE SAME FRAME as draw_room + game_draw
// thanks to per-mesh `drawn` tracking in the validator.
projection_slot: [MAX_OPTICS_PROJECTORS]u32
optics_camera_pass :: proc(r: draw.Ring, v: ^Room_View, main:^draw.Camera) -> bool {
    optics_tick += 1
    chosen := -1
    oldest := u32(0)
    for i in 0..<MAX_OPTICS_CAMERAS {
        c := &optics_cameras[i]
        if !c.active { continue }
        age := optics_tick - c.last_tick
        if c.dirty || (c.period > 0 && age >= c.period) {
            if chosen < 0 || age > oldest {
                chosen = i
                oldest = age
            }
        }
    }
    optics_recording = false
    // Stage all optical consumers before the first pass freezes bindings.
    capture_slot:=0
    if group_set.count!=0 {
        b:=&group_set.views
        b.used=0
        if main!=nil {
            vis:=sight(main,session.width/max(session.height,1))
            if !group_view(b,vis.camera,main.pos,{},0,nil) {return false}
        }
        if chosen>=0 {
            capture_slot=int(b.used)
            c:=&optics_cameras[chosen]
            data:=capture_params(c)
            if !group_view(b,optics_planes(c),{},{},0,data[:]) {return false}
        }
        for &p,i in optics_projectors {
            if !p.active || (optics_count==0 && !optics_ready) {continue}
            projection_slot[i]=b.used
            c:=projector_camera(&p)
            planes:=optics_planes(&c)
            depth:=capture_params(&c)
            projection:=projector_params(&p)
            if !group_view(b,planes,{},{},0,depth[:]) || !group_view(b,planes,{},{},0,projection[:]) {return false}
        }
        if !group_dispatch(r,b,0) {return false}
    }
    if chosen>=0 && !optics_capture(r,v,&optics_cameras[chosen],OPTICS_CAM_BLOCK_ID,capture_slot) { return false }
    for cam in optics_cameras { optics_recording ||= cam.active }
    for &p,i in optics_projectors {
        if !p.active { continue }
        optics_recording = true
        if optics_count==0 && !optics_ready { p.depth_tex=0; continue }
        p.depth_tex=resource(.Depth,u32(i))
        c := projector_camera(&p)
        if !optics_capture(r,v,&c,resource(.Projection,u32(i)),int(projection_slot[i])) { return false }
        p.active = c.ready
    }
    return true
}

projector_camera :: proc(p:^Optics_Projector) -> Optics_Camera {
    return {mode=.Depth,pos=p.pos,right=p.right,up=linalg.cross(p.right,p.forward),forward=p.forward,
            fov_x=p.fov_x,fov_y=p.fov_y,ortho=p.ortho,near=p.near,far=p.far,
            tex_id=p.depth_tex,size=p.resolution}
}

capture_params :: proc(cam:^Optics_Camera) -> [7][4]f32 {
    vp := optics_build_view_proj(cam)
    amb:Vec
    if cam.mode==.Color {amb=probe_ambient_at(cam.pos)}
    data := [7][4]f32{
        vp[0],
        vp[1],
        vp[2],
        vp[3],
        {cam.pos.x, cam.pos.y, cam.pos.z, amb.x},
        {cam.forward.x, cam.forward.y, cam.forward.z, amb.y},
        {cam.near, cam.far, cam.mode == .Color ? 1 : 0, amb.z},
    }
    return data
}

projector_params :: proc(p:^Optics_Projector) -> [6][4]f32 {
    return {
            {p.pos.x, p.pos.y, p.pos.z, 0},
            {p.right.x, p.right.y, p.right.z, 0},
            {p.up.x, p.up.y, p.up.z, 0},
            {p.forward.x, p.forward.y, p.forward.z, 0},
            {p.fov_x, p.fov_y, p.near, p.far},
            {p.intensity, p.ortho ? 1 : 0, dot(p.up,linalg.cross(p.right,p.forward)), p.external ? 1 : 0},
        }
}

optics_capture :: proc(r:draw.Ring,v:^Room_View,cam:^Optics_Camera,id:u32,slot:int) -> bool {
    block := draw.GPU_Range{id,0,112}

    data:=capture_params(cam)
    if draw.storage(r, id, 112, data = mem.slice_to_bytes(data[:])) != .None {
        return false
    }

    batches,ok := optics_scene(r,v,cam,cfg.CAPTURE_PROGRAM,&block,slot,true)
    if !ok || batches==0 { return ok }
    clear := [4]f32{1,1,1,1}
    if cam.mode==.Color { clear={0.32,0.43,0.53,1} }
    retain:draw.Retain_Depth = .D32 if cam.mode==.Depth else .None
    if draw.mesh_target(r,{cam.tex_id,cam.size,cam.size,.RGBA8,1},batches,retain=retain,clear=&clear)!=.None { return false }
    drawn,valid := optics_scene(r,v,cam,cfg.CAPTURE_PROGRAM,&block,slot,false)
    if !valid || drawn!=batches { return false }
    cam.dirty = false
    cam.ready = true
    cam.last_tick = optics_tick
    return true
}

// Forward additive/premultiplied Projector pass across ALL world geometry
// (brushes, walls, floors, arches, doors, props, terrain, cliffs, foliage) AND
// all registered dynamic 3D game meshes (vehicles, bots, footbags).
optics_projector_pass :: proc(r: draw.Ring, v: ^Room_View) -> bool {
    active_count := 0
    for i in 0..<MAX_OPTICS_PROJECTORS {
        p := &optics_projectors[i]
        if !p.active || p.depth_tex==0 || p.tex_id == 0 { continue }
        optics_proj_data[i] = projector_params(p)
        active_count += 1
    }
    if active_count == 0 { return true }

    total_bytes := u32(size_of(optics_proj_data))
    if draw.storage(r, OPTICS_PROJ_BLOCK_ID, total_bytes, data = mem.slice_to_bytes(optics_proj_data[:])) != .None {
        return false
    }

    proj_block := draw.GPU_Range{OPTICS_PROJ_BLOCK_ID, 0, total_bytes}
    for i in 0..<MAX_OPTICS_PROJECTORS {
        p := &optics_projectors[i]
        if !p.active || p.depth_tex==0 || p.tex_id == 0 { continue }

        c := projector_camera(p)
        _,ok := optics_scene(r,v,&c,draw.sampled(cfg.PROJECTOR_PROGRAM,{},{}),&proj_block,i,false)
        if !ok { return false }
    }
    return true
}

// A game supplies the rig in world coordinates. The display lease selects it.
// Capture excludes the desktop and precedes projection, breaking feedback.
Workspace_Lens :: struct { name:string, camera:Optics_Camera }
Workspace_Throw :: struct { name:string, emitter:Optics_Projector }
Workspace_Rig :: struct {
    project:string,
    sources:[]Workspace_Lens,
    sinks:[]Workspace_Throw,
    stream:string, // image received from the room's media stream
    speaker:string, // the spatial mix at the foot of the monitor
    // Capture and projection ports followed by the desktop scanout.
    // Only the first two groups are patchable inside the graph.
    cords:[]pins.Cord,
    mounts:[]Vec,
    inspect:proc(eye,ray:Vec,board:u32)->bool,
    prepare:proc(r:draw.Ring,screen:^Actor)->bool,
}
workspace_rig:Workspace_Rig
room_inputs:draw.Image_Input
rig_active:bool

bind_workspace_rig :: proc(screen:^Actor) -> bool {
    rig:=&workspace_rig
    enabled:=screen!=nil && rig.project!="" && rig.project==string(screen.name)
    if !enabled {
        if rig_active {
            for _,i in rig.sources {optics_camera_clear(i)}
            for _,i in rig.sinks {optics_projector_clear(i)}
            rig_active=false
        }
        return true
    }
    if len(rig.sources)>len(optics_cameras) || len(rig.sinks)>len(optics_projectors) ||
       len(rig.cords)!=len(rig.sources)+len(rig.sinks)+1 || len(rig.cords)!=len(rig.mounts) ||
       rig.prepare==nil {return false}
    for c,i in rig.cords {
        if c.pin!=(.Capture if i<len(rig.sources) else .Display if i==len(rig.cords)-1 else .Projection) {return false}
    }
    for s,i in rig.sources {
        if rig.cords[i].socket<0 {optics_camera_clear(i);continue}
        optics_camera_set(i,s.camera)
    }
    for s,i in rig.sinks {
        port:=rig.cords[len(rig.sources)+i].socket-len(rig.sources)
        if port<0 {optics_projector_clear(i);continue}
        p:=s.emitter
        p.tex_id,p.external=u32(room_inputs)+u32(port),true
        optics_projector_set(i,p)
    }
    rig_active=true
    return true
}

// Chart UVs address lightmaps. Monitors and probes must decode the same
// finish and mapping metadata instead of sampling them as diffuse UVs.
capture_surface :: proc(m:^Mesh,tex,face:u32) -> (args:[4]f32,opts:draw.Options) {
    args.x=f32(face)
    if sheet_texture(tex) || tile_texture(tex) {opts={.Linear,.Repeat}}
    if sheet_texture(tex) {
        args.y=f32(m.finish)
        if mapped(m) {args.y=max(1,args.y);args.z=1}
    }
    return
}
