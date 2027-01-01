package tests

import "core:testing"
import cv "../canvas"
import index "../documents"
import "../../sdk/odin/canvas"
import "../../sdk/odin/pins"
import binding "../../sdk/odin/controls"

@(test)
controls_do_not_echo :: proc(t:^testing.T) {
    f:=[?]binding.Field{binding.toggle("enabled",true),binding.unit("mix",0.5)}
    binding.edit(&f[1],12,transmute(u32)f32(0.25))
    binding.edit(&f[1],12,transmute(u32)f32(0.75))
    testing.expect(t,f[1].serial==2 && f[1].before==transmute(u32)f32(0.5))
    incoming:=binding.encode(f[1].key,0)
    testing.expect(t,binding.apply(f[:],incoming[:]) && f[1].value==0 && f[1].serial==2)
    invalid:=binding.encode(f[1].key,0x7fc00000)
    testing.expect(t,!binding.apply(f[:],invalid[:]))
    invalid=binding.encode(f[0].key,2)
    testing.expect(t,!binding.apply(f[:],invalid[:]))
    testing.expect(t,binding.parameter(f[:],binding.SCHEMA,0)==2)
    testing.expect(t,binding.parameter(f[:],binding.SCHEMA,6)==f[1].key)
    a:=canvas.Change{1,canvas.FIELD,2,u32le(f[1].key),5,0}
    b:=a
    b.property=u32le(f[0].key)
    testing.expect(t,canvas.valid(a) && canvas.valid(b) && !canvas.same_field(a,b))
    b=a
    b.x=4
    testing.expect(t,!canvas.same_field(a,b))
}

@(test)
simultaneous_repatch :: proc(t:^testing.T) {
    left:=canvas.Change{1,canvas.WIRE,3,1,pins.IMAGE,pins.IMAGE+1}
    right:=left
    right.property=2
    old:=left
    old.kind=canvas.UNWIRE
    testing.expect(t,canvas.same_field(left,right) && index.hash(left)==index.hash(right))
    testing.expect(t,index.hash(old)==index.hash(right) && canvas.same_field(old,right))
    slots:[16]u32
    rows:=[1]canvas.Change{left}
    index.reindex(slots[:],rows[:])
    i,_:=index.lookup(slots[:],rows[:],right)
    testing.expect(t,i==0)
    scratch:[4]canvas.Change
    g:=index.Links{edges=scratch[:]}
    testing.expect(t,index.assign(&g,left) && !index.assign(&g,right) && g.edges[0]==left)
    testing.expect(t,index.assign(&g,old) && index.assign(&g,right) && g.count==1)
    testing.expect(t,!index.assign(&g,old) && g.edges[0]==right)
    feedback:=canvas.Change{1,canvas.WIRE,2,3,pins.AUDIO,pins.SPEAKER}
    testing.expect(t,index.assign(&g,feedback) && !index.acyclic(&g))
    g.count=0
    testing.expect(t,index.assign(&g,right) && index.assign(&g,feedback))
    release:=right
    release.kind=canvas.UNWIRE
    testing.expect(t,index.assign(&g,release) && index.assign(&g,left) && index.acyclic(&g))
    left.x,left.y=pins.TAP,pins.PROBE
    right.x,right.y=pins.TAP,pins.PROBE
    testing.expect(t,!canvas.same_field(left,right))
    right.x=pins.IMAGE
    testing.expect(t,!canvas.valid(right))
}

@(test)
reverse_wire :: proc(t:^testing.T) {
    for style in cv.Style {
        a,b:=cv.Point{210,55},cv.Point{182,290}
        p:=cv.route(a,b,style,true,161)
        testing.expect(t,p.count==6 && p.points[0]==a && p.points[5]==b)
        testing.expect(t,p.points[1].x>a.x && p.points[4].x<b.x)
        for i in 1..<p.count {
            testing.expect(t,p.points[i-1].x==p.points[i].x || p.points[i-1].y==p.points[i].y)
        }
    }
    testing.expect(t,cv.magnet_score({14,0},false)<1e9)
    testing.expect(t,cv.magnet_score({19,0},false)==1e9)
    testing.expect(t,cv.magnet_score({19,0},true)<1e9)
    testing.expect(t,cv.magnet_score({27,0},true)==1e9)
}

@(test)
nested_node_ids :: proc(t:^testing.T) {
    a,b:=pins.node_id(0,1),pins.node_id(0,2)
    testing.expect(t,a==0x80000001 && b==0x80000002)
    first:=[4]u32{pins.node_id(a,1),pins.node_id(a,2),pins.node_id(b,1),pins.node_id(b,2)}
    reordered:=[4]u32{pins.node_id(b,2),pins.node_id(b,1),pins.node_id(a,2),pins.node_id(a,1)}
    for id,i in first {
        testing.expect(t,id==reordered[3-i])
        for prior in first[:i] {testing.expect(t,id!=prior)}
    }
}
