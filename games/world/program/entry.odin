package world_game

import rt "engine:runtime"
import posix "computer:posix"
import "computer:draw"

modes := [?]cstring{"sandbox"}

// The monitor exposes the lens and throw as named image terminals.
lenses := [?]rt.Workspace_Lens{
    {"West lens",{mode=.Color,pos={-2.6,4.45,-4.25},forward={0.88,-0.35,0.45},right={-0.45,0,0.88},
                    fov_x=0.97,fov_y=0.55,near=0.12,far=26,size=768,period=2}},
    {"Desk lens",{mode=.Color,pos={-1.9,3.55,-4.60},forward={0.92,-0.28,0.26},right={-0.26,0,0.92},
                    fov_x=0.25,fov_y=0.141,near=0.12,far=16,size=512,period=4}},
}
throws := [?]rt.Workspace_Throw{
    {"East throw",{pos={0,3.5,0},forward={1,-0.13,0},right={0,0,1},up={0,1,0},
                  fov_x=0.39,fov_y=0.22,near=0.15,far=14,resolution=768,intensity=1.25}},
}

@(export)
fe_cart_init :: proc "c" (host: posix.Host) -> posix.Error {
    context = posix.guest_context()
    rt.workspace_rig={project="projection",sources=lenses[:],sinks=throws[:],speaker="Monitor"}
    return rt.start(host, {
        modes = modes[:],
        options = rt.party_options,
        upload = visitor_mesh,
        room = rt.party_room,
        reset = proc(portal: bool) {},
        respawn = proc() { rt.restart() },
        frozen = proc() -> bool { return false },
        cancel = proc() {},
        status = proc(msg: ^rt.Label) {},
        platform_blocked = proc(gate: ^rt.Actor) -> bool { return false },
        platform_move = proc(car: ^rt.Actor, dy: f32) {},
        interaction = proc(a: ^rt.Actor, event: rt.Entity_Event, traveller: ^rt.Body) {},
        verb = proc(i: u32) -> cstring { return nil },
        command = proc(i: u32, args: []cstring) -> bool { return false },
        input = proc(key, pressed, released: u32) {},
        step = rt.party_step,
        draw = visitors,
    })
}

// A small, original jointed silhouette built from one instanced unit cube.
visitor_mesh :: proc(h: posix.Host, r: draw.Ring) -> bool {
    vertices: [24]draw.Vertex
    indices: [36]u32
    for face in 0..<6 {
        axis:=face/2
        sign:=f32(1 if face%2==0 else -1)
        for j in 0..<4 {
            v:=&vertices[face*4+j]
            v.normal[axis]=sign
            v.p[axis]=sign*0.5
            v.p[(axis+1)%3]=0.5 if j==1 || j==2 else -0.5
            v.p[(axis+2)%3]=sign*(0.5 if j>=2 else -0.5)
            v.color=0xffffffff
        }
        for k,i in ([6]u32{0,1,2,0,2,3}) { indices[face*6+i]=u32(face*4)+k }
    }
    return draw.mesh(r,rt.game_mesh(.Box),vertices[:],indices[:])==.None
}

visitors :: proc(r:draw.Ring, cam:^draw.Camera, overlay:bool) -> bool {
    for &other,i in rt.party.others {
        id:=u32(i+2)
        if id==rt.work_seat { id=1 }
        if rt.party.visible[id-1]==0 { continue }
        batch,ok:=rt.scene_batch(r,rt.game_mesh(.Box),6)
        if !ok { return false }
        height:=f32(0.56 if other.body.duck else 1)
        for part,k in ([6][6]f32{
            {0,1.61,0, 0.35,0.35,0.35}, {0,1.1,0, 0.46,0.64,0.34},
            {-0.31,1.05,0, 0.13,0.58,0.22}, {0.31,1.05,0, 0.13,0.58,0.22},
            {-0.13,0.39,0, 0.2,0.78,0.27}, {0.13,0.39,0, 0.2,0.78,0.27},
        }) {
            at:=other.body.p+rt.Vec{part[0],part[1]*height,part[2]}
            it:=draw.instance(at)
            it.scale={part[3],part[4]*height,part[5]}
            it.tint=0xff5dbeff if k==1 else 0xffeadcc2 if k==0 else 0xff564c46
            draw.push(&batch,it)
        }
        if draw.finish(&batch)!=.None { return false }
    }
    return true
}
