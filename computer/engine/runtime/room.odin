// Read FBRA into temporary metadata. Every span borrows the candidate bank.
// A rejected room must leave all live views, actors and contacts untouched.
package simulation

import cfg "direct:cart/config"

import le "core:encoding/endian"
import "engine:irradiance"
import "computer:draw"
import "engine:archive"

HEADER :: archive.HEADER

game_mesh :: archive.game_mesh
surface :: archive.surface
resource :: archive.resource
image_index :: archive.resource_index
is_resource :: archive.is_resource
FONT_TEXTURE :: 1+u32(archive.Resource.Font)
CRT_TEXTURE :: 1+u32(archive.Resource.Board)
SKY_IMAGE :: 1+u32(archive.Resource.Panorama)

tile_texture :: proc(id:u32) -> bool {
    return is_resource(id,.Tile) && image_index(id)<cfg.ROOM_TILES
}

SWEEP_MESH     :: archive.SWEEP_MESH
DRAPE_MESH     :: archive.DRAPE_MESH
FIELD_MESH     :: archive.FIELD_MESH
INSTANCE_GROUP :: archive.INSTANCE_GROUP
ROOM_GROUND    :: archive.ROOM_GROUND
ROOM_SUN       :: archive.ROOM_SUN
INSTANCE_BYTES :: size_of(draw.Instance)
PRINT_STRIDE   :: 4*cfg.PRINT_WIDTH

Room_Image :: struct {
    wear: []u8,
    wear_width: u32,
    lighting: []f64,
    header, wires, palette: [^]u8,
    markers: []u8,
    records: [][^]u8,
    flags, links, faces, sun, prints, draws: u32,
    fields, groups, slots: u32,
    land: []Height_Field,
    instances: []Instances,
    meshes: []Mesh,
    contacts: Contact_Table,
}

take :: proc(src: ^[]u8, n: u32) -> ([^]u8, bool) {
    if n > u32(len(src^)) { return nil, false }
    start := raw_data(src^)
    src^ = src^[n:]
    return start, true
}

take_word :: proc(src: ^[]u8) -> (value: u32, ok: bool) {
    p := take(src,4) or_return
    return word_at(p), true
}

room_actors :: proc(src: ^[]u8, image: ^Room_Image) -> bool {
    for &record in image.records {
        record = take(src,ACTOR_BYTES) or_return
        switch word_at(record,4) {
        case u32(Entity_Kind.Board):
            if word_at(record,8) & archive.PANEL_BUS != 0 {
                config := take(src,u32(archive.bus_bytes(word_at(record,8)))) or_return
                if config[archive.BUS_CONFIG-1] != 0 { return false }
                switches, initial, n := word_at(config), word_at(config,4), word_at(config,8)
                if switches > 32 || u64(initial)>>switches != 0 || n > archive.ROM_BYTES { return false }
                rom := take(src,n) or_return
                if word_at(record,8) & archive.PANEL_GANTRY != 0 {
                    if n < 38 || string(rom[:4]) != "FJOB" { return false }
                    moves := (256*u32(rom[10])+u32(rom[11])) &~ (archive.JOB_ETCH|archive.JOB_TOOL_TENTHS)
                    if n != 28+10*moves { return false }
                    if config[archive.BUS_CONFIG+archive.FIXTURE-1] != 0 { return false }
                    for seat in 0..<(word_at(record,8)>>8) {
                        p := config[archive.BUS_CONFIG+archive.FIXTURE+seat*archive.SEAT_BYTES:]
                        if p[archive.PART_CODE-1] != 0 { return false }
                        channel := word_at(p,archive.PART_CODE) &~ (archive.FACTORY_PART | archive.DISPLAY_MOUNT)
                        if channel != 0 && channel != archive.GANTRY && channel != archive.TOOL && channel != archive.CARRIAGE { return false }
                        for i in 0..<22 {
                            if !(abs(float_at(p,archive.PART_CODE+4+4*u32(i))) < 1e6) { return false }
                        }
                    }
                    for i in 0..<6 {
                        if word_at(config,archive.BUS_CONFIG+4*u32(i)) & 0x7f800000 == 0x7f800000 { return false }
                    }
                    for i in 0..<3 {
                        if rom[4+i*2] == 0 && rom[5+i*2] == 0 { return false }
                    }
                }
            }
        case u32(Entity_Kind.Travel):
            tags := take(src,64) or_return
            if tags[31] != 0 || tags[63] != 0 { return false }
        case u32(Entity_Kind.Path):
            if !read_path(src) { return false }
        case u32(Entity_Kind.Follow):
            take(src,4) or_return
        }
    }
    if image.links > u32(len(src^))/WIRE_BYTES { return false }
    image.wires = take(src,image.links*WIRE_BYTES) or_return

    n := word_at(image.header,36)
    start := take(src,n) or_return
    image.markers = start[:n]
    rest := image.markers
    for len(rest) > 0 {
        if len(rest) < 29 { return false }
        size := word_at(raw_data(rest))
        if size < 29 || size > u32(len(rest)) || rest[size-1] != 0 || word_at(raw_data(rest),4) == 0 {
            return false
        }
        rest = rest[size:]
    }
    return true
}

