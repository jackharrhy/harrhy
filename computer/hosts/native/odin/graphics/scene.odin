package graphics

import "core:slice"

Layer_Draw :: struct { kind: Layer, index: u32 }
Slug_Batch :: struct {
    first_instance, instance_count, clear_to_paper, paper_id: u32,
    width, height, medium, paper_rgba8: u32,
    pens: [8]u32,
}
Slug :: struct {
    geom_dirty, draw_dirty: u32,
    curve_count, band_words, band_dir_words, shape_count, clip_count, instance_count: u32,
    offsets: [4]u32,
    data: [6][]byte,
    fixed: [3][]byte,
    fixed_shapes: u32,
    private_sizes: [3]u32,
    batches: []Slug_Batch,
}
Route :: struct { handle, epoch, kind: u32, u: [6]u32, text: []byte }
Viewport :: struct { handle, epoch, width, height, dpr: u32 }
Control :: struct { port, op, handle, arg0, arg1, arg2: u32 }
Scene :: struct {
    slug: Slug,
    ops: []Layer_Draw,
    composites: []Composite,
    routes: []Route,
    viewports: []Viewport,
    controls: []Control,
    dirty: bool,
}

@(private)
free_scene :: proc(s: ^Scene) {
    delete(s.slug.batches)
    for b in s.slug.data { delete(b) }
    for b in s.slug.fixed { delete(b) }
    for r in s.routes { delete(r.text) }
    delete(s.ops)
    delete(s.composites)
    delete(s.routes)
    delete(s.viewports)
    delete(s.controls)
    s^ = {}
}

@(private)
snapshot :: proc(dst: ^[]byte, memory: []byte, start, length: int) -> bool {
    if length == 0 { return true }
    if start > len(memory) || length > len(memory)-start { return false }
    data, err := slice.clone(memory[start:][:length])
    if err != nil { return false }
    dst^ = data
    return true
}

@(private)
allocate :: proc(dst: ^[]$T, count: u32) -> bool {
    if count == 0 { return true }
    data, err := make([]T,int(count))
    if err != nil { return false }
    dst^ = data
    return true
}

