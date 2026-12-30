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
    packet:=Packet{header={tag=canvas.VIEW,board=3,width=960,height=540,density=100,sockets=2}}
    copy(packet.sockets[0].name[:],"lens")
    copy(packet.sockets[1].name[:],"monitor")
    packet.sockets[0].pin,packet.sockets[1].pin=pins.IMAGE,pins.IMAGE+1
    packet.sockets[0].x,packet.sockets[0].image= -1,47
    data:=(cast([^]byte)&packet)[:size_of(Packet)]
    v:projection.View
    defer delete(v.image)
    defer delete(v.sockets)
    testing.expect(t,projection.receive(&v,3,data[:offset_of(Packet,row)]))
    old:=packet.sockets[1]
    packet.sockets[1].name=packet.sockets[0].name
    testing.expect(t,!projection.receive(&v,3,data[:offset_of(Packet,row)]))
    packet.sockets[1]=old
    packet.header.tag=canvas.PATCH
    packet.sockets[1].pin=pins.SPEAKER
    testing.expect(t,!projection.receive(&v,3,data))
    packet.sockets[1]=old
    packet.sockets[1].image=42
    testing.expect(t,!projection.receive(&v,3,data))
    packet.sockets[1]=old
    packet.sockets[1].y=0.25
    testing.expect(t,projection.receive(&v,3,data))
    testing.expect(t,len(v.image)==len(data)-4 && len(v.sockets)==2)
    packet.sockets[1].y=0.5
    packet.row=4
    testing.expect(t,!projection.receive(&v,3,data))
    packet.row=0
    packet.sockets[0].x=2
    testing.expect(t,!projection.receive(&v,3,data))
    packet.header.sockets=3
    testing.expect(t,!projection.receive(&v,3,data))
    testing.expect(t,len(v.sockets)==2 && v.sockets[0].image==47 && v.sockets[1].y==0.25)
}
