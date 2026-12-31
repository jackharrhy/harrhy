package graphics

// Same limits as the validator's draw and surface tables. Keep only the
// small draw list across repaints. It has no pointers back into a recording.
Glyph :: struct {
    uniforms: [20]u32,
    first, count, width, height, clear: u32,
}

Layers :: struct {
    order: [dynamic]Layer_Draw,
    surfaces: [dynamic]Composite,
    glyphs: [32]Glyph,
    ports: [dynamic]i32,
    storage: [5]u32,
    slots: [6]u32,
    draws, images, batches, paper: u32,
    clear: bool,
}

SLUG_SLOT :: [6]u32{0,2,1,1,3,4}

slug_sizes :: proc(s: ^Slug) -> [5]u64 {
    return {u64(s.curve_count)*24,u64(s.band_words)*4,u64(s.shape_count)*32,u64(s.clip_count)*16,u64(s.instance_count)*40}
}

valid_updates :: proc(s: ^Slug) -> bool {
    sizes := slug_sizes(s)
    for n in sizes { if n > u64(max(u32)) { return false } }
    slots := SLUG_SLOT
    for data,i in s.data {
        if len(data) == 0 { continue }
        offset := s.offsets[i] if i < 4 else 0
        capacity := u32(sizes[slots[i]])
        if offset%4 != 0 || len(data)%4 != 0 || offset > capacity || len(data) > int(capacity-offset) {
            return false
        }
    }
    return true
}

// Validate the entire replacement before publishing even the first batch.
// A partial vector pool update can leave all the previous draw calls live.
retain :: proc(l: ^Layers, s: ^Scene, world: bool) -> bool {
    g := &s.slug
    if len(g.batches) > len(l.glyphs) || !valid_updates(g) { return false }
    for b in g.batches {
        if b.first_instance > g.instance_count || b.instance_count > g.instance_count-b.first_instance { return false }
    }
    replace := s.dirty || world
    batches := u32(len(g.batches)) if g.draw_dirty != 0 else l.batches
    order := s.ops if replace else l.order[:l.draws]
    images := u32(len(s.composites)) if replace else l.images
    for op in order {
        switch op.kind {
        case .Invalid: return false
        case .Slug: if op.index >= batches { return false }
        case .Surface: if op.index >= images { return false }
        }
    }
    l.slots = SLUG_SLOT
    for n,i in slug_sizes(g) { l.storage[i] = max(l.storage[i],u32(n),64) }
    if g.draw_dirty != 0 {
        l.batches = batches
        for &b,i in g.batches {
            glyph := &l.glyphs[i]
            glyph.first,glyph.count,glyph.width,glyph.height = b.first_instance,b.instance_count,b.width,b.height
            glyph.clear = b.clear_to_paper
            words := &glyph.uniforms
            words[4],words[5],words[6],words[7] = g.curve_count,g.band_words,g.shape_count,g.clip_count
            words[8],words[9] = glyph.first+glyph.count,b.paper_rgba8
            words[10] = g.fixed_shapes
            copy(words[12:],b.pens[:])
        }
    }
    if replace {
        if resize(&l.order,len(s.ops)) != nil || resize(&l.surfaces,len(s.composites)) != nil ||
           resize(&l.ports,len(s.composites)) != nil { return false }
        l.draws = u32(copy(l.order[:],s.ops))
        l.images = u32(copy(l.surfaces[:],s.composites))
    }
    l.clear = false
    if l.draws > 0 && l.order[0].kind == .Slug {
        b := &l.glyphs[l.order[0].index]
        l.clear,l.paper = b.clear != 0,b.uniforms[9]
    }
    return true
}

// Recompute the parts that depend on the output, including the identity of
// every imported pane. A retained handle alone cannot identify a new epoch.
paint :: proc(l: ^Layers, pixels: [2]u32, dpr: u32, imports: [][2]u32) {
    w,h := f32(pixels.x),f32(pixels.y)
    scale := f32(dpr)/100
    for &g in l.glyphs[:l.batches] {
        x,y := scale,scale
        if min(g.width,g.height) > 0 { x,y = w/(f32(g.width)*0.1),h/(f32(g.height)*0.1) }
        sizes := transmute([4]u32)[4]f32{w,h,x,y}
        copy(g.uniforms[:4],sizes[:])
    }
    for c,i in l.surfaces[:l.images] {
        l.ports[i] = -1
        if c.handle == 0 || c.epoch == 0 { continue }
        if c.filter&IMPORT == 0 { continue }
        for key,j in imports {
            if key.x == c.handle && key.y == c.epoch {
                l.ports[i] = i32(j)
                break
            }
        }
    }
}

release_layers :: proc(l: ^Layers) {
    delete(l.order)
    delete(l.surfaces)
    delete(l.ports)
    l^ = {}
}