// Shared by all materials in a repeated model. A row is already in FE
// format, so check floats, nonzero rotation and padding before borrowing it.
instance_rows :: proc(src: ^[]u8, rows: ^Instances) -> bool {
    n := take_word(src) or_return
    if n == 0 || n > max_batch || n > u32(len(src^))/INSTANCE_BYTES { return false }
    p := take(src,n*INSTANCE_BYTES) or_return
    rows^ = {p,n}
    for _ in 0..<n {
        q := word_at(p,12) | word_at(p,16) | word_at(p,20) | word_at(p,24)
        if q & 0x7fffffff == 0 || word_at(p,44) != 0 { return false }
        for k in 0..<10 {
            if word_at(p,4*u32(k)) & 0x7f800000 == 0x7f800000 { return false }
        }
        p = p[INSTANCE_BYTES:]
    }
    return true
}

room_tables :: proc(src: ^[]u8, image: ^Room_Image, diff: ^Changes) -> bool {
    if image.flags & archive.ROOM_WEAR != 0 {
        w := take_word(src) or_return
        n := take_word(src) or_return
        if w==0 || w>8192 || n==0 || n%w!=0 || n/w>8192 { return false }
        data := take(src,n) or_return
        image.wear,image.wear_width = data[:n],w
    }
    image.groups = take_word(src) or_return
    if image.groups > image.slots { return false }
    for &rows in image.instances[:image.groups] {
        if !instance_rows(src,&rows) { return false }
    }
    image.palette = raw_data(src^)
    colors := take_word(src) or_return
    if colors > u32(len(src^))/8 { return false }
    take(src,colors*8) or_return
    image.fields = take_word(src) or_return
    if image.fields > image.slots { return false }
    for &g,i in image.land[:image.fields] {
        g = {}
        prior: ^Height_Field
        if diff.src != nil && i < len(live_room.land) && colors >= word_at(live_room.palette) {
            prior = &live_room.land[i]
        }
        if !field_read(&g,src,colors,prior,diff) { return false }
    }
    return true
}

