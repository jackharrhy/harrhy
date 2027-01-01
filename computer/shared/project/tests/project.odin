package tests

import "core:testing"
import "core:strings"
import scene ".."

scratch :: proc(n:int) -> []byte {return make([]byte,n,context.temp_allocator)}

@(test)
sample_route :: proc(t:^testing.T) {
    catalog:=[?]scene.Schema{{"src","clock:sync;events:A,audio:Samples"},{"dst","audio:in"}}
    for out,i in ([?]string{`"Samples"`,"1",`"A"`,"0","2","-1",`"Missing"`}) {
        input:=strings.concatenate({
            `{nodes=[{id=1 app="src" w=200 h=150}{id=2 app="dst" w=200 h=150}] links=[{from=0 to=1 input="in" output=`,
            out,`}]}`},context.temp_allocator)
        _,ok:=scene.compile(input,catalog[:],scratch)
        testing.expect(t,ok==(i<2),out)
    }
    source:=scene.Route{selected=true,output=1,path=.Routed}
    voice,mix,sink:=scene.Route{},scene.Route{},scene.Route{reaches_sink=true}
    scene.trace_edge(&source,&voice,0)
    scene.trace_edge(&voice,&mix,0)
    scene.trace_edge(&mix,&sink,0)
    scene.trace_edge(&voice,&mix,0)
    scene.trace_edge(&source,&voice,0)
    testing.expect(t,voice.path==.Bypass && mix.path==.Bypass && !source.reaches_sink)
    scene.trace_edge(&source,&mix,1)
    scene.trace_edge(&mix,&sink,0)
    testing.expect(t,voice.path==.Bypass && sink.path==.Routed && source.reaches_sink)
}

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
