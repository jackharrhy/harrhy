package tests

import "core:testing"
import scene ".."
import "../../../sdk/odin/pins"
import "../../../sdk/odin/canvas"

@(test)
round_trip :: proc(t:^testing.T) {
    for text in ([?]string{
        #load("../../../carts/stitch/ensemble.kv3",string),
        #load("../../../carts/stitch/live.kv3",string),
        #load("../../../carts/stitch/playground.kv3",string),
        #load("../../../carts/stitch/pocket.kv3",string),
        #load("../../../carts/stitch/prism.kv3",string),
        #load("../../../carts/stitch/projection.kv3",string),
        #load("../../../carts/stitch/rack.kv3",string),
        #load("../../../carts/stitch/song.kv3",string),
        #load("../../../carts/stitch/studio.kv3",string),
        #load("../../../carts/stitch/vcv.kv3",string),
    }) {
        original,read:=scene.decode(text,scratch)
        saved,wrote:=scene.encode(original,scratch(16*len(text)))
        copy,loaded:=scene.decode(saved,scratch)
        again,encoded:=scene.encode(copy,scratch(len(saved)+1))
        testing.expect(t,read && wrote && loaded && encoded && saved==again,original.title)
        _,small:=scene.encode(original,scratch(8))
        testing.expect(t,!small)
    }
}

@(test)
stable_paths :: proc(t:^testing.T) {
    source :: `{projects={Pair={
        nodes=[{id=42 app="src" w=200 h=150}{id=39 app="src" w=200 h=150}]
        outputs=[{name="left" node=0 socket="out"}{name="right" node=1 socket="out"}]}}
        preview=2
        nodes=[{id=7 project="Pair"}{id=8 project="Pair"}{id=11 app="mix" w=200 h=150}]
        links=[{from=0 output="left" to=2 input="a"}{from=1 output="right" to=2 input="b"}]}`
    catalog:=[?]scene.Schema{{"src",""},{"mix","audio:a,audio:b"}}
    doc,ok:=scene.decode(source,scratch)
    if !ok {testing.expect(t,false);return}
    root,nested:=doc.root.nodes,doc.projects[0].nodes
    root[0],root[2]=root[2],root[0]
    nested[0],nested[1]=nested[1],nested[0]
    text,wrote:=scene.encode(doc,scratch(4096))
    p,built:=scene.compile(text,catalog[:],scratch)
    testing.expect(t,wrote && built && p.n==5 && p.e==2 && p.preview==0)
    if !built {return}
    for edge,i in p.edges[:p.e] {
        a,b:=p.nodes[edge.from],p.nodes[edge.to]
        testing.expect(t,a.scope==pins.node_id(0,u32(7+i)) && a.local_id==(42 if i==0 else 39))
        testing.expect(t,b.local_id==11 && edge.socket==i)
        _,_,allowed:=scene.route(a,b,edge,pins.IMAGE_OUT)
        testing.expect(t,!allowed)
    }
    doc.projects[0].outputs[1].name="left"
    _,valid:=scene.plan(doc,catalog[:],scratch)
    testing.expect(t,!valid)
}

@(test)
atomic_cable :: proc(t:^testing.T) {
    source :: `{references="id" nodes=[
        {id=1 app="fx" w=200 h=150}{id=2 app="fx" w=200 h=150}{id=3 app="fx" w=200 h=150}]
        links=[{from=1 to=2 input="in"}{from=2 to=3 input="in"}]}`
    catalog:=[?]scene.Schema{{"fx","audio:in"}}
    base,ok:=scene.decode(source,scratch)
    if !ok {testing.expect(t,false);return}
    original,planned:=scene.plan(base,catalog[:],scratch)
    testing.expect(t,planned)
    for id in ([2]u32{1,3}) {
        connection:=canvas.connection(5,pins.node_id(0,id),pins.AUDIO,pins.node_id(0,2 if id==3 else 3),pins.key(pins.AUDIO,0))
        p,valid:=scene.edit(&original,5,connection,pins.AUDIO_OUT)
        testing.expect(t,valid==(id==1))
        if valid {
            testing.expect(t,p.e==2 && p.edges[1].from==0)
            disconnect:=connection
            disconnect.kind=canvas.UNWIRE
            _,stale:=scene.edit(&original,5,disconnect,pins.AUDIO_OUT)
            testing.expect(t,!stale)
            result,removed:=scene.edit(&p,5,disconnect,pins.AUDIO_OUT)
            testing.expect(t,removed && result.e==1)
        }
        _,foreign_board:=scene.edit(&original,6,connection,pins.AUDIO_OUT)
        testing.expect(t,!foreign_board)
        testing.expect(t,base.root.links[1].from==2 && base.root.links[0].from==1)
    }
}

@(test)
child_ports :: proc(t:^testing.T) {
    text :: `{references="id" projects={instrument={
        nodes=[{id=1 app="voice" w=200 h=150}{id=2 app="delay" w=200 h=150}]
        links=[{from=1 to=2 input="in"}] outputs=[{name="mix" node=2 socket="out"}]
    }}
    nodes=[{id=7 project="instrument"}{id=8 project="instrument"}{id=9 app="output" w=200 h=150}]
    links=[{from=7 output="mix" to=9 input="in"}]}`
    catalog:=[?]scene.Schema{{"voice",""},{"delay","audio:in"},{"output","audio:in"}}
    p,ok:=scene.compile(text,catalog[:],scratch)
    if !ok {testing.expect(t,false);return}
    group:=pins.node_id(0,8)
    for local in u32(1)..=2 {
        gesture:=canvas.connection(71,pins.node_id(group,local),pins.AUDIO,pins.node_id(0,9),pins.key(pins.AUDIO,0))
        candidate,accepted:=scene.edit(&p,71,gesture,pins.AUDIO_OUT)
        testing.expect(t,accepted==(local==2))
        if !accepted {continue}
        link:=candidate.document.root.links[0]
        testing.expect(t,link.from==8 && link.output.name=="mix" && p.document.root.links[0].from==7)
        saved,wrote:=scene.encode(candidate.document,scratch(4096))
        restored,loaded:=scene.compile(saved,catalog[:],scratch)
        testing.expect(t,wrote && loaded && restored.e==3 && restored.nodes[restored.edges[2].from].scope==group)
    }
}