// The third word is a delta count, print height or layer scale. Interpret
// it here so neither the uploader nor the renderer needs the encoded tags.
room_material :: proc(image: ^Room_Image, m: ^Mesh, p: [^]u8, print_limit: u32) -> bool {
    tag := word_at(p)
    tex, owner, value := tag & 0x7fffffff, word_at(p,4), word_at(p,8)
    if tex & archive.UV_FINISH != 0 {
        slot := (tex &~ archive.UV_FINISH)>>16
        tile := tex & 65535
        if tag>>31 != 0 || slot == 0 || tile == 0 || tile > cfg.ROOM_TILES || slot > cfg.sheet_sides[tile-1] ||
           (owner >= SWEEP_MESH && (owner < INSTANCE_GROUP || owner >= DECAL_MESH+4096)) || value != 0 { return false }
        m^ = {tex=resource(.Sheet,tile-1),owner=owner,finish=slot,packet=p[12:]}
        if owner >= INSTANCE_GROUP && owner < DECAL_MESH {
            group := owner-INSTANCE_GROUP
            if group>=image.groups { return false }
            m.repeated,m.owner=image.instances[group],0
        }
        return true
    }
    if tag == archive.INPUT_IMAGE {
        if owner>65535 || owner==1 || value!=0 { return false }
        m^ = {owner=owner,packet=p[12:]}
        return true
    }
    layer := tex>archive.LAYER_SURFACE && tex<=archive.LAYER_SURFACE+cfg.ROOM_TILES
    print := tex>=archive.PRINT_SURFACE
    m^ = {owner=owner, deltas=value, packet=p[12:]}
    switch {
    case tex==0:
    case tex<=cfg.ROOM_TILES: m.tex=resource(.Tile,tex-1)
    case tex==archive.FONT_SURFACE: m.tex=FONT_TEXTURE
    case tex==archive.BOARD_SURFACE: m.tex=CRT_TEXTURE
    case tex==archive.SKY_SURFACE && cfg.PANORAMA_W!=0 && is_sky(owner): m.tex=SKY_IMAGE
    case layer && cfg.ROOM_LAYERS: m.tex=resource(.Terrain,tex-archive.LAYER_SURFACE-1)
    case print: m.tex=resource(.Print,image.prints)
    case: return false
    }
    if tag>>31 != 0 {
        if tex == 0 || tex > cfg.ROOM_TILES || (owner >= SWEEP_MESH && owner < INSTANCE_GROUP) ||
           owner >= PORTAL_MESH { return false }
        m.program = transmute(u32)draw.Options{.Program_1}
        // Repeated models sample a bare tile. Brush finishes use a sheet.
        if image.flags & ROOM_SUN != 0 && owner < INSTANCE_GROUP { m.tex = resource(.Sheet,tex-1) }
    }
    if tag>>31 != 0 && owner==1 && value & archive.LIGHTMAP != 0 {
        if !sheet_texture(m.tex) { return false }
        m.image_bytes,m.image_dirty,m.deltas = value &~ archive.LIGHTMAP,1,0
        if m.image_bytes < 8 { return false }
    }
    if print {
        if tex != archive.PRINT_SURFACE+image.prints || owner != 0 || value == 0 ||
           value > print_limit/PRINT_STRIDE { return false }
        m.image_bytes, m.image_dirty = value*PRINT_STRIDE, 1
        m.deltas, m.program = 0, transmute(u32)draw.Options{.Program_1}
        image.prints += 1
    }
    if layer {
        if owner == 0 {
            scale := transmute(f32)value
            if !(scale > 0 && scale < 1e10) { return false }
            m.layer_scale, m.deltas = value, 0
        } else if owner < FIELD_MESH || owner >= INSTANCE_GROUP {
            return false
        }
    }
    if owner >= INSTANCE_GROUP && owner < DECAL_MESH {
        group := owner-INSTANCE_GROUP
        if group >= image.groups || m.deltas != 0 { return false }
        m.repeated, m.owner = image.instances[group], 0
    }
    return true
}

