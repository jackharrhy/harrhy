package simulation

import cfg "direct:cart/config"

import "core:math"
import "core:math/linalg"
import "core:mem"
import "computer:draw"
import "engine:archive"
import "engine:irradiance"

// Orthographic sunlight in metres. Cloud coordinates stay in world space
// while the cached caster depth follows the viewer in 128 metre steps.
SUN_IMAGE :: 1+u32(archive.Resource.Sun)
CLOUD_IMAGE :: 1+u32(archive.Resource.Cloud)
sun_block := draw.GPU_Range{1+u32(archive.Resource.Sun_Block),0,0}
sun_images: [2]u32
Sun_Key :: struct {
    centre, axis: Vec,
    edge: u32,
    room_id: int,
}
sun_cache: Sun_Key

sun_program :: proc(r: draw.Ring, program: u32, args: [4]f32) -> bool {
    if sun_images[1] == 0 { return draw.mesh_program(r,program,args=args,block=&sun_block) == .None }
    id := draw.sampled(program, {}, {.Min_Linear,.Mag_Linear,.Repeat_U,.Repeat_V})
    return draw.mesh_program(r,id,sun_images,args,block=&sun_block) == .None
}

sun_caster :: proc(m: ^Mesh) -> bool {
    return m.repeated.count > 0 || (m.field != 0 && m.sweep == 0 && m.n > 0)
}

casters_changed :: proc(old,next:^Room_View, changes:^Changes) -> bool {
    for &m,i in next.meshes {
        prior := i<len(old.meshes) && sun_caster(&old.meshes[i])
        if prior != sun_caster(&m) { return true }
        if !prior { continue }
        prev := &old.meshes[i]
        if next.dirty[i] != 0 || prev.repeated.count != m.repeated.count { return true }
        bytes := m.repeated.count*INSTANCE_BYTES
        if bytes != 0 && !borrowed(changes,m.repeated.data,prev.repeated.data,bytes) &&
           !same_packet(m.repeated.data,prev.repeated.data,bytes) { return true }
    }
    for i in len(next.meshes)..<len(old.meshes) {
        if sun_caster(&old.meshes[i]) { return true }
    }
    return false
}

// Reuse the instance scratch, then repopulate it for the camera.
sun_rows :: proc(v:^Room_View, i:int, planes:^[6]Clip_Plane) -> []u8 {
    m := &v.meshes[i]
    rows := m.repeated.data[:m.repeated.count*INSTANCE_BYTES]
    if i >= len(v.selection) { return rows }
    part := &v.selection[i]
    if len(part.blocks) == 0 || len(part.visible)<len(rows) { return rows }
    n := 0
    for &b,j in part.blocks {
        if !inside_planes(planes,b.centre,b.half) { continue }
        start := j*VIS_GROUP*INSTANCE_BYTES
        n += copy(part.visible[n:],rows[start:min(len(rows),start+VIS_GROUP*INSTANCE_BYTES)])
    }
    part.visible_bytes = n
    return part.visible[:n]
}

sun_view :: proc(r:draw.Ring, v:^Room_View, eye:Vec) -> bool {
    sun_images = {}
    axis := sky_direction()^
    right := normal(linalg.cross(Vec{0,1,0},axis))
    up := linalg.cross(axis,right)
    centre: Vec
    for x,i in eye {
        // Keep a dead band at cell boundaries so a small movement cannot
        // repeatedly evict the same shadow view.
        centre[i] = sun_cache.centre[i]
        if abs(x-centre[i]) > 80 { centre[i] = math.floor(x/128+0.5)*128 }
    }
    key := Sun_Key{centre,axis,projection_edge,int(room)}
    enabled := lens.shadows && projection_edge >= 256 && axis.y > 0 && len(v.land) > 0
    // One repeat every 512 seconds with integer drift on both axes.
    phase := f32(view_clock%153600)/153600
    sun := sky_colour()
    data := [5][4]f32{
        {right.x,right.y,right.z,phase+0.25},
        {up.x,up.y,up.z,phase*2+0.5},
        {axis.x,axis.y,axis.z,enabled ? 1 : 0},
        {centre.x,centre.y,centre.z,0},
        {f32(sun&255)/255,f32((sun>>8)&255)/255,f32((sun>>16)&255)/255,f32(sun>>24)/255},
    }
    if !publish_lights(r,v,eye,data) { return false }
    if !enabled { return true }
    if key != sun_cache {
        batches: u32
        planes: [6]Clip_Plane
        for row,j in ([3]Vec{right,up,axis}) {
            half := f32(256) if j<2 else f32(1024)
            planes[2*j] = clip_plane(row,half-dot(row,centre))
            planes[2*j+1] = clip_plane(-row,half+dot(row,centre))
        }
        last_sight_valid = false
        for &m,i in v.meshes {
            if !sun_caster(&m) { continue }
            if m.repeated.count > 0 && len(sun_rows(v,i,&planes)) == 0 { continue }
            batches += 1
        }
        if batches == 0 { return true }
        edge := min(projection_edge,512)
        if sun_cache.edge == 0 && draw.dispatch(r,cfg.CLOUD_PROGRAM,CLOUD_IMAGE,edge,edge) != .None { return false }
        clear := [4]f32{1,1,1,1}
        if draw.mesh_target(r,{SUN_IMAGE,key.edge,key.edge,.RGBA8,1},batches,clear=&clear) != .None { return false }
        for &m,i in v.meshes {
            if !sun_caster(&m) { continue }
            rows := m.repeated.data[:m.repeated.count*INSTANCE_BYTES]
            if m.repeated.count > 0 && i < len(v.selection) && len(v.selection[i].blocks)>0 && len(v.selection[i].visible)>=len(rows) {
                rows = v.selection[i].visible[:v.selection[i].visible_bytes]
                if len(rows) == 0 { continue }
            }
            id := archive.mesh_id(i+1)
            if m.prototype != 0 { id = archive.mesh_id(int(m.prototype)) }
            if draw.mesh_program(r,cfg.CAST_PROGRAM,block=&sun_block) != .None { return false }
            if m.repeated.count > 0 {
                if draw.encoded_instances(r,id,rows,0,{},1) != .None { return false }
            } else {
                batch,ok := draw.begin(r,id,1,0,{},1)
                if !ok { return false }
                draw.push(&batch,draw.instance(m.translation))
                if draw.finish(&batch) != .None { return false }
            }
        }
        sun_cache = key
    }
    sun_images = {SUN_IMAGE,CLOUD_IMAGE}
    return true
}

