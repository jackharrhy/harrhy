package main

import "core:testing"
import "core:strings"
import "core:fmt"
import host "../../../core/kv3"
import "../../../core/kv3/schema"
import "engine:mapedit"
import "engine:mapdata"
import "engine:source"
import "engine:lighting"
import "engine:actors"
import "engine:archive"
import kv "computer:kv3"

@(test)
launch_options :: proc(t: ^testing.T) {
    context.allocator = context.temp_allocator
    defaults, valid := mapdata.decode_launch(nil)
    testing.expect(t, valid && defaults == mapdata.DEFAULT_OPTIONS)
    packet, ok := source.launch(`{players=3 viewer=2 spawn_seed=0 start_marker=6619 hosted=true}`)
    testing.expect(t, ok && packet == mapdata.session_launch(3, 2, 0, 6619, true))
    opts, parsed := mapdata.decode_launch(packet[:])
    testing.expect(t, parsed && opts.has_seed && opts.seed == 0 && opts.marker == 6619 && opts.hosted)
    for bad in ([?]string{`{viewer=1}`, `{players=1 viewer=0}`, `{players=1 viewer=2}`,
                          `{spawn_seed=4294967296}`, `{start_marker=-1}`, `{hosted=1}`}) {
        _, accepted := source.launch(bad)
        testing.expect(t, !accepted, bad)
    }
    for i in ([?]int{0, 8, 20, 21, 22, 23}) {
        broken := packet
        broken[i] = 255
        _, accepted := mapdata.decode_launch(broken[:])
        testing.expect(t, !accepted)
    }
    _, short_ok := mapdata.decode_launch(packet[:55])
    testing.expect(t, !short_ok)
    named, named_ok := source.launch(`{mode="abc"}`)
    mode, mode_ok := mapdata.decode_launch(named[:])
    testing.expect(t, named_ok && mode_ok && mode.mode == "abc" && !mode.has_seed)
}

@(test)
mount_errors :: proc(t: ^testing.T) {
    context.allocator = context.temp_allocator
    doc := mapedit.Source{pool = make([]byte, 65536)}
    duplicate := `{brushes=[{id=2 kind="box"} {id=2 kind="box"}]}`
    ok, overflow := mapedit.mount(&doc, transmute([]byte)duplicate)
    testing.expect(t, !ok && !overflow)
    doc.pool = doc.pool[:16]
    small_ok, exhausted := mapedit.mount(&doc, transmute([]byte)duplicate)
    testing.expect(t, !small_ok && exhausted)
}

@(test)
light_transactions :: proc(t: ^testing.T) {
    context.allocator = context.temp_allocator
    src := `{brushes=[
        {id=1 kind="light" energy=1}
        // untouched
        {id=2 kind="light" color=color(1,1,1,1) range=9}
    ] wires=[]}`
    doc := mapedit.Source{
        source = make([]byte, 2048), draft = make([]byte, 2048),
        pool = make([]byte, 65536), work = make([]byte, 8192),
        size = u32(len(src)),
    }
    copy(doc.source, src)
    ok, _ := mapedit.mount(&doc, doc.source[:doc.size])
    testing.expect(t, ok)
    if !ok { return }
    for field, i in ([?]mapdata.Light_Field{.energy, .color, .range, .energy}) {
        before := doc.index.fixtures[0 if i == 0 || i == 3 else 1]
        spec := before.spec
        #partial switch field {
        case .energy: spec.energy = 10.25 if i == 0 else 2
        case .color: spec.color = {0.25, 0.5, 1, 1}
        case .range: spec.range = 16.5
        }
        change := mapedit.lamp(&doc, before.id, spec, field)
        edit := mapedit.brush_edit(&doc, doc.draft[:change.used], int(change.begin)+1, int(change.end)-1)
        testing.expect(t, edit.fixture != nil)
        if edit.fixture == nil { return }
        testing.expect(t, edit.fixture^ == before && edit.spec == spec)
        for &b in doc.work { b = 0xff }
        mapedit.install_brush(&doc, &edit)
        doc.source, doc.draft = doc.draft, doc.source
        doc.size = change.used
        testing.expect(t, edit.fixture.spec == spec && doc.source[doc.tail] == ']')
    }
    testing.expect(t, strings.contains(string(doc.source[:doc.size]), "// untouched"))
    check := mapedit.Source{pool = make([]byte, 65536)}
    valid, _ := mapedit.mount(&check, doc.source[:doc.size])
    testing.expect(t, valid && check.index.fixtures[0] == doc.index.fixtures[0] &&
                     check.index.fixtures[1] == doc.index.fixtures[1])
}

