// Each room has one owner for its packet bytes, decoded tables and scratch.
// The guest arena grows at a stable base. Live edits build a candidate
// while the committed room and its devices stay available.
package simulation

import cfg "direct:cart/config"

import "engine:irradiance"
import fe "computer:posix"

foreign import memory "footbag.o"
foreign memory {
    fe_wasm_arena :: proc "c" (bytes: u32) -> [^]u8 ---
}
packaged: [max(cfg.ROOM_BYTES,cfg.RESPONSE_BYTES)]u8
upload: [cfg.UPLOAD_BYTES]u8
max_draws, print_limit: u32

// The largest ordinary room and the largest editable room never coexist.
// Only an editable room can append solved faces.
local_faces: [max(cfg.ROOM_FACES,cfg.CUT_BASE_FACES+cfg.CUT_FACES)]Face
faces: [^]Face
face_count: u32

Room_Bank :: struct {
    data: []u8,
    records: [][^]u8,
    actors: []Thing_Id,
    wires: []Connection,
    faces: []Face,
    document, returning: bool,
    generation: u32,
    changes: Changes,
    grades, print_limit, max_draws: u32,
}

Preview :: struct {
    index, limit, origin, shown: u32,
    optics: [14]f32,
    free, accepted: []u8,
    delta: []byte,
    delta_size,received: u32,
    used: int,
    synced: bool,
    text: [2][cfg.RESPONSE_BYTES]u8,
    history: [cfg.RESPONSE_BYTES]u8,
    contacts: [cfg.RESPONSE_BYTES/48]Face,
    contact_pages: [(cfg.RESPONSE_BYTES/48*4+CONTACT_GROUP-1)/CONTACT_GROUP]Span,
    palette: Palette_Storage,
}
preview: ^Preview
Room_Arena :: struct { used: u32 }
arena: Room_Arena

in_document :: proc() -> bool { return preview != nil && room == preview.index }

mount_document :: proc(h: fe.Host, index, limit: u32) -> bool {
    memory := fe_wasm_arena(size_of(Preview))
    if memory == nil { return false }
    p := cast(^Preview)memory
    p.index, p.limit, p.used = index, min(limit,0x7fffffff), 0
    p.origin, p.shown, p.synced = 0, 0, false
    p.free,p.accepted = nil,nil
    if !read_document(h,p) || !load_palette(h,&p.palette) { return false }
    preview = p
    return true
}

read_document :: proc(h: fe.Host, p: ^Preview) -> bool {
    arena = {used=size_of(Preview)}
    doc = {
        text={source=p.text[0][:], draft=p.text[1][:], work=packaged[:cfg.RESPONSE_BYTES]},
        history={bytes=p.history[:]},
    }
    n := read_chunks(h,"mnt/document",doc.source)
    if n == 0 { n = read_chunks(h,"mnt/source",doc.source) }
    if n <= 0 { return false }
    doc.size = u32(n)
    return parse_document(source())
}

// Reuse both banks across portals. An unsaved map keeps its lease while
// other packaged rooms remain playable. Loose files grant no siblings.
follow_document :: proc(h: fe.Host, index: u32) -> bool {
    p := preview
    if p == nil || p.index == index || unsaved() { return true }
    if fe.select_document(h,string(room_name(index))) != .None { return true }
    p.index, p.used, p.origin, p.shown, p.synced = index, 0, 0, 0, false
    return read_document(h,p)
}

room_bank :: proc(index: u32, revising: bool) -> Room_Bank {
    p := preview
    b := Room_Bank{grades=len(cfg.grades),print_limit=print_limit,max_draws=max_draws}
    if !revising {
        optics_ready = false
        group_set.views.views,group_set.shadows.views=nil,nil
        group_set.count=0
        optics_batches, optics_history, optics_count = nil,nil,0
        optics_cameras,optics_projectors = {},{}
        rig_active=false
        light_rows = nil
        close_dynamics()
        reset_shop()
        clear_registers()
        // Room-owned slices expire together. A live document revision keeps
        // the arena and must preserve its players, canvas and audio state.
        party.others,party.visible=nil,nil
        card_seats,studio_pending=nil,nil
        studio_count,monitor_owner=0,0
        studio_return={}
        // Remember that a screen needs closing if the new room has none.
        // Its empty extent also forces a full view for a reused board ID.
        workspace={visible=workspace.visible}
        contact_rows,contact_list,contact_count=nil,nil,0
        acoustics={}
        acoustic_vertices,acoustic_indices=nil,nil
        pool,arena,things = {},{},{}
        coat_geometry = {}
        boards,board = nil,&offline_board
        offline_board = {}
    }
    if p != nil && !revising {
        // A map change ends the device and roster lifetimes. Retain only
        // the committed image of a leased document across a side trip.
        arena = {used = doc.pool_end}
        if p.used > 0 {
            kept := cast([^]byte)room_memory(u32(p.used))
            if kept == nil { return {} }
            copy(kept[:p.used],p.accepted[:p.used])
            p.accepted = kept[:p.used]
        } else { p.accepted = nil }
        p.free,p.synced = nil,false
        p.delta,p.delta_size,p.received = nil,0,0
    }
    if p != nil && index == p.index {
        b.document, b.returning = true, !revising && p.used != 0
        b.data = b.returning ? p.accepted[:p.used] : p.free
        b.faces = p.contacts[:]
    } else {
        b.data = packaged[:]
        b.faces = local_faces[:cfg.ROOM_FACES]
    }
    return b
}

