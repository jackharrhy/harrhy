package simulation

import "core:math/linalg"
import "core:mem"
import "computer:draw"
import "engine:archive"

// Local bounds are optional. Unbounded geometry must never be rejected.
instance_box :: proc(local: Draw_Bounds, it: draw.Instance) -> Draw_Bounds {
    if local.half=={} { return {} }
    centre, half := local.centre*it.scale, linalg.abs(local.half*it.scale)
    if it.rot=={0,0,0,1} { return {it.pos+centre,half} }
    q := it.rot/max(1e-6,sqrt(linalg.dot(it.rot,it.rot)))
    rotate :: proc(v:Vec,q:[4]f32) -> Vec {
        t:=linalg.cross(q.xyz,v)*2
        return v+t*q.w+linalg.cross(q.xyz,t)
    }
    h:Vec
    for x,k in half {
        axis:Vec
        axis[k]=x
        h+=linalg.abs(rotate(axis,q))
    }
    return {it.pos+rotate(centre,q),h}
}

Shadow_Caster :: struct {
    mesh, tex, finish, revision: u32,
    box: Draw_Bounds,
}

Shadow_Stream :: struct {
    casters: []Shadow_Caster,
    rows: []draw.Instance,
    count, previous: u32,
    indices: []u32,
    used: u32,
    row_bytes, index_bytes: u32,
    first, end: u32,
}

// A move dirties both ends. In particular, leaving a light must retire
// its last silhouette even when no draw remains to overwrite that page.
shadow_touch :: proc(b:Draw_Bounds) {
    a:=&shadow_atlas
    for &p in a.lamps[:a.count] {
        if p.kind==3 { p.base.dirty=true; continue }
        if p.kind==0 || p.motion.dirty { continue }
        if b.half!={} {
            d:=linalg.abs(p.pos-b.centre)-b.half
            for &x in d { x=max(0,x) }
            if dot(d,d)>p.reach*p.reach { continue }
        }
        p.motion.dirty=true
    }
}

shadow_put :: proc(s:^Shadow_Stream,c:Shadow_Caster,it:draw.Instance) {
    i:=s.count
    s.count+=1
    moved:=i>=s.previous || s.rows[i]!=it
    if moved || s.casters[i]!=c {
        if i<s.previous { shadow_touch(s.casters[i].box) }
        shadow_touch(c.box)
        s.casters[i]=c
    }
    if moved {
        s.rows[i]=it
        s.first=min(s.first,i)
        s.end=i+1
    }
}

shadow_movable :: proc(m:^Mesh) -> bool {
    return (m.owner & 65535)>=2 && m.repeated.count==0 && m.field==0
}

shadow_skip :: proc(m:^Mesh) -> bool {
    return m.owner==PORTAL_MESH || is_sky(m.owner) || m.owner&WIRE_MESH!=0 || m.input!="" || is_decal(m.owner)
}

// Snapshot actual transforms once, including board parts and camera-only
// visitors. Comparing transient guest pointers would miss in-place edits.
collect_shadow_instances :: proc(s:^Shadow_Stream,v:^Room_View) -> bool {
    n:u32
    for &m in v.meshes { if shadow_movable(&m) && !shadow_skip(&m) { n+=1 } }
    for b in optics_batches[:optics_count] {
        if !b.color_only { n+=u32(len(b.rows)/INSTANCE_BYTES) }
    }
    old,rows:=s.casters,s.rows
    if !room_reserve(&s.casters,n,~u32(0)) || !room_reserve(&s.rows,n,~u32(0)) { return false }
    if len(old)!=len(s.casters) { copy(s.casters,old[:s.count]) }
    if len(rows)!=len(s.rows) { copy(s.rows,rows[:s.count]) }
    s.previous,s.count,s.used=s.count,0,0
    s.first,s.end=n,0
    for &m,i in v.meshes {
        if !shadow_movable(&m) || shadow_skip(&m) { continue }
        it:=draw.instance({})
        if !entity_instance(v,&m,&it) { continue }
        src:=i
        if m.prototype!=0 { src=int(m.prototype)-1; it.pos+=m.translation }
        else if m.n==0 { continue }
        c:=Shadow_Caster{mesh=archive.mesh_id(src+1),box=instance_box(mesh_local_bounds(v,src),it)}
        if m.finish!=0 { c.tex,c.finish=m.tex,m.finish }
        if c.box.half=={} || m.owner>>16!=0 { c.revision=moving_revision }
        shadow_put(s,c,it)
    }
    for b in optics_batches[:optics_count] {
        if b.color_only { continue }
        for i:=0; i<len(b.rows); i+=INSTANCE_BYTES {
            it:draw.Instance
            copy(mem.ptr_to_bytes(&it),b.rows[i:i+INSTANCE_BYTES])
            c:=Shadow_Caster{mesh=b.mesh,box=instance_box(b.local,it),revision=b.revision}
            // Legacy callers can submit procedurally deformed geometry
            // without providing a local box or a geometry revision.
            if b.local.half=={} { c.revision=view_clock }
            shadow_put(s,c,it)
        }
    }
    for i in s.count..<s.previous { shadow_touch(s.casters[i].box) }
    return true
}

shadow_select :: proc(s:^Shadow_Stream,job:^Shadow_Job,sun:bool) -> bool {
    job.first=s.used
    for &c,i in s.casters[:s.count] {
        b:=c.box
        if b.half!={} {
            if !sun {
                d:=linalg.abs(job.light_pos-b.centre)-b.half
                for &x in d { x=max(0,x) }
                if dot(d,d)>job.light_range*job.light_range { continue }
            }
            if !inside_planes(&job.planes,b.centre,b.half) { continue }
        }
        if s.used==u32(len(s.indices)) {
            old:=s.indices
            if !room_reserve(&s.indices,s.used+1,0x7fffffff/4) { return false }
            copy(s.indices,old)
        }
        s.indices[s.used]=u32(i)
        s.used+=1
    }
    job.end=s.used
    return true
}

SHADOW_ROWS :: 1+u32(archive.Resource.Shadow_Instances)
SHADOW_IDS :: 1+u32(archive.Resource.Shadow_Indices)

// The row buffer survives camera moves and atlas updates. Upload only
// the span that changed. Each face references it by compact u32 indices.
upload_shadow_instances :: proc(r:draw.Ring,s:^Shadow_Stream) -> bool {
    if s.count*INSTANCE_BYTES>s.row_bytes {
        if s.row_bytes>0 && draw.storage(r,SHADOW_ROWS,0)!=.None { return false }
        s.row_bytes=u32(len(s.rows))*INSTANCE_BYTES
        s.first,s.end=0,s.count
    }
    if s.first<s.end && draw.storage(r,SHADOW_ROWS,s.row_bytes,s.first*INSTANCE_BYTES,
            mem.slice_to_bytes(s.rows[s.first:s.end]))!=.None { return false }
    if s.used==0 { return true }
    if s.used*4>s.index_bytes {
        if s.index_bytes>0 && draw.storage(r,SHADOW_IDS,0)!=.None { return false }
        s.index_bytes=u32(len(s.indices))*4
    }
    return draw.storage(r,SHADOW_IDS,s.index_bytes,data=mem.slice_to_bytes(s.indices[:s.used]))==.None
}
