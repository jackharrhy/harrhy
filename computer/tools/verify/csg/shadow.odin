package main

import "core:fmt"
import "core:mem"
import "computer:draw"
import sim "engine:runtime"

// Exercise the production planner without a GPU. Complete pending pages
// immediately, then move the camera far enough to change detail ownership.
check_shadow_layout :: proc() {
    check_shadow_casters()
    lights: [71]sim.Scene_Light
    ranks: [len(lights)]sim.Shadow_Rank
    for &l, i in lights {
        l = {room_index=u32(i), pos={f32(i),1,0}, range=8, shadows=true, cone = -2}
    }
    lights[70].range = 0
    sim.scene_lights = {lights=lights[:], ranks=ranks[:], count=len(lights), sun_index=70}
    defer {
        sim.shadow_atlas = {}
        sim.scene_lights = {}
        sim.view_clock = 0
        sim.shadow_freeze = false
    }
    a := &sim.shadow_atlas
    for limit in ([5]u32{256,512,1024,2048,4096}) {
        a.limit = limit
        assert(sim.shadow_reset({},true))
        assert(a.edge>0 && a.edge<=limit && a.requested==70)
        extent := a.extent
        assert(min(extent.x,extent.y)>0 && max(extent.x,extent.y)<=a.edge)
        base: [len(lights)]sim.Shadow_Rect
        for &p,i in a.lamps[:a.count] {
            base[i] = p.base.rect
            p.base.dirty = false
            p.base.valid = true
        }
        changes := 0
        for step in 0..<92 {
            cam := draw.Camera{pos={f32(step),1,0}}
            sim.view_clock += 5
            assert(sim.shadow_rank(&cam)==70)
            assert(a.extent==extent)
            a.ready = true
            // Rectangles are aligned to a power-of-two face size. Check
            // both static bands, the moving band and promotion slots.
            for &p,i in a.lamps[:a.count] {
                assert(p.base.rect==base[i] && p.base.valid && !p.base.dirty)
                if p.detail.dirty {
                    p.detail.dirty = false
                    p.detail.valid = true
                    changes += 1
                }
                for page in ([3]sim.Shadow_Page{p.base,p.detail,p.motion}) {
                    t := page.rect
                    if t.side==0 { continue }
                    assert(t.x+t.side*(2 if p.kind==3 else 3)<=extent.x)
                    assert(t.y+t.side*(1 if p.kind==3 else 2)<=extent.y)
                }
            }
            for idx,i in a.owners[:a.detail_count] {
                if idx==0 { continue }
                assert(idx<=70)
                for prev in a.owners[:i] { assert(prev!=idx) }
                rect := a.lamps[idx-1].detail.rect
                assert(rect.side==a.detail_side && rect.y>=a.detail_top)
            }
        }
        if limit==4096 {
            assert(changes>int(a.detail_count) && a.detail_count>0)
            sim.shadow_freeze=true
            frozen: [len(lights)]u32
            copy(frozen[:],a.owners[:a.detail_count])
            cam:=draw.Camera{pos={-70,1,0}}
            sim.view_clock+=300
            sim.shadow_rank(&cam)
            for idx,i in a.owners[:a.detail_count] { assert(idx==frozen[i]) }
        }
    }
    // A single spot needs one base square plus its reserved detail cell.
    // It must not keep the full texture of the preceding 70-light room.
    previous := a.extent
    sim.scene_lights.count=1
    lights[0].cone=0.7
    assert(sim.shadow_reset({},false))
    assert(a.detail_count==1 && a.requested==1)
    assert(a.extent.x==3*a.detail_side && a.extent.y==a.detail_top+2*a.detail_side)
    assert(a.extent.x*a.extent.y<previous.x*previous.y)
    fmt.eprintln("persistent shadow coverage, compact extent, detail replacement and freeze passed")
}

check_shadow_casters :: proc() {
    lamps:=[3]sim.Shadow_Lamp{
        {kind=2,pos={0,0,0},reach=5,motion={rect={0,0,64}}},
        {kind=2,pos={10,0,0},reach=5},
        {kind=2,pos={30,0,0},reach=5},
    }
    jobs:[6]sim.Shadow_Job
    mats:[6][4][4]f32
    a:=&sim.shadow_atlas
    a^={lamps=lamps[:],count=3,jobs=jobs[:],mats=mats[:]}
    old,n:=sim.optics_batches,sim.optics_count
    defer { a^={}; sim.optics_batches,sim.optics_count=old,n }
    row:=draw.instance({3,0,0})
    batches:=[2]sim.Optics_Batch{
        {mesh=1,rows=mem.ptr_to_bytes(&row),local={half={0.5,0.5,0.5}}},
        {mesh=2,rows=mem.ptr_to_bytes(&row),color_only=true},
    }
    sim.optics_batches,sim.optics_count=batches[:],2
    s:=&a.stream
    v:sim.Room_View
    assert(sim.collect_shadow_instances(s,&v))
    assert(s.count==1 && s.first==0 && s.end==1)
    assert(lamps[0].motion.dirty && !lamps[1].motion.dirty && !lamps[2].motion.dirty)
    sim.shadow_projection(0,.Motion)
    assert(a.job_count==6)
    for &job in jobs { assert(sim.shadow_select(s,&job,false)) }
    assert(s.used==1 && s.indices[0]==0)
    lamps[0].motion.dirty=false
    assert(sim.collect_shadow_instances(s,&v))
    assert(!lamps[0].motion.dirty && s.end==0)
    // A changing cable has an identity transform even as its vertices move.
    batches[0].revision+=1
    assert(sim.collect_shadow_instances(s,&v))
    assert(lamps[0].motion.dirty && s.end==0)
    lamps[0].motion.dirty=false
    row.pos={7,0,0}
    assert(sim.collect_shadow_instances(s,&v))
    assert(lamps[0].motion.dirty && lamps[1].motion.dirty && !lamps[2].motion.dirty)
    for &job in jobs { assert(sim.shadow_select(s,&job,false)) }
    assert(s.used==0)
    lamps[0].motion.dirty,lamps[1].motion.dirty=false,false
    sim.optics_count=0
    assert(sim.collect_shadow_instances(s,&v))
    assert(s.count==0 && !lamps[0].motion.dirty && lamps[1].motion.dirty)
    row.rot={0,0,0.7071068,0.7071068}
    row.scale={-2,1,1}
    b:=sim.instance_box({centre={1,0,0},half={1,0.5,0.5}},row)
    assert(abs(b.centre.y+2)<0.001 && abs(b.half.x-0.5)<0.001 && abs(b.half.y-2)<0.001)
    // Room-owned pointers must never outlive the arena. Keep the device
    // capacities so growing a buffer still releases the old allocation.
    a.limit,a.image_extent,a.mat_buf_bytes=4096,{1024,512},256
    s.row_bytes,s.index_bytes=384,64
    sim.shadow_room_reset()
    assert(a.invalid && a.limit==4096 && a.image_extent=={1024,512} && a.mat_buf_bytes==256)
    assert(a.lamps==nil && s.rows==nil && s.indices==nil && s.casters==nil)
    assert(s.row_bytes==384 && s.index_bytes==64)
    fmt.eprintln("caster bounds, cube faces, stable rows, deformation, motion, removal and room transition passed")
}
