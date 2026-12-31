// Exercise real input routing and GPU submission without opening a window.
package main

import "core:fmt"
import "core:os"
import "core:time"
import _ "direct:registry"
import "../../../../hosts/native/computer"
import "../../../../hosts/native/odin/player"
import "../../../../hosts/native/odin/device"
import w "../../../../core/wasm"
import "../../../../sdk/odin/controls"

composite_enabled :: proc(d:^player.Desktop)->bool {
    for slot,i in d.slots {
        if slot.attached && d.display.apps[slot.app].info.id=="composite" {
            assert(d.panes[i].parameter!=nil)
            return d.panes[i].parameter(controls.SCHEMA,controls.STRIDE)!=0
        }
    }
    panic("missing Composite")
}

tick :: proc(u:^computer.Unit,n:int) {
    for _ in 0..<n {
        if why:=player.drive(&u.app,nil,{u.size,100});why!="" {panic(why)}
        assert(u.app.desktop.faults==0)
        free_all(context.temp_allocator)
    }
}

click :: proc(u:^computer.Unit,x,y:f32) {
    for k in 0..=2 {
        player.pointer(&u.app.controls,{pos={x,y},buttons=u32(k==1),kind=u32(k)})
        tick(u,4)
    }
}

key :: proc(u:^computer.Unit,code:u32) {
    for state in ([2]u32{1,0}) {
        append(&u.app.controls.events,w.Event(w.Key{code,state,0}))
        tick(u,5)
    }
}

capture :: proc(u:^computer.Unit,path:string) {
    bytes:=make([]byte,4*int(u.size.x*u.size.y))
    defer delete(bytes)
    assert(device.read_pixels(&u.app.host.screen.gpu,u.app.host.output,bytes))
    assert(os.write_entire_file(path,bytes)==nil)
}

main :: proc() {
    assert(len(os.args)==3 || len(os.args)==4)
    u:=new(computer.Unit)
    defer computer.release_unit(u)
    create:=len(os.args)==4 && os.args[3]=="--atlas-create"
    atlas:=create || len(os.args)==4 && os.args[3]=="--atlas"
    invitation:=os.args[3] if len(os.args)==4 && !atlas else ""
    if why:=computer.launch(u,1,os.args[1],"",nil,invitation=invitation);why!="" {panic(why)}
    d:=u.app.desktop
    tick(u,16)
    if atlas {verify_atlas(u,os.args[2],create);return}
    child:=d.panes[0].desktop
    assert(child!=nil && d.panes[0].compositor)
    if len(os.args)==3 {
        click(u,602,74)
        tick(u,18)
        assert(len(child.links)==3 && len(d.rack.nodes)==4 && len(d.rack.cables)==3)
        click(u,92,581)
        tick(u,60)
        fmt.println("nested rack peak",d.rack.peak,"wires",len(child.links))
        capture(u,os.args[2])
        assert(d.rack.peak>0.001)
        return
    }
    click(u,928,74)
    click(u,64,74)
    player.text(&u.app.controls,"world")
    tick(u,6)
    key(u,40)
    start:=time.tick_now()
    room:=&child.panes[0]
    for room.desktop==nil || room.room.client.starting || len(room.desktop.links)!=10 {
        assert(time.tick_since(start)<20*time.Second && child.faults==0)
        tick(u,1)
        time.sleep(time.Millisecond)
    }
    fmt.println("World ready",room.guest.tick)
    click(u,640,400)
    key(u,8)
    for room.desktop.focus==0 {
        assert(time.tick_since(start)<25*time.Second)
        tick(u,1)
        time.sleep(time.Millisecond)
    }
    for _ in 0..<100 {tick(u,1);time.sleep(4*time.Millisecond)}
    capture(u,os.args[2])
    initial:=room.room.client.ack.serial
    fmt.println("wall focused",room.desktop.focus,"initial",initial)
    assert(composite_enabled(room.desktop))
    click(u,780,581)
    for _ in 0..<400 {
        tick(u,1)
        time.sleep(4*time.Millisecond)
        if room.room.client.ack.serial>initial {break}
    }
    fmt.println("wall ack",room.room.client.ack.serial)
    assert(room.room.client.ack.serial>initial)
    assert(!composite_enabled(room.desktop))
    capture(u,fmt.tprintf("%s.after",os.args[2]))
    for !composite_enabled(room.desktop) {
        assert(time.tick_since(start)<35*time.Second,"missing peer edit")
        tick(u,1)
        time.sleep(2*time.Millisecond)
    }
    fmt.println("peer restored Composite")
}
