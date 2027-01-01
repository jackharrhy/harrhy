package tests

import "../../core/projection"

import "core:testing"
import "../../sdk/odin/canvas"
import "../../sdk/odin/pins"

@(test)
world_socket_patch :: proc(t:^testing.T) {
    Packet :: struct {
        header:canvas.View,
        sockets:[2]canvas.Socket,
        row:u32le,
        entry:canvas.Entry,
    }
    packet:=Packet{header={tick=71,tag=canvas.VIEW,board=3,width=960,height=540,density=100,sockets=2}}
    copy(packet.sockets[0].name[:],"lens")
    copy(packet.sockets[1].name[:],"monitor")
    packet.sockets[0].pin,packet.sockets[1].pin=pins.IMAGE,pins.IMAGE+1
    packet.sockets[0].x,packet.sockets[0].image= -1,47
    data:=(cast([^]byte)&packet)[:size_of(Packet)]
    v:projection.View
    defer delete(v.image)
    defer delete(v.patch)
    defer delete(v.sockets)
    testing.expect(t,projection.receive(&v,3,data[:offset_of(Packet,row)]))
    old:=packet.sockets[1]
    packet.sockets[1].name=packet.sockets[0].name
    testing.expect(t,!projection.receive(&v,3,data[:offset_of(Packet,row)]))
    packet.sockets[1]=old
    packet.header.tag=canvas.PATCH
    packet.header.tick=73
    // Input may only follow an actual image sink. Reject a camera, speaker
    // or unknown slot without replacing the last good view.
    packet.header.pointer_socket=1
    testing.expect(t,!projection.receive(&v,3,data))
    packet.header.pointer_socket=3
    testing.expect(t,!projection.receive(&v,3,data))
    packet.header.pointer_socket=2
    packet.sockets[1].pin=pins.SPEAKER
    testing.expect(t,!projection.receive(&v,3,data))
    packet.sockets[1]=old
    packet.sockets[1].image=42
    testing.expect(t,!projection.receive(&v,3,data))
    packet.sockets[1]=old
    packet.sockets[1].y=0.25
    testing.expect(t,projection.receive(&v,3,data))
    testing.expect(t,len(v.image)==len(data)-4 && len(v.sockets)==2)
    testing.expect(t,len(v.patch)==len(data)+4 && v.patch[size_of(canvas.View)]==71)
    testing.expect(t,v.image[offset_of(canvas.View,tick)]==73 && v.image[2]!=v.patch[2])
    packet.sockets[1].y=0.5
    packet.row=4
    testing.expect(t,!projection.receive(&v,3,data))
    packet.row=0
    packet.sockets[0].x=2
    testing.expect(t,!projection.receive(&v,3,data))
    packet.header.sockets=3
    testing.expect(t,!projection.receive(&v,3,data))
    testing.expect(t,len(v.sockets)==2 && v.sockets[0].image==47 && v.sockets[1].y==0.25)
    packet.header.sockets=2
    packet.sockets[0].x,packet.sockets[0].image= -1,0
    testing.expect(t,projection.receive(&v,3,data) && v.sockets[0].image==0)
    packet.sockets[0].image=83
    testing.expect(t,projection.receive(&v,3,data) && v.sockets[0].image==83)
}

@(test)
physical_patch :: proc(t:^testing.T) {
    cords:=[4]pins.Cord{{.Capture,0,0,0},{.Capture,1,0,0},{.Projection,2,0,0},{.Display,3,0,0}}
    leads:=cords[:]
    pins.patch_cord(leads,0,1,false,false)
    testing.expect(t,pins.attached(leads,0)==0)
    pins.patch_cord(leads,0,1,false,true)
    testing.expect(t,pins.attached(leads,0)<0)
    pins.patch_cord(leads,2,1,false,true)
    testing.expect(t,pins.attached(leads,2)<0 && cords[0].socket<0)
    // Another person picks up the loose camera lead and swaps the second inlet.
    pins.patch_cord(leads,0,2,true,true)
    pins.patch_cord(leads,1,2,false,true)
    testing.expect(t,pins.attached(leads,1)==0 && cords[1].socket<0)
    pins.patch_cord(leads,0,2,false,true)
    pins.patch_cord(leads,2,1,false,true)
    testing.expect(t,pins.attached(leads,0)==1 && pins.attached(leads,2)==2)
    pins.patch_cord(leads,3,1,false,true)
    testing.expect(t,pins.attached(leads,3)<0 && pins.attached(leads,2)==2)
    pins.patch_cord(leads,3,2,false,true)
    testing.expect(t,pins.attached(leads,3)==3 && pins.attached(leads,2)==2)
    testing.expect(t,pins.patch_cord(leads,4,1,false,true)==nil)
}

