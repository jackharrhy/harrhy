package simulation

import "engine:mapedit"

import cfg "direct:cart/config"

import "core:math/linalg"
import "computer:draw"
import fe "computer:posix"
import "computer:pins"

// A query updates the public result alone. Binding is a separate gesture.
picked_face: pins.Face
picked_surface:u32
preview_faces: [2]pins.Face

@(export)
fe_cart_parameter :: proc "c" (schema,index:u32) -> u32 {
    if schema==pins.FACE_SCHEMA && index==len(picked_face) { return picked_surface }
    if schema==pins.FACE_SCHEMA && index<len(picked_face) { return picked_face[index] }
    return 0
}

// A cut can split this plane into multiple charts. Its normal and offset
// remain in brush space, independent of atlas placement and tessellation.
chart_face :: proc(c:Chart_View) -> pins.Face {
    if c.brush==0 { return {} }
    p:=c.p
    n:=linalg.normalize(linalg.cross(c.u,c.v))
    if it:=mapedit.find(doc.index,c.brush); in_document() && it!=nil {
        rot:=it.rot
        p=rotate_brush(p-coat_origin(it),rot,true)
        n=rotate_brush(n,rot,true)
    }
    normal:u32
    for x,i in n { normal|=u32(clamp(x,-1,1)*511+511.5)<<u32(10*i) }
    return {c.brush,c.part,normal,transmute(u32)dot(n,p)}
}

surface_key :: proc(sheet,slot:u32) -> u32 {
    for item in cfg.finish_keys { if item.sheet==sheet && item.slot==slot { return item.key } }
    return 0
}

// A zero normal denotes a brush + named material. A quantised unit
// normal can never be zero. Face overrides remain independent.
matches_target :: proc(target,plane:pins.Face,surface:u32) -> bool {
    if target[2]==0 {
        return target[0]!=0 && target[0]==plane[0] && surface!=0 && target[1]==surface
    }
    return same_face(target,plane)
}

same_face :: proc(a,b:pins.Face) -> bool {
    return a[0]!=0 && a[0]==b[0] && a[1]==b[1] && a[2]==b[2] &&
        abs(transmute(f32)a[3]-transmute(f32)b[3])<0.001
}

bind_face :: proc(data:[]byte) -> bool {
    i,row,ok:=pins.unpacket(data)
    if ok && i!=pins.FACE_SCHEMA { finish_input(i,row); return true }
    if !ok || i!=pins.FACE_SCHEMA || row[0]<1 || row[0]>len(preview_faces) { return false }
    next:=pins.Face{row[1],row[2],row[3],row[4]}
    if next==preview_faces[row[0]-1] { return true }
    preview_faces[row[0]-1]=next
    coat_geometry.valid=false
    coat_dirty=true
    return true
}

pick_camera: draw.Camera
pick_aspect: f32

@(export)
fe_cart_pick :: proc "c" (u,v: u32) -> u32 {
    context = fe.guest_context()
    picked_face,picked_surface={},0
    cam := pick_camera
    if u>65535 || v>65535 || cam.fov_deg<=0 || pick_aspect<=0 ||
       intermission.visible || session.using_screen || drawer.open || picker.id!=0 { return 0 }
    f := facing(cam.yaw)*sine(cam.pitch+HALF_PI)+Vec{0,sine(cam.pitch),0}
    right := Vec{sine(cam.yaw+HALF_PI),0,-sine(cam.yaw)}
    up := linalg.cross(right,f)
    angle := cam.fov_deg*PI/360
    dx,dy := (2*f32(u)/65535-1)*pick_aspect,1-2*f32(v)/65535
    ray := f+(right*dx+up*dy)*(sine(angle)/sine(angle+HALF_PI))
    c,_,ok := receiver_hit(cam.pos,ray,cam.near_z,cam.far_z)
    if ok && c.feed>0 {
        picked_face,picked_surface=chart_face(c),c.surface
        if picked_face[0]!=0 { return pins.key(pins.MATERIAL,c.feed-1) }
    }
    return 0
}

receiver_hit :: proc(eye,ray: Vec,near,far: f32) -> (Chart_View,Vec,bool) {
    nearest_t := far
    mesh: ^Mesh
    row: u32
    // Read the indexed receiver itself. A collision face doesn't retain
    // the material chart. Other static surfaces can still block this ray.
    for &m in live_room.meshes {
        if m.owner>1 || m.prototype!=0 || m.repeated.count!=0 || m.field!=0 ||
           m.sweep!=0 || m.n<12 || m.packet==nil { continue }
        nv,ni := word_at(m.packet,4),word_at(m.packet,8)
        points := m.packet[12:]
        indices := points[36*nv:]
        for i:=u32(0); i+2<ni; i+=3 {
            a := points[36*word_at(indices,i*4):]
            p := vec_at(a)
            e1 := vec_at(points,36*word_at(indices,i*4+4))-p
            e2 := vec_at(points,36*word_at(indices,i*4+8))-p
            q := linalg.cross(ray,e2)
            det := dot(e1,q)
            if abs(det)<1e-8 { continue }
            t := eye-p
            x := dot(t,q)/det
            if x<0 || x>1 { continue }
            r := linalg.cross(t,e1)
            y := dot(ray,r)/det
            if y<0 || x+y>1 { continue }
            distance := dot(e2,r)/det
            if distance<near || distance>=nearest_t { continue }
            nearest_t,mesh,row=distance,&m,word_at(a,32)>>20
        }
    }
    if mesh==nil || !mapped(mesh) { return {},{},false }
    src := mesh.packet[mesh.n:mesh.n+mesh.image_bytes]
    for len(src)>0 {
        chart,ok := read_chart(&src)
        if !ok { return {},{},false }
        if row<chart.h {
            feed := cfg.finish_feed(image_index(mesh.tex)+1,chart.finish>>24)
            chart.surface=surface_key(image_index(mesh.tex)+1,chart.finish>>24)
            chart.feed=feed if feed!=0 || chart.surface==0 else 1
            return chart,eye+ray*nearest_t,true
        }
        row-=chart.h
    }
    return {},{},false
}