generated_mesh :: proc(src: ^[]u8, image: ^Room_Image, m: ^Mesh, nv, ni: u32, covered: []u32, prior: ^Mesh, diff: ^Changes) -> bool {
    if !tile_texture(m.tex) && !layer_texture(m.tex) { return false }
    owner := m.owner
    m.program, m.owner = transmute(u32)draw.Options{.Program_1}, 0
    if owner >= FIELD_MESH {
        // These two words are a start row and row count for strips.
        i := owner-FIELD_MESH
        if i >= image.fields || m.deltas != 0 || nv != covered[i] { return false }
        g := &image.land[i]
        m.n = strip_size(g,nv,ni)
        if m.n == 0 { return false }
        covered[i] += ni
        m.field = i+1
        if layer_texture(m.tex) { m.layer_scale = transmute(u32)g.scale }
        return true
    }
    if m.deltas == 0 { return false }
    m.sweep, m.deltas = m.deltas, 0
    payload := take(src,m.sweep) or_return
    same := prior != nil && prior.sweep == m.sweep && word_at(image.palette) >= word_at(live_room.palette) &&
            borrowed(diff,m.packet,prior.packet,12+m.sweep)
    if owner == SWEEP_MESH {
        if !(same && prior.field == 0) && !sweep_valid(payload[:m.sweep],nv,ni,word_at(image.palette)) { return false }
    } else {
        if owner < DRAPE_MESH || owner-DRAPE_MESH >= image.fields ||
           nv == 0 || nv > 65536 || ni == 0 || ni > 196608 { return false }
        i := owner-DRAPE_MESH
        // A baked road is clipped to the original survey triangles. Keep
        // those exact triangles for both contacts and presentation.
        image.land[i].level = 1
        // A previous count is a proof only for the exact recipe, same
        // coordinate axes and a palette that still covers every index.
        reuse := prior != nil && prior.field == i+1 && prior.sweep == m.sweep &&
                 word_at(image.palette) >= word_at(live_room.palette) &&
                 same_axes(&image.land[i],&live_room.land[i]) &&
                 (same || same_packet(m.packet,prior.packet,12+m.sweep))
        if !reuse && !drape_mesh(m,&image.land[i],image.palette,nil) { return false }
        m.field = i+1
    }
    m.n = 12+36*nv+4*ni
    return true
}

indexed_mesh :: proc(src: ^[]u8, m, prior: ^Mesh, nv, ni: u32, diff: ^Changes) -> bool {
    if nv == 0 || nv > 65536 || ni == 0 || ni > 196608 || ni%3 != 0 || m.deltas > nv {
        return false
    }
    m.n = 12+36*nv+4*ni
    take(src,nv*36) or_return
    ids := take(src,ni*4) or_return
    changes := take(src,m.deltas*12) or_return
    take(src,m.image_bytes) or_return
    // A vertex write does not invalidate the index or lighting tables.
    // Inherit their validation only for identical counts and proven bytes.
    if prior != nil && prior.packet != nil && prior.sweep == 0 && prior.field == 0 && prior.deltas == m.deltas &&
       prior.n == m.n && word_at(prior.packet,4) == nv &&
       borrowed(diff,ids,prior.packet[12+36*nv:],4*ni+12*m.deltas) { return true }
    for i in 0..<ni {
        if word_at(ids,4*i) >= nv { return false }
    }
    for i in 0..<m.deltas {
        if word_at(changes,12*i) >= nv { return false }
    }
    return true
}

