package main

import "core:fmt"
import "core:os"
import "core:time"
import "../../../../hosts/native/computer"
import "../../../../hosts/native/odin/player"
import "../../../../hosts/native/odin/device"

// Use the real menu, text focus and pointer capture. A direct boot used
// to pass even when Atlas had no interactive map.
verify_atlas :: proc(u:^computer.Unit,path:string,create:bool) {
    d:=u.app.desktop
    click(u,54,15)
    player.text(&u.app.controls,"atlas")
    tick(u,6)
    key(u,40)
    tick(u,16)
    assert(player.native_count(d)==1 && d.slots[0].attached)
    assert(d.display.apps[d.slots[0].app].info.id=="atlas")
    for _ in 0..<100 {tick(u,1);time.sleep(2*time.Millisecond)}

    previous:=make([]byte,4*int(u.size.x*u.size.y))
    defer delete(previous)
    current:=make([]byte,len(previous))
    defer delete(current)
    sample :: proc(u:^computer.Unit,prev,now:[]byte,file:string) {
        assert(device.read_pixels(&u.app.host.screen.gpu,u.app.host.output,now))
        // Ignore the coordinates, pointer and selection handles. The
        // street geometry itself must move while the button is still down.
        changed:=0
        for y in 300..<500 {
            for x in 410..<640 {
                i:=4*(y*int(u.size.x)+x)
                if now[i]!=prev[i] {changed+=1}
            }
        }
        fmt.println(file,changed,"changed pixels")
        assert(changed>1000,"Atlas map did not move")
        copy(prev,now)
        assert(os.write_entire_file(file,now)==nil)
    }
    sample(u,previous,current,path)
    if create {
        // The test player wrapper also drives editor commands on this private copy.
        project:=os.get_env("ATLAS_PROJECT",context.allocator)
        assert(project!="" && os.exists(fmt.tprintf("%s/.test-project",project)))
        for _ in 0..<6 {click(u,868,294)}
        click(u,947,428)
        capture(u,fmt.tprintf("%s.busy",path))
        for i in 0..<1500 {
            time.sleep(100*time.Millisecond)
            tick(u,2)
            if os.exists(fmt.tprintf("%s/opened",project)) {
                capture(u,fmt.tprintf("%s.created",path))
                fmt.println("Atlas Create and Open via Run, faults",d.faults)
                return
            }
            if i%10==9 {click(u,940,581)}
        }
        capture(u,fmt.tprintf("%s.failed",path))
        panic("Atlas did not open the created map")
    }
    record:=os.get_env("ATLAS_RECORD",context.temp_allocator)=="1"
    frame:=0
    player.pointer(&u.app.controls,{pos={545,400},buttons=1,kind=1})
    tick(u,1)
    for i in 1..=36 {
        player.pointer(&u.app.controls,{pos={545+f32(i)*2,400+f32(i)*2/3},buttons=1,kind=0})
        tick(u,1)
        if record {capture(u,fmt.tprintf("%s.%03d",path,frame));frame+=1}
    }
    sample(u,previous,current,fmt.tprintf("%s.drag",path))
    player.pointer(&u.app.controls,{pos={617,424},kind=2})
    for i in 0..<88 {
        if i==24 {player.pointer(&u.app.controls,{pos={520,360},wheel={0,-27},kind=3})}
        tick(u,1)
        if record {capture(u,fmt.tprintf("%s.%03d",path,frame));frame+=1}
        if i==23 {sample(u,previous,current,fmt.tprintf("%s.coast",path))}
        if i==27 {sample(u,previous,current,fmt.tprintf("%s.ease",path))}
    }
    sample(u,previous,current,fmt.tprintf("%s.zoom",path))
    fmt.println("Atlas via Run, drag, zoom, faults",d.faults)
}