// The first five rows remain the directional shadow transform. Equipment
// shares the eye and three room ambient colours, followed by one record
// per explicit finish mesh. Storage belongs to the room arena.
Light_Row :: [4]f32
light_rows: []Light_Row
Mesh_Light :: struct {
    row: u32,
    at: Vec,
    sample: [3]Light_Row,
}

light_rgb :: proc(rgb: irradiance.Point) -> Light_Row {
    return {f32(rgb.x),f32(rgb.y),f32(rgb.z),0}
}

publish_lights :: proc(r: draw.Ring, v: ^Room_View, eye: Vec, sky: [5]Light_Row) -> bool {
    packet := live_room.lighting
    use_gpu_probes := scene_lights.count > 0
    count := u32(11)
    if len(packet)>0 && !use_gpu_probes {
        for &m in v.meshes {
            if m.finish!=0 && !is_decal(m.owner) { count+=3 }
        }
    }
    if !room_reserve(&light_rows,count,0x7fffffff/size_of(Light_Row)) { return false }
    rows := light_rows[:count]
    for row,i in sky { rows[i] = row }
    rows[5] = {eye.x,eye.y,eye.z,0}
    rows[6],rows[7],rows[8] = {},{},{}
    rows[9],rows[10] = cfg.room_fog[room][0],cfg.room_fog[room][1]
    if len(packet)>0 {
        scene := irradiance.view(packet)
        for c,i in scene.ambient { rows[6+i]=light_rgb(c) }
    }
    if use_gpu_probes {
        // Actors and props sample feIrradianceVol (texture_3d Ambient Cube) + Forward+ GPU lights directly.
        for &m in v.meshes {
            if m.finish == 0 || is_decal(m.owner) { continue }
            slot := m.owner & 65535
            m.lighting.row = 11 if (slot >= 2 && slot - 2 < u32(len(v.actors))) else 0
        }
    } else if count>11 {
        scene := irradiance.view(packet)
        index := u32(11)
        for &m in v.meshes {
            if m.finish==0 || is_decal(m.owner) { continue }
            slot := m.owner&65535
            if slot<2 || slot-2>=u32(len(v.actors)) {
                m.lighting.row = 0
                continue
            }
            p := m.translation
            a := actor_at(v.actors[slot-2])
            p = (a.lo+a.hi)*0.5+a.offset
            cache := &m.lighting
            if cache.row==0 || cache.at!=p {
                q := irradiance.probe(scene,irradiance.Point(p))
                cache.at = p
                cache.sample = {light_rgb(q.axis),light_rgb(q.key),light_rgb(q.fill)}
            }
            cache.row = index
            copy(rows[index:index+3],cache.sample[:])
            for &s in workspace.buses[:workspace.bus_count] {
                if s.light=={} { continue }
                delta:=s.emitter-p
                d2:=dot(delta,delta)
                if delta.y>0 && d2<WORK_REACH_SQ {
                    rows[index+2].xyz+=s.light*(work_flux(d2)*delta.y/sqrt(d2))
                }
            }
            index+=3
        }
    }
    bytes := mem.slice_to_bytes(rows)
    // The device requires an explicit release before changing a buffer allocation.
    if sun_block.bytes!=0 && sun_block.bytes!=u32(len(bytes)) {
        if draw.storage(r,sun_block.id,0)!=.None { return false }
    }
    sun_block.bytes=u32(len(bytes))
    return draw.storage(r,sun_block.id,sun_block.bytes,data=bytes)==.None
}
