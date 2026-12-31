package world_game

import rt "engine:runtime"
import posix "computer:posix"
import "computer:draw"
import "computer:pins"
import "core:mem"

modes := [?]cstring{"sandbox"}

// Fixed computer inputs and outputs are independent of the attached devices.
lenses := [?]rt.Workspace_Lens{
    {"West lens",{mode=.Color,pos={-2.78,4.64,-5.29},forward={0.71,-0.64,0.52},right={-0.52,0,0.71},
                    fov_x=0.97,fov_y=0.55,near=0.12,far=26,size=768,period=2}},
    {"Desk lens",{mode=.Color,pos={-1.84,5.18,-5.44},forward={0.92,-0.44,0.35},right={-0.35,0,0.92},
                    fov_x=0.25,fov_y=0.141,near=0.12,far=16,size=512,period=4}},
}
throws := [?]rt.Workspace_Throw{
    {"East throw",{pos={0,3.5,0},forward={1,-0.13,0},right={0,0,1},up={0,1,0},
                  fov_x=0.39,fov_y=0.22,near=0.15,far=14,resolution=768,intensity=1.25}},
}

// Case front in the installation's coordinate system. Brush 25 supplies
// its solid enclosure. From the left: camera pair, projector, desktop video.
PANEL :: rt.Vec{4.13,-1.56,1.406}
cords := [?]pins.Cord{{pin=.Capture},{pin=.Capture},{pin=.Projection},{pin=.Display}}
mounts: [len(cords)]rt.Vec
#assert(len(cords)==len(lenses)+len(throws)+1)

@(export)
fe_cart_init :: proc "c" (host: posix.Host) -> posix.Error {
    context = posix.guest_context()
    for &mount,i in mounts {mount=PANEL+rt.Vec{(f32(i)-1.5)*0.34,0,0}}
    rt.workspace_rig={project=rt.WORKSPACE_PROJECT,sources=lenses[:],sinks=throws[:],speaker="Monitor",stream="Room feed",
                      mounts=mounts[:],cords=cords[:],prepare=prepare_scene}
    return rt.start(host, {
        modes = modes[:],
        options = rt.party_options,
        upload = visitor_mesh,
        room = room_open,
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
        step = room_step,
        draw = visitors,
    })
}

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
    loom.installed=false
    jackets.mesh,runs.mesh=rt.game_mesh(.Coil),rt.game_mesh(.Cable_Run)
    boxes.mesh,tubes.mesh,balls.mesh=rt.game_mesh(.Box),rt.game_mesh(.Strut),rt.game_mesh(.Sphere)
    rims.mesh,edges.mesh=rt.game_mesh(.Bot),rt.game_mesh(.Ring)
    joints.mesh,strokes.mesh=rims.mesh,edges.mesh
    return draw.mesh(r,boxes.mesh,vertices[:],indices[:])==.None &&
        round_mesh(r,tubes.mesh,.Tube) && round_mesh(r,balls.mesh,.Ball) &&
        round_mesh(r,rims.mesh,.Ball,true) && round_mesh(r,edges.mesh,.Tube,true)
}

// First-person instances form a prefix. Room cameras see the complete set.
Batch :: struct {
    parts:[]draw.Instance,
    used, visible, mesh:u32,
}
boxes,tubes,balls,rims,edges,runs,jackets,joints,strokes:Batch
overflow:bool

// The white underpainting tests against the room but never writes depth.
// Every black stroke can cover every joint, even in a tightly folded pose.
scene_batches :: proc() -> [9]^Batch {
    return {&boxes,&tubes,&balls,&runs,&jackets,&rims,&edges,&joints,&strokes}
}

outline :: proc(b:^Batch) -> bool {return b==&rims || b==&edges}

instance :: proc(b:^Batch,at,size:rt.Vec,tint:u32,q:[4]f32) {
    if !rt.grow_index(&b.parts,b.used+1) {overflow=true;return}
    b.parts[b.used]={pos=at,rot=q,scale=size,tint=tint}
    b.used+=1
}

box :: proc(at,size:rt.Vec,tint:u32) {instance(&boxes,at,size,tint,{0,0,0,1})}

along :: proc(d:rt.Vec) -> [4]f32 {
    n:=rt.normal(d)
    if n.z< -0.99999 {return {0,1,0,0}}
    q:=[4]f32{-n.y,n.x,0,1+n.z}
    return q/rt.sqrt(2*(1+n.z))
}

rod :: proc(a,b:rt.Vec,width:f32,tint:u32) {
    d:=b-a
    instance(&tubes,(a+b)*0.5,{width,width,rt.length(d)+width*0.18},tint,along(d))
}

DARK :: 0xff27211c
STEEL :: 0xff776e61

device :: proc(at,dir:rt.Vec,projector:bool,lit:bool) -> rt.Vec {
    axis:=rt.normal(dir)
    if lit {rod(at,at+axis*0.005,0.137 if projector else 0.091,0xffffe2a1 if projector else 0xffac7551)}
    return at-axis*(0.777 if projector else 0.502)
}