@(test)
bezel_clusters :: proc(t:^testing.T) {
    sockets:=[?]canvas.Socket{
        {x=-1,y=0.99}, {x=-1,y=-1}, {x=-1,y=1}, {x=-1,y=1},
        {x=-0.99,y=1}, {x=1,y=1}, {x=0.99,y=1}, {x=0.99,y=-1},
    }
    layout:[len(sockets)]canvas.Bezel
    for size in ([3][2]f32{{1280,800},{480,720},{1920,540}}) {
        area:=canvas.bezel(sockets[:],layout[:],size.x,size.y,24)
        testing.expect(t,area.z>0 && area.w>0)
        for a,i in layout {
            x,y,w,h:=a.box.x,a.box.y,a.box.z,a.box.w
            testing.expect(t,x>=0 && y>=0 && w>0 && h>0 && x+w<=size.x && y+h<=size.y)
            testing.expect(t,x+w<=area.x+0.001 || area.x+area.z<=x+0.001 || y+h<=area.y+0.001 || area.y+area.w<=y+0.001)
            for b in layout[:i] {
                r:=b.box
                testing.expect(t,x+w<=r.x || r.x+r.z<=x || y+h<=r.y || r.y+r.w<=y)
            }
        }
        testing.expect(t,layout[1].box.y<layout[0].box.y && layout[0].box.y<layout[2].box.y && layout[2].box.y<layout[3].box.y)
    }
}

@(test)
physical_plug_drag :: proc(t:^testing.T) {
    leads:=[3]pins.Cord{{.Capture,0,0,0},{.Capture,1,0,0},{.Display,2,0,0}}
    c:=leads[:]
    testing.expect(t,pins.grab(c,0,false,1))
    testing.expect(t,pins.attached(c,0)<0 && !pins.grab(c,0,true,2))
    testing.expect(t,pins.patch_cord(c,0,2,false,true)==nil)
    testing.expect(t,!pins.grab(c,1,false,1) && pins.release(c,1,1))
    testing.expect(t,pins.attached(c,1)==0 && pins.grab(c,1,true,2))
    testing.expect(t,!pins.release(c,2,2) && pins.attached(c,2)==2)
    testing.expect(t,pins.grab(c,1,true,1) && !pins.release(c,1,-1))
    testing.expect(t,pins.grab(c,1,true,2) && pins.release(c,2,0))
}

@(test)
panel_asset_gesture :: proc(t:^testing.T) {
    src:=[?]byte{3,4,5,6,7,8,9,10,11}
    h:=canvas.Change{1,canvas.ASSET,17,0,8,len(src)}
    rows:=[3]canvas.Change{h,canvas.asset_row(h,0,src[:]),canvas.asset_row(h,1,src[:])}
    data:=(cast([^]byte)&rows)[:size_of(rows)]
    out:[len(src)]byte
    testing.expect(t,canvas.batch(data))
    testing.expect(t,canvas.read_asset(data,out[:]) && out==src)
    testing.expect(t,!canvas.read_asset(data[:len(data)-1],out[:]))
    rows[2].node+=1
    testing.expect(t,!canvas.read_asset(data,out[:]))
    rows[2].node=h.node
    rows[1],rows[2]=rows[2],rows[1]
    testing.expect(t,!canvas.read_asset(data,out[:]))
    rows[0].y=max(u32le)
    testing.expect(t,!canvas.valid(rows[0]))
}

@(test)
adjacent_asset_edits :: proc(t:^testing.T) {
    testing.expect(t,canvas.byte_asset(80,8,1,8<<16|1,1,72))
    testing.expect(t,canvas.byte_asset(96072,1,1,1<<16|1,96000,72))
    testing.expect(t,!canvas.byte_asset(96072,1,1,1<<16|1,96000,56))
    testing.expect(t,!canvas.byte_asset(96072,1,1,1<<16|2,96000,72))
    testing.expect(t,!canvas.byte_asset(80,8,1,8<<16|1,1<<29|1,72))
    h:=canvas.Change{1,canvas.ASSET,17,0,8,80}
    bytes:[80]byte
    old:=canvas.asset_row(h,9,bytes[:])
    a:=canvas.Change{1,canvas.ASSET_EDIT,17,72,92,123}
    b:=canvas.Change{1,canvas.ASSET_EDIT,17,75,92,27}
    testing.expect(t,canvas.valid(a) && canvas.valid(b))
    ab:=canvas.asset_edit(canvas.asset_edit(old,a),b)
    ba:=canvas.asset_edit(canvas.asset_edit(old,b),a)
    testing.expect(t,ab==ba && ab.x==0x1b00007b)
    a.property=71
    testing.expect(t,!canvas.valid(a))
    a.property,a.y=72,256
    testing.expect(t,!canvas.valid(a))
}
