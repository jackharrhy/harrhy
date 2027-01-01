package simulation

import "core:math"
import "core:math/linalg"
import "core:strings"
import "computer:draw"

// Room documents can name a published output but cannot manufacture a GPU
// handle. Binding follows the terminal even if its producer is rewired.
image_binding :: proc(path:string) -> (draw.Image_Input, u32) {
    if path=="mnt/display/main" {return session.display,0}
    if !rig_active || room_inputs==0 || !strings.has_prefix(path,"output/") {return 0,0}
    for sink,i in workspace_rig.sinks {
        if sink.name==path[7:] {
            return draw.Image_Input(u32(room_inputs)+u32(i)),u32(len(workspace_rig.sources)+i+1)
        }
    }
    return 0,0
}

Image_Face :: struct {
    centre, right, down:Vec,
    source:string,
}

image_mesh :: proc(a:^Actor) -> ^Mesh {
    if a.image_mesh==0 || a.image_mesh>u32(len(live_room.meshes)) {return nil}
    return &live_room.meshes[a.image_mesh-1]
}

image_triangle :: proc(m:^Mesh,at:u32) -> (points:[3]Vec,uv:[3][2]f32) {
    ids:=m.packet[12+36*word_at(m.packet,4)+4*at:]
    for j in 0..<3 {
        v:=m.packet[12+36*word_at(ids,4*u32(j)):]
        points[j]=vec_at(v)
        uv[j]={float_at(v,24),float_at(v,28)}
    }
    return
}

// Invert the authored UV map to frame a planar panel. The actual pick below
// walks its triangles, so cut-outs and material boundaries remain unclickable.
image_face :: proc(a:^Actor) -> Image_Face {
    if m:=image_mesh(a); m!=nil {
        for i:=u32(0); i<word_at(m.packet,8); i+=3 {
            p,uv:=image_triangle(m,i)
            s,t:=uv[1]-uv[0],uv[2]-uv[0]
            det:=s.x*t.y-s.y*t.x
            if abs(det)<1e-7 {continue}
            u:=((p[1]-p[0])*t.y-(p[2]-p[0])*s.y)/det
            v:=((p[2]-p[0])*s.x-(p[1]-p[0])*t.x)/det
            if !(length(u)>1e-5 && length(v)>1e-5 && length(linalg.cross(u,v))>1e-7) {continue}
            return {p[0]+u*(0.5-uv[0].x)+v*(0.5-uv[0].y),u,v,m.input}
        }
    }
    return {(a.lo+a.hi)*0.5,{a.hi.x-a.lo.x,0,0},{0,a.lo.y-a.hi.y,0},""}
}

image_hit :: proc(a:^Actor,eye,ray:Vec,limit:f32) -> (distance:f32,hit:[2]f32) {
    distance=limit
    m:=image_mesh(a)
    if m==nil {return}
    for i:=u32(0);i<word_at(m.packet,8);i+=3 {
        p,uv:=image_triangle(m,i)
        ab,ac:=p[1]-p[0],p[2]-p[0]
        h:=linalg.cross(ray,ac)
        det:=dot(ab,h)
        if det<=1e-9 {continue}
        s:=eye-p[0]
        u:=dot(s,h)/det
        q:=linalg.cross(s,ab)
        v:=dot(ray,q)/det
        if u< -1e-5 || v< -1e-5 || u+v>1.00001 {continue}
        t:=dot(ac,q)/det
        if t<=0 || t>=distance {continue}
        distance,hit=t,uv[0]+(uv[1]-uv[0])*u+(uv[2]-uv[0])*v
    }
    return
}

face_camera :: proc(cam:^draw.Camera,face:Image_Face,distance:f32) {
    n:=normal(linalg.cross(face.down,face.right))
    cam.pos=face.centre+n*distance
    cam.yaw=math.atan2(n.x,n.z)
    cam.pitch= -math.asin(clamp(n.y,-1,1))
    right,up,_:=scene_camera_basis(cam)
    cam.roll=math.atan2(dot(face.right,up),dot(face.right,right))
}