hardware :: proc(r:draw.Ring,a:^rt.Actor) -> bool {
    centre:=rt.screen_center(a)
    if !loom.installed || loom.centre!=centre {
        loom.installed,loom.centre,loom.nv,loom.ni=false,centre,0,0
    }
    prior:=loom.revision
    held:=pins.holding(cords[:],rt.work_seat)
    focus:=-1
    if held>=0 {focus,_=rt.rig_target(rt.player_eye(),rt.player_gaze(),held)}
    // The back of the glass stays dark even when there is no scanout.
    if !rt.display_connected(a) {box(centre+rt.Vec{0,0,0.007},{6.40,4,0.01},0xff0b0a09)}
    for c,i in cords {
        live:=c.socket>=0
        colour:=u32(0xff4288e8 if c.pin==.Projection else 0xffe8f0ee if c.pin==.Display else 0xffc5bf26 if i==0 else 0xffcb77af)
        jack:=rt.rig_jack(a,i,false)
        led:=jack+rt.Vec{0.109,0.113,-0.048}
        ball(led,{0.034,0.034,0.034},0xff8be86c if pins.attached(cords[:],i)>=0 else 0xff4340c8)
        if focus==i {rod(jack-rt.Vec{0,0,0.026},jack,0.132,0xff8be86c)}
        plug,axis:=fitting(i)
        rod(plug-axis*0.091,plug,0.069,STEEL)
        rod(plug,plug+axis*0.138,0.118,colour)
        rod(plug+axis*0.138,plug+axis*BOOT,0.067,DARK)
        for band in ([3]f32{0.025,0.107,0.131}) {
            rod(plug+axis*band,plug+axis*(band+0.008),0.123,DARK)
        }
        rear:rt.Vec
        switch c.pin {
        case .Capture:
            lens:=lenses[i].camera
            rear=device(lens.pos,lens.forward,false,live)
            mount:=rt.Vec{rear.x,rear.y,centre.z-0.14}
            box(mount,{0.27,0.46,0.32},STEEL)
            rod(mount,rear,0.09,DARK)
        case .Projection:
            beam:=throws[i-len(lenses)].emitter
            rear=device(beam.pos,beam.forward,true,live)
            ceiling:=rt.Vec{rear.x,9.58,rear.z}
            rod(ceiling,rear,0.11,STEEL)
            box(ceiling,{0.54,0.18,0.54},DARK)
            box(rear+rt.Vec{0,0.35,0},{0.21,0.18,0.21},DARK)
        case .Display:
            rear=centre+rt.Vec{3.30,-1.87,0.045}
            box(rear,{0.12,0.16,0.125},STEEL)
        }
        if !loom.installed {
            route(i,rear,colour)
            if overflow {return false}
            loom.nv=loom.cables[i].guide.next
            copy(loom.cables[i].seam[:],loom.vertices[loom.nv-SIDES:loom.nv])
        }
    }
    // Split at the last fixed ring. Sharing the seam keeps the transported
    // normals continuous while loose plugs move independently of the ceiling.
    if !loom.installed {
        if draw.mesh(r,runs.mesh,loom.vertices[:loom.nv],loom.indices[:loom.ni])!=.None {return false}
        loom.fixed=loom_bounds()
        loom.nv,loom.ni=0,0
    }
    for _,i in cords {if !flex(r,i) {return false}}
    if !loom.installed {
        if draw.mesh(r,jackets.mesh,loom.vertices[:loom.nv],loom.indices[:loom.ni])!=.None {return false}
        loom.installed=true
    }
    if prior!=loom.revision {loom.bounds=loom_bounds()}
    instance(&runs,{},{1,1,1},0xffffffff,{0,0,0,1})
    instance(&jackets,{},{1,1,1},0xffffffff,{0,0,0,1})
    return true
}

prepare_scene :: proc(r:draw.Ring,screen:^rt.Actor) -> bool {
    batches:=scene_batches()
    overflow=false
    for b in batches {b.used=0}
    if screen!=nil && rt.rig_active && leads.active && !hardware(r,screen) {return false}
    // Visitors can share a spawn. Never put the eye inside another
    // head. Keep those bodies in the camera feed.
    for pass in 0..<2 {
        if pass==1 && !rt.rig_active {break}
        for &other,i in rt.party.others {
            id:=u32(i+2)
            if id==rt.work_seat {id=1}
            if rt.party.visible[id-1]==0 {continue}
            inside:=rt.length(other.body.p-rt.player.p)<HEAD_SIZE+BORDER && other.body.duck==rt.player.duck
            if (pass==1)==inside {visitor(other.body,id)}
        }
        if pass==0 {for b in batches {b.visible=b.used}}
    }
    if rt.rig_active {visitor(rt.player,rt.work_seat)}
    if overflow {return false}
    for b in batches {
        if b.used==0 {continue}
        local:=rt.Draw_Bounds{half={0.5,0.5,0.5}}
        revision:u32
        if b==&runs {local=loom.fixed}
        if b==&jackets {local,revision=loom.bounds,loom.revision}
        if !rt.optics_remember(b.mesh,0,mem.slice_to_bytes(b.parts[:b.used]),outline(b),local,revision) {return false}
    }
    return true
}

visitors :: proc(r:draw.Ring,cam:^draw.Camera,overlay:bool) -> bool {
    for b in scene_batches() {
        flags:draw.Options
        if outline(b) {flags={.Over}}
        if b.visible>0 && draw.encoded_instances(r,b.mesh,mem.slice_to_bytes(b.parts[:b.visible]),0,rt.scene_options(flags),1)!=.None {return false}
    }
    return true
}