// tx_scene in the pinned validator produces this little-endian directory.
// Resolve all offsets while the Wasm store is borrowed. Only changed Slug
// regions are copied, so a static font stays resident on the device.
@(private)
scene :: proc(s: ^Scene, memory, data: []byte, parent: bool) -> string {
    s.dirty = word(data,12) != 0
    g := &s.slug
    g.geom_dirty,g.draw_dirty = word(data,16),word(data,20)
    ops, comps, batches := word(data,24),word(data,28),word(data,32)
    routes, vps, controls := word(data,36),word(data,40),word(data,44)
    if !parent && (routes|vps|controls) != 0 { return "unexpected Stage B output" }
    length := 104+int(ops)*8+int(comps)*76+int(batches)*64+int(routes)*44+int(vps)*20+int(controls)*24
    if length != len(data) { return "invalid scene directory length" }
    if !allocate(&s.ops,ops) || !allocate(&s.composites,comps) || !allocate(&g.batches,batches) ||
       !allocate(&s.routes,routes) || !allocate(&s.viewports,vps) || !allocate(&s.controls,controls) { return NO_MEMORY }
    if g.geom_dirty != 0 || g.draw_dirty != 0 {
        g.curve_count,g.shape_count,g.band_words = word(data,48),word(data,52),word(data,56)
        g.clip_count,g.instance_count,g.band_dir_words = word(data,60),word(data,64),word(data,80)
        p := Pool{g.curve_count,g.shape_count,g.band_words,g.clip_count,g.instance_count,
                  word(data,68),word(data,72),word(data,76),g.geom_dirty != 0,g.draw_dirty != 0}
        spans: Delta
        if !delta(p,&spans) { return "invalid vector pool length" }
        bases := [6]u32{word(data,84),word(data,88),word(data,92),word(data,92),word(data,96),word(data,100)}
        if p.curve_from>p.curves || p.shape_from>p.shapes || p.shapes>g.band_dir_words ||
           g.band_dir_words>p.band_from || p.band_from>p.bands {return "invalid Slug prefix"}
        g.fixed_shapes=p.shape_from
        g.private_sizes={(p.curves-p.curve_from)*24,(g.band_dir_words-p.shape_from+p.bands-p.band_from)*4,(p.shapes-p.shape_from)*32}
        if g.geom_dirty==2 {
            sizes:=[3]int{int(p.curve_from)*24,int(p.band_from)*4 if p.shape_from!=0 else 0,int(p.shape_from)*32}
            sources:=[3]u32{bases[0],bases[2],bases[1]}
            for n,i in sizes {
                if !snapshot(&g.fixed[i],memory,int(sources[i]),n) {return "invalid fixed Slug data"}
            }
            if p.shape_from!=0 {
                for &b in g.fixed[1][p.shape_from*4:g.band_dir_words*4] {b=0}
            }
        }
        for span,i in spans {
            if i < len(g.offsets) { g.offsets[i] = (g.band_dir_words-p.shape_from)*4 if i==3 else 0 }
            if !snapshot(&g.data[i],memory,int(bases[i])+int(span.offset),int(span.count)) {
                return "invalid or unavailable vector pool range"
            }
        }
    }

    cursor := 104
    for &op in s.ops {
        op = {layer(word(data,cursor)),word(data,cursor+4)}
        if op.kind == .Invalid || op.index >= (batches if op.kind == .Slug else comps) {
            return "invalid ordered draw"
        }
        cursor += 8
    }
    for &c in s.composites {
        b := data[cursor:][:76]
        c.handle,c.filter,c.epoch = word(b,0),word(b,4),word(b,8)
        c.src_x,c.src_y,c.src_w,c.src_h = word(b,12),word(b,16),word(b,20),word(b,24)
        c.dst_x,c.dst_y,c.dst_w,c.dst_h = i32(word(b,28)),i32(word(b,32)),word(b,36),word(b,40)
        c.clip_x,c.clip_y,c.clip_w,c.clip_h = i32(word(b,44)),i32(word(b,48)),word(b,52),word(b,56)
        if fragment(c.filter) != 0 { for &f,j in c.args { f = number(b,60+j*4) } }
        cursor += 76
    }
    for &batch in g.batches {
        b := data[cursor:][:64]
        batch.first_instance,batch.instance_count = word(b,0),word(b,4)
        if batch.first_instance > g.instance_count || batch.instance_count > g.instance_count-batch.first_instance {
            return "invalid Slug instance range"
        }
        batch.clear_to_paper,batch.paper_id = word(b,8),word(b,12)
        batch.width,batch.height,batch.medium,batch.paper_rgba8 = word(b,16),word(b,20),word(b,24),word(b,28)
        for &pen,j in batch.pens { pen = word(b,32+j*4) }
        cursor += 64
    }
    for &route in s.routes {
        b := data[cursor:][:44]
        route.handle,route.epoch,route.kind = word(b,0),word(b,4),word(b,8)
        for &n,j in route.u { n = word(b,12+j*4) }
        if !snapshot(&route.text,memory,int(word(b,36)),int(word(b,40))) { return "invalid or unavailable route text" }
        cursor += 44
    }
    for &vp in s.viewports {
        b := data[cursor:][:20]
        vp = {word(b,0),word(b,4),word(b,8),word(b,12),word(b,16)}
        cursor += 20
    }
    for &c in s.controls {
        b := data[cursor:][:24]
        c = {word(b,0),word(b,4),word(b,8),word(b,12),word(b,16),word(b,20)}
        cursor += 24
    }
    return ""
}

committed :: proc(r: ^Recording, memory: []byte, staging, directory, caps, prepared, count: u32,
                  parent: bool, trace: ^Trace, tick: u32, out: ^Submission) -> (error: string) {
    out^ = {}
    begin, at := int(staging), int(directory)
    if begin > at || at > len(memory)-104 { return "missing validator scene" }
    data := memory[at:]
    size, length, index := int(word(data,0)),int(word(data,4)),int(word(data,8))
    if size < 104 || size > len(data) || length+index > at-begin { return "invalid validator ranges" }
    tx := memory[begin:][:length]
    rows := memory[begin+length:][:index]
    s: Submission
    if err := compile(r,rows,tx,caps,prepared,count,parent,&s,trace,tick); err != "" { return err }
    if err := scene(&r.scene,memory,data[:size],parent); err != "" {
        release(r)
        return err
    }
    s.scene = r.scene
    s.tx_length = u32(length)
    s.idle = s.idle && !s.scene.dirty && s.scene.slug.geom_dirty == 0 && s.scene.slug.draw_dirty == 0 &&
             len(s.scene.routes)+len(s.scene.viewports)+len(s.scene.controls) == 0
    out^ = s
    return ""
}