accept_preview :: proc(bytes: int) {
    p := preview
    p.free, p.accepted = p.accepted, p.free
    p.used = bytes+size_of(p.optics)
    for &v,i in p.optics { v = float_at(raw_data(p.accepted),4*u32(i)) }
}

room_memory :: proc(bytes: u32) -> rawptr {
    start := (u64(arena.used)+7) &~ 7
    end := start+u64(bytes)
    if end > u64(max(u32)) { return nil }
    base := fe_wasm_arena(u32(end))
    if base == nil { return nil }
    arena.used = u32(end)
    return base[start:]
}

has_cuts :: proc(index: u32) -> bool {
    for cut in cutters.items { if cut.id != 0 && cut.room == index { return true } }
    return false
}

room_arena :: proc(document: bool, index: u32) -> bool {
    retained = nil
    if !document && has_cuts(index) {
        // Size the solver for this room's largest brush. A tiny service
        // opening should not reserve the largest mesh in another map.
        source_words, cut_words := 0,0
        for &brush in cut_brushes {
            if brush.room == index { source_words = max(source_words,len(brush.cells),int(brush.count)*32) }
        }
        for &cut in cutters.items { if cut.room == index { cut_words += len(cut.data) } }
        words := 16*(source_words+cut_words)
        if words > 4*cfg.CUT_WORDS { return false }
        total := size_of(Cut_Memory)+size_of(f64)*words
        retained = cast(^Cut_Memory)room_memory(u32(total))
        if retained == nil { return false }
        retained.workspace = (cast([^]f64)((cast([^]Cut_Memory)retained)[1:]))[:words]
    }
    return true
}

// The two revision banks hold ordered handles into the same thing pool.
// Geometry and connections are variable-length resources, not entity kinds.
Room_Pool :: struct {
    blocks: []Contact_Block,
    live: int,
    vpls: []irradiance.Light,
    views: [2]Room_View,
    records: [][^]byte,
    machines: []^Mill_Memory,
    sockets: []^Board,
    instances: []Instances,
    compact: []u8,
    coverage: []u32,
    modified, moved: []bool,
}
pool: Room_Pool

// Try for a quarter of spare space, then retry with the exact count.
room_reserve :: proc(rows: ^[]$T, count, limit: u32) -> bool {
    if count > limit { return false }
    if count <= u32(len(rows^)) { return true }
    if u64(count)*size_of(T) > 0x7fffffff { return false }
    n := u32(min(u64(limit),u64(count)+max(8,u64(count)/4),0x7fffffff/size_of(T)))
    ptr := cast([^]T)room_memory(n*size_of(T))
    if ptr == nil && n > count {
        n = count
        ptr = cast([^]T)room_memory(n*size_of(T))
    }
    if ptr == nil { return false }
    rows^ = ptr[:n]
    return true
}

// Slices retain capacity between edits. Writers replace the candidate in
// full, so growing a slice never needs to copy a partly decoded record.
entity_slots :: proc(bank: ^Room_Bank,image: ^Room_Image,count: u32) -> bool {
    v := &pool.views[1-pool.live]
    n := image.slots
    // FBRA reserves owner indices 0 and 1. The slot count is a u16.
    if !room_reserve(&v.actors,count,65534) ||
       !room_reserve(&pool.records,count,65534) ||
       !room_reserve(&pool.machines,count,65534) ||
       !room_reserve(&v.wires,image.links,0x7fffffff/WIRE_BYTES) ||
       !room_reserve(&v.meshes,n,65535) || !room_reserve(&v.dirty,n,65535) ||
       !room_reserve(&v.land,n,65535) || !room_reserve(&v.sweeps,n,65535) ||
       !room_reserve(&pool.instances,n,65535) || !room_reserve(&pool.coverage,n,65535) ||
       !room_reserve(&pool.modified,n,65535) || !room_reserve(&pool.moved,n,65535) { return false }
    bank.actors,bank.records,bank.wires = v.actors,pool.records,v.wires
    image.meshes,image.land,image.instances = v.meshes[:n],v.land[:n],pool.instances[:n]
    for &m in image.meshes { m = {} }
    return true
}

preview_space :: proc(bank: ^Room_Bank, size: u32) -> bool {
    if size > preview.limit { return false }
    if size > u32(len(preview.free)) {
        if !room_reserve(&preview.free,size,preview.limit) { return false }
        preview.synced = false
    }
    bank.data = preview.free
    return true
}