@(test)
schemas :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    meta,err:=host.parse(#load("../../../schemas/fschema.fschema",string))
    testing.expect(t,err.line==0)
    rules,e:=host.parse(#load("../../../schemas/fmap.fschema",string))
    testing.expect(t,e.line==0)
    for issue in schema.validate(rules,meta) { testing.expect(t,false,issue.message) }
    for input in ([?]string{
        #load("../../../../games/world/data/maps/workshop/map.fmap",string),
        #load("../../../../games/world/data/maps/loft/map.fmap",string),
        `{world={} brushes=[] wires=[{mode="patch" id="patch_4_1" from_brush=2 to_brush=4 inlet=1}]}`,
    }) {
        doc,fault:=host.parse(input)
        testing.expect(t,fault.line==0)
        for issue in schema.validate(doc,rules) { testing.expect(t,false,issue.message) }
    }
}

@(test)
readers :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    storage:=make([]byte,65536)
    for bad in ([?]string{`{kind="box" "kind"="light"}`,`{a=[{b=1 b=2}]}`}) {
        _,e:=host.parse(bad)
        testing.expect(t,e.line!=0 && kv.parse(bad,storage)==nil)
    }
    // Wide dictionaries use a separate duplicate check in the SDK.
    wide := "{"
    for i in 0..<64 { wide = fmt.aprintf("%s key%d=%d", wide, i, i) }
    for suffix, i in ([?]string{"}", " key42=7}"}) {
        input := strings.concatenate({wide, suffix})
        _, err := host.parse(input)
        testing.expect(t, (err.line == 0) == (i == 0))
        testing.expect(t, (kv.parse(input, storage) != nil) == (i == 0))
    }
    for extra,i in ([?]string{
        `color="#FF0033" energy=2`, `light_type="spot"`, `light_type="rectangle" emitter_width=1 emitter_depth=1`,
        `light_type="tube" emitter_length=3`, `light_type="directional"`,
        `range=0`,`energy="2"`,`shadows=1`,`spot_angle=180`,`light_type="rectangle"`,`light_type="tube"`,`light_type="bad"`,
    }) {
        lamp:=fmt.aprintf(`{{ id=4 kind="light" pos=vec3(1,2,3) %s }}`,extra)
        d,err:=host.parse(lamp)
        testing.expect(t,err.line==0)
        e,issue:=lighting.read_emitter(d)
        src:=fmt.aprintf(`{{brushes=[%s]}}`,lamp)
        doc:=mapedit.Source{pool=storage}
        ok,overflow:=mapedit.mount(&doc,transmute([]byte)src)
        testing.expect(t,!overflow && ok==(issue=="") && ok==(i<5),extra)
        if ok {
            testing.expect(t,doc.index.fixtures[0].spec==e.spec)
            if i==0 { testing.expect(t,lighting.lamp(e).energy==2) }
        }
    }
}

@(test)
patch_readers :: proc(t: ^testing.T) {
    context.allocator = context.temp_allocator
    storage := make([]byte, 65536)
    for extra, i in ([?]string{"", "tap=4 level=127 master=0", "tap=5", "level=128", "master=-2", "level=true"}) {
        patch := fmt.aprintf(`{{mode="patch" id="p" from_brush=2 to_brush=4 inlet=1 %s}}`, extra)
        doc, e := host.parse(patch)
        testing.expect(t, e.line == 0)
        p, error := mapdata.read_patch(source.Record{doc, 0}, source.field)
        if i == 0 { testing.expect(t, p.level == -1 && p.master == -1 && p.tap == 0) }
        input := fmt.aprintf(`{{brushes=[] wires=[%s]}}`, patch)
        game := mapedit.Source{pool=storage}
        ok, overflow := mapedit.mount(&game, transmute([]byte)input)
        testing.expect(t, !overflow && ok == (error == "") && ok == (i < 2), extra)
    }
}

@(test)
studio_wires :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    src:=`{brushes=[] wires=[{mode="bus" from_brush=3 to_brush=4} {mode="patch" id="p" from_brush=2 to_brush=4 inlet=1}]}`
    doc:=mapedit.Source{pool=make([]byte,65536),source=transmute([]byte)src,size=u32(len(src)),draft=make([]byte,2048)}
    ok,_:=mapedit.mount(&doc,doc.source)
    testing.expect(t,ok && len(doc.index.connections)==2)
    save:=mapedit.patch_begin(&doc)
    testing.expect(t,mapedit.disconnect(&doc,&save,doc.index.connections[1]))
    testing.expect(t,mapedit.patch_list(&doc,&save))
    mapedit.write_patch(&save,4,{source=7,tap=2,level=33,master=77},1,true)
    n,valid:=mapedit.patch_end(&doc,&save)
    testing.expect(t,valid && strings.contains(string(doc.draft[:n]),`mode="bus" from_brush=3`))
    ok,_=mapedit.mount(&doc,doc.draft[:n])
    testing.expect(t,ok && doc.index.connections[1].from==7)
    d,e:=host.parse(string(doc.draft[:n]))
    testing.expect(t,e.line==0,e.message)
    a:=host.get(d,0,"wires")
    patch:=d[a+1].next
    wire:host.Builder
    array:=host.begin(&wire,"",.Array)
    host.put_tree(&wire,"",d,patch)
    host.finish(&wire,array)
    graph:=[]actors.Endpoint{{id=7,kind=.Panel,flags=archive.PANEL_SYNTH},{id=4,kind=.Panel,flags=archive.PANEL_SUM}}
    bytes,issue:=actors.connect(nil,graph,wire.nodes[:],nil,nil)
    testing.expect(t,issue=="" && len(bytes)==archive.WIRE_BYTES,issue)
    if len(bytes)==archive.WIRE_BYTES {
        testing.expect(t,u32(transmute(u32le)(cast(^[4]byte)&bytes[8])^)==archive.PATCH_BUS+8+2+34*64+78*16384)
    }
}
