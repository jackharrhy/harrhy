package tests

import "core:testing"
import scene ".."

scratch :: proc(n:int) -> []byte {return make([]byte,n,context.temp_allocator)}

@(test)
workshop :: proc(t:^testing.T) {
    source :: #load("../../../carts/stitch/projection.kv3",string)
    catalog:=[?]scene.Schema{
        {"prism","audio:in,bento:shader"}, {"crt","image:in,bento:shader"},
        {"datamosh","image:in,bento:shader"}, {"composite","image:in,image:layer"},
        {"projector","image:in"}, {"delay","audio:in"}, {"oscilloscope","audio:in"},
        {"speakers","audio:in"}, {"editor",""}, {"sweep",""}, {"room_camera",""},
    }
    p,ok:=scene.compile(source,catalog[:],scratch)
    testing.expect(t,ok && p.n==11 && p.e==10)
    if !ok {return}
    overlay,lens,projector:=false,false,false
    for e in p.edges[:p.e] {
        src,dst:=p.nodes[e.from],p.nodes[e.to]
        if src.app=="crt" && dst.app=="composite" {overlay=e.socket==1 && dst.labels[1]=="overlay"}
        if src.terminal=="West lens" && dst.app=="datamosh" {lens=src.box.y==955 && dst.box.y==942}
        if src.app=="composite" && dst.terminal=="East throw" {projector=true}
    }
    testing.expect(t,overlay && lens && projector)
    for node,i in p.nodes[:p.n] {
        g:=p.groups[i]
        if node.app=="delay" {testing.expect(t,g.name=="Instrument" && g.foldable)}
        if node.app=="datamosh" {testing.expect(t,g.name=="LensFX" && !g.foldable)}
        if node.app=="composite" {testing.expect(t,g.name=="Picture" && !g.foldable)}
    }
}

@(test)
nested_instances :: proc(t:^testing.T) {
    source :: `{projects={ Pair={nodes=[{id=1 app="x" w=200 h=150}] output=0
        inputs=[{name="layer" node=0 socket="in"}]} }
        nodes=[{id=1 project="Pair"} {id=2 project="Pair"}]
        links=[{from=0 to=1 input="layer"}]}`
    catalog:=[?]scene.Schema{{"x","image:in"}}
    p,ok:=scene.compile(source,catalog[:],scratch)
    testing.expect(t,ok && p.n==2 && p.e==1 && p.nodes[0].id!=p.nodes[1].id)
    for bad in ([?]string{
        `{nodes=[{app="x" w=200 h=150}]}`,
        `{nodes=[{id=1 app="x" w=200 h=150} {id=1 app="x" w=200 h=150}]}`,
        `{projects={Loop={nodes=[{id=2 project="Loop"}]}} nodes=[{id=1 project="Loop"}]}`,
        `{nodes=[{id=1 app="x" w=200 h=150}] inputs=[{name="a" node=0 socket="bad"}]}`,
    }) {
        _,parsed:=scene.compile(bad,catalog[:],scratch)
        testing.expect(t,!parsed)
    }
}