room_meshes :: proc(src: ^[]u8, image: ^Room_Image, bank: ^Room_Bank) -> bool {
    covered := pool.coverage[:image.fields]
    for &c in covered { c = 0 }
    image.prints, image.draws = 0, 0
    for &m,i in image.meshes[:image.slots] {
        p := take(src,24) or_return
        if word_at(p,12) != archive.mesh_id(i+1) || !room_material(image,&m,p,bank.print_limit) { return false }
        mounted:=word_at(p)==archive.INPUT_IMAGE
        if mounted && word_at(p,16)==0 {return false}
        draws := max(m.repeated.count,1)
        if draws > bank.max_draws-image.draws { return false }
        image.draws += draws
        nv, ni := word_at(p,16), word_at(p,20)
        if nv == 0 && archive.rigid(m.owner) {
            if ni == 0 || ni > u32(i) || m.deltas != 0 || m.image_bytes != 0 || m.layer_scale != 0 { return false }
            ref := &image.meshes[ni-1]
            if ref.prototype != 0 || !archive.rigid(ref.owner) || ref.deltas != 0 ||
               ref.tex != m.tex || ref.finish != m.finish || ref.program != m.program { return false }
            delta := take(src,12) or_return
            m.prototype, m.translation = ni, vec_at(delta,0)
            for d in m.translation { if !(abs(d) < 1e10) { return false } }
            if ref.has_bounds {
                m.material_bounds = {ref.material_bounds.centre + m.translation, ref.material_bounds.half}
                m.has_bounds = true
            }
            continue
        }
        prior: ^Mesh
        if bank.generation != 0 && i < len(live_room.meshes) { prior = &live_room.meshes[i] }
        if m.owner >= SWEEP_MESH && m.owner < INSTANCE_GROUP {
            if !generated_mesh(src,image,&m,nv,ni,covered[:image.fields],prior,&bank.changes) { return false }
        } else if !indexed_mesh(src,&m,prior,nv,ni,&bank.changes) { return false }
        if mounted {
            path:=take(src,archive.IMAGE_PATH) or_return
            if path[0]==0 || path[archive.IMAGE_PATH-1]!=0 {return false}
            m.input=string(cast(cstring)path)
            if !archive.valid_image_binding(m.input) {return false}
        }
        if nv>0 && (m.owner<=1 || is_decal(m.owner)) && m.repeated.count==0 {
            lo,hi:=Vec{},Vec{}
            for j in 0..<nv {
                point:=m.packet[12+36*j:]
                for k in 0..<3 {
                    x:=float_at(point,u32(k*4))
                    if j==0 || x<lo[k] { lo[k]=x }
                    if j==0 || x>hi[k] { hi[k]=x }
                }
            }
            m.material_bounds={(lo+hi)*0.5,(hi-lo)*0.5}
            m.has_bounds=true
            if m.finish==0 && sheet_texture(m.tex) && cfg.sheet_tails[image_index(m.tex)].bytes!=0 {
                m.static_surface=true
            }
        }
    }
    for &g,i in image.land[:image.fields] {
        if covered[i] != g.nz { return false }
    }
    return true
}

decode_room :: proc(image: ^Room_Image, data: []u8, bank: ^Room_Bank) -> bool {
    src := data
    p := take(&src,HEADER) or_return
    if word_at(p) != 0x41524246 || p[HEADER-1] != 0 { return false }
    image.header = p
    image.flags = word_at(p,24)
    image.slots = image.flags & (0x1f00ffff &~ archive.ROOM_WEAR)
    count := word_at(p,20)
    image.faces, image.links = word_at(p,28), word_at(p,32)
    if u64(count)*ACTOR_BYTES+u64(image.links)*WIRE_BYTES > u64(len(src)) ||
       image.slots > min(65535,bank.max_draws,u32(len(src))/24) { return false }
    if image.flags & ROOM_GROUND == 0 || (image.flags>>16)&255 >= bank.grades ||
       image.faces > u32(len(bank.faces)) || !entity_slots(bank,image,count) { return false }
    image.records = bank.records[:count]
    if !room_actors(&src,image) || !room_tables(&src,image,&bank.changes) || !room_meshes(&src,image,bank) {
        return false
    }
    image.sun = 0
    if image.flags & ROOM_SUN != 0 { image.sun = take_word(&src) or_return }
    if len(src) >= 8 && word_at(raw_data(src)) == archive.LIGHT_SECTION {
        n := word_at(raw_data(src),4)
        stage := &pool.views[1-pool.live]
        if n > u32(len(src)-8)/8 || !room_reserve(&stage.lighting,n,~u32(0)) { return false }
        image.lighting = stage.lighting[:n]
        for &x,i in image.lighting { x = le.get_f64(src[8+8*i:],.Little) or_return }
        if !irradiance.valid_packet(image.lighting) { return false }
        src = src[8+n*8:]
    }
    return contacts_valid(&image.contacts,src,image.faces,&bank.changes) &&
           entities_valid(image.records,image.wires,image.links,image.faces,image.meshes[:image.slots])
}
