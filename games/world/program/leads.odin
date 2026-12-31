package world_game

import rt "engine:runtime"
import "engine:physics"
import "computer:pins"

JACKET_RADIUS :: 0.012
BOOT :: 0.214
OUT :: rt.Vec{0,0,1}
Lead_Set :: struct {
    ropes:[len(cords)]physics.Rope,
    centre:rt.Vec,
    active:bool,
    quiet, revision:u32,
}
leads:Lead_Set
players:[]Visitor

guide_position :: proc(centre:rt.Vec,i:int) -> rt.Vec {
    return centre+rt.Vec{3.24+f32(i)*0.046,-2.24-f32(i)*0.056,1.31}
}

room_open :: proc(fresh:bool) -> bool {
    if fresh {
        // The runtime has reclaimed the room arena. Keep the uploaded mesh
        // handles, but never write through the previous room's slices.
        players=nil
        leads,loom={},{}
        for b in scene_batches() {b^={mesh=b.mesh}}
    }
    leads.quiet=0
    if !rt.party_room(fresh) || !rt.grow_index(&players,rt.party.count) {return false}
    for &m in players {m={}}
    return true
}

fitting :: proc(i:int) -> (rt.Vec,rt.Vec) {
    rope:=&leads.ropes[i]
    return rope.p[physics.LINKS]-rope.exit*BOOT,rope.exit
}

target :: proc(scene:^rt.Scene,a:^rt.Actor,i:int) -> (rt.Vec,rt.Vec) {
    c:=cords[i]
    if c.socket>=0 {return rt.rig_jack(a,c.socket,false),OUT}
    if c.held!=0 {
        eye,_,_:=rt.party_pose(c.held)
        if c.held==rt.work_seat {eye=rt.player_eye()}
        if rt.length(eye-rt.rig_jack(a,i,false))>3.6 {
            pins.release(cords[:],c.held,-1)
            rt.workspace.revision+=1
        } else {
            tip,axis:=plug_pose(c.held)
            nose:=tip-axis*0.09
            hit:rt.Hit
            if rt.trace(scene,eye,nose-eye,&hit) {tip+=hit.p-nose+hit.normal*0.067}
            return tip,axis
        }
    }
    return rt.rig_jack(a,i,true),OUT
}

room_step :: proc(w:^rt.Actor_World,before:^rt.Body) {
    rt.party_step(w,before)
    // party_step runs before the view swaps the local visitor into slot 1.
    animate(&w.scene,rt.player,rt.session.heading,1)
    for &p,i in rt.party.others {
        animate(&w.scene,p.body,p.yaw,u32(i+2))
    }
    // Resolve the actual fixture independently of viewer distance, desktop
    // focus or whether this tick will present a frame.
    for ref in w.actors {
        a:=rt.actor_at(ref)
        if a.gone || a.kind!=.Workspace || string(a.name)!=rt.workspace_rig.project {continue}
        simulate_leads(w,a)
        return
    }
    leads.active=false
}

simulate_leads :: proc(w:^rt.Actor_World,a:^rt.Actor) {
    centre:=rt.screen_center(a)
    if !leads.active || centre!=leads.centre {
        leads={active=true,centre=centre}
        for &rope,i in leads.ropes {
            feed:=guide_position(centre,i)
            end:=rt.rig_jack(a,i,false)+OUT*BOOT
            physics.start_rope(&rope,feed,end,OUT,OUT,1.64+0.17*f32(i),JACKET_RADIUS+0.002)
        }
    }
    tips,axes:[len(cords)]rt.Vec
    moving:=leads.revision!=w.revision^
    leads.revision=w.revision^
    for &r,i in leads.ropes {
        tip,axis:=target(&w.scene,a,i)
        tips[i],axes[i]=tip+axis*BOOT,axis
        if tips[i]!=r.p[physics.LINKS] || axis!=r.exit {moving=true}
    }
    if moving {leads.quiet=0}
    if leads.quiet>=40 {return}
    STEPS :: 5
    for _ in 0..<STEPS {
        for &r,i in leads.ropes {
            end:=r.p[physics.LINKS]
            delta:=tips[i]-end
            // Limit a sudden grab to less than a cable diameter per step.
            if dist:=rt.length(delta);dist>JACKET_RADIUS {
                end+=delta*(JACKET_RADIUS/dist)
            } else {end=tips[i]}
            physics.integrate(&r,end,axes[i],rt.DT/STEPS)
        }
        rt.rope_contacts(&w.scene,leads.ropes[:])
    }
    for &r in leads.ropes {
        for i in 1..<physics.LINKS {
            d:=r.p[i]-r.prior[i]
            if rt.dot(d,d)>1e-9 {leads.quiet=0;return}
        }
    }
    leads.quiet+=1
}
