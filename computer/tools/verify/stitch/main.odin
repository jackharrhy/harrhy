package main

import "core:fmt"
import "core:os"
import "core:strings"
import p "../../../shared/project"
import "../../../sdk/odin/pins"
import "../../../sdk/odin/canvas"
import "../../../core/assets"
import kv "../../../sdk/odin/kv3"

memory :: proc(n:int)->[]byte {return make([]byte,n,context.temp_allocator)}

catalog:[dynamic]p.Schema
flags:map[string]u32

read_catalog :: proc(doc:p.Document) {
    for i:=-1;i<len(doc.projects);i+=1 {
        d:=doc.root if i<0 else doc.projects[i]
        for n in d.nodes {
            if n.app=="" || n.app in flags {continue}
            path:=fmt.tprintf("carts/%s/cart.kv3",n.app)
            raw,err:=os.read_entire_file(path,context.temp_allocator)
            assert(err==nil)
            root:=kv.parse(string(raw),memory(len(raw)*size_of(kv.Value)))
            assert(root!=nil)
            props:=[2]assets.Property{{"id",kv.text(kv.get(root,"id"))},{"flags",kv.text(kv.get(root,"flags"))}}
            description,why:=assets.describe_properties(props[:])
            assert(why=="" && description.info.id==n.app)
            append(&catalog,p.Schema{n.app,description.inputs})
            flags[n.app]=description.info.flags
        }
    }
}

save :: proc(doc:p.Document)->string {
    for size:=1024;size<=1<<20;size*=2 {
        if text,ok:=p.encode(doc,memory(size));ok {return text}
    }
    panic("cannot encode project")
}

inspect :: proc(doc:p.Document)->string {
    plan,ok:=p.plan(doc,catalog[:],memory)
    assert(ok && plan.n==11 && plan.e==10 && plan.used==4)
    b:strings.Builder
    defer strings.builder_destroy(&b)
    for group in plan.instances[:plan.used] {
        fmt.sbprintf(&b,"project %d parent %d %s\n",group.id,group.parent,group.name)
    }
    for n in plan.nodes[:plan.n] {
        fmt.sbprintf(&b,"node %d in %d local %d %s %s\n",n.id,n.scope,n.local_id,n.app,n.terminal)
    }
    for e in plan.edges[:plan.e] {
        src,dst:=plan.nodes[e.from],plan.nodes[e.to]
        pin,sink,valid:=p.route(src,dst,e,flags[src.app])
        assert(valid)
        _,label:=pins.port(dst.layout,u32(e.socket))
        fmt.sbprintf(&b,"%s[%d].%d -> %s[%d].%s (%v)\n",src.app,src.id,e.output,dst.app,dst.id,label,pins.kind(pin,sink))
    }
    return strings.clone(strings.to_string(b),context.temp_allocator)
}

main :: proc() {
    lua_doc:=from_lua(#load("projection.lua",string))
    kv_doc,ok:=p.decode(#load("../../../carts/stitch/projection.kv3",string),memory)
    assert(ok)
    read_catalog(kv_doc)
    text:=save(lua_doc)
    assert(text==save(kv_doc))
    reloaded,loaded:=p.decode(text,memory)
    assert(loaded && save(reloaded)==text)
    result:=inspect(lua_doc)
    assert(result==inspect(reloaded) && result==inspect(kv_doc))
    fmt.print(result)
    assert(os.write_entire_file("target/stitch/projection.kv3",transmute([]byte)text)==nil)
    base,built:=p.plan(lua_doc,catalog[:],memory)
    assert(built)
    board:u32=71
    prism:=pins.node_id(0,2)
    speakers:=pins.node_id(0,4)
    input:=pins.key(pins.AUDIO,0)
    change:=canvas.connection(board,prism,pins.AUDIO,speakers,input)
    packet:=transmute([size_of(canvas.Change)]byte)change
    assert(canvas.batch(packet[:]))
    updated,accepted:=p.edit(&base,board,canvas.record(packet[:]),flags["prism"])
    assert(accepted && updated.e==10 && save(base.document)==text)
    view_check(&base,&updated,change)
    after:=save(updated.document)
    assert(after!=text)
    peer,started:=p.plan(reloaded,catalog[:],memory)
    assert(started)
    replica,replicated:=p.edit(&peer,board,canvas.record(packet[:]),flags["prism"])
    assert(replicated && save(replica.document)==after)
    replay,decoded:=p.decode(after,memory)
    assert(decoded && inspect(replay)==inspect(updated.document))
    assert(os.write_entire_file("target/stitch/edited.kv3",transmute([]byte)after)==nil)
    fmt.println("Canvas rewired Monitor to Prism and reopened the edit without evaluating Lua")
    fmt.println("Lua, KV3 and saved project agree on layout, nesting, typed routes and terminals")
}
