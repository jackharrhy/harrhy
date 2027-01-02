// Room packets are validated once on load. Borrow their addresses for
// one call only, since a preview can replace the entire room.
package simulation

import cfg "direct:cart/config"

import "computer:draw"
import "engine:archive"

Instances :: struct { data: [^]u8, count: u32 }
Mesh :: struct {
    prototype: u32,
    translation: Vec,
    repeated: Instances,
    tex, n, owner, deltas, alpha, field, sweep, layer_scale, program: u32,
    image_bytes, image_dirty, finish: u32,
    rad_id,rad_rows: u32,
    coat: draw.GPU_Range,
    packet: [^]u8,
    clip: Clip,
    material_bounds: Draw_Bounds,
    has_bounds, static_surface: bool,
    input: string,
    feed: draw.Image_Input,
    updates: Span, // indices into vertex_runs
    loose_revision: u32,
    lighting: Mesh_Light,
}
Room_View :: struct {
    wear: []u8,
    wear_width, wear_sent: u32,
    lighting: []f64,
    meshes: []Mesh,
    selection: []Mesh_Visibility,
    spatial: []Draw_Bounds,
    walls: []Wall_Rect,
    pending_visibility: u32,
    actors: []Thing_Id,
    wires: []Connection,
    dirty: []u8,
    land: []Height_Field,
    sweeps: []Sweep_Set,
    prints, instance_bytes: u32,
    palette: [^]u8,
}

PORTAL_MESH :: 0x20000000
DECAL_MESH :: 0x18000000
is_decal :: proc(owner: u32) -> bool { return owner >= DECAL_MESH && owner < DECAL_MESH + 4096 }
SKY_MESH :: 0x01000000
WIRE_MESH :: 0x80000000
CAST_LAYER :: 2

// Authored mesh channels truncate after clamping.
rgb :: proc(c: Vec) -> u32 {
    r := u32(clamp(c.r*255, 0, 255))
    g := u32(clamp(c.g*255, 0, 255))
    b := u32(clamp(c.b*255, 0, 255))
    return 0xff000000 | r | g<<8 | b<<16
}

is_sky :: proc(owner: u32) -> bool { return owner >= SKY_MESH && owner <= SKY_MESH+cfg.ROOM_SUNS }
sheet_texture :: proc(tex: u32) -> bool { return is_resource(tex,.Sheet) && image_index(tex)<cfg.ROOM_TILES }

// A live image replacement can introduce alpha. Until the next cook use
// conservative coverage for that sheet only, even after promotion.
sheet_coverage :: proc(tex: u32) -> cfg.Coverage {
    if !sheet_texture(tex) { return .Blend }
    i := image_index(tex)
    if assets.changed_sheet[i] { return .Blend }
    return cfg.sheet_coverage[i]
}

mesh_options :: proc(m: ^Mesh) -> draw.Options {
    if is_decal(m.owner) {
        if m.finish != 0 && sheet_coverage(m.tex) != .Blend { return {.Linear} }
        return {.Over, .Linear}
    }
    flags := transmute(draw.Options)m.program
    if layer_texture(m.tex) {
        flags -= {.Program_1}
        flags += {.Linear}
    } else if m.tex == SKY_IMAGE || sheet_texture(m.tex) || tile_texture(m.tex) {
        flags += {.Linear, .Repeat}
    }
    return flags
}

// One coverage count for the entire world pass. Focused displays and
// overlays retain their original pixels. Enable Alpha_To_Coverage only
// on cutout-capable draws so opaque walls/floors keep hardware Early-Z/HSR.
scene_options :: proc(flags: draw.Options, cutout := false) -> draw.Options {
    if lens.msaa && !session.using_screen {
        out := flags + {.Sample4,.Pixel_Center}
        if cutout && .Over not_in flags && .Add not_in flags && .Input not_in flags {
            out += {.Alpha_To_Coverage}
        }
        return out
    }
    return flags
}

scene_batch :: proc(r: draw.Ring, id, count: u32, tex: u32 = 0, options: draw.Options = {}, layers: u32 = 1, cutout := false) -> (draw.Batch,bool) {
    b,ok := draw.begin(r,id,count,tex,scene_options(options,cutout),layers)
    if ok && optics_recording && .Input not_in options && .Over not_in options && .Add not_in options && .Always not_in options {
        ok = optics_remember(id,tex,b.dst[:int(count)*size_of(draw.Instance)])
    }
    return b,ok
}

material_program_id :: proc() -> u32 {
    return draw.sampled(cfg.MATERIAL_PROGRAM, {.Min_Linear, .Mag_Linear, .Mip_Linear, .Aniso4, .Repeat_U, .Repeat_V})
}

bind_material :: proc(r: draw.Ring, tex: u32, options: draw.Options, args: [4]f32 = {}) -> bool {
    if .Input in options { return true }
    if args.w < 0 { return sun_program(r,cfg.SKY_PROGRAM,args) }
    if layer_texture(tex) { return sun_program(r,cfg.TERRAIN_PROGRAM,args) }
    if .Program_1 in options || .Add in options { return true }
    prog := material_program_id()
    inputs := [2]u32{sheet_array_for(tex), CULL_FALLBACK_ID}
    if .Over in options {
        return draw.mesh_program(r,prog,inputs,args={0,args.w > 0 ? 2 : 1,0,args.w},block=&sun_block) == .None
    }
    if args.w > 0 && !session.using_screen {
        return draw.mesh_program(r,prog,inputs,args=args,block=&sun_block) == .None
    }
    return draw.mesh_program(r,prog,inputs,args=args) == .None
}

// The base draw owns depth, coverage and all non-direct terms. Repeat
// only lit geometry. Resolve MSAA and tone map after accumulating every page.
light_draws :: proc(options: draw.Options, lit: bool) -> u32 {
    if !lit || session.using_screen || .Over in options || .Add in options ||
       .Input in options || .Program_1 in options { return 1 }
    return max(1,scene_lights.passes)
}

light_options :: proc(options: draw.Options, page: u32) -> draw.Options {
    if page == 0 { return options }
    return options + {.Add}
}

draw_one :: proc(r: draw.Ring, id, tex: u32, options: draw.Options, layers: u32, it: draw.Instance,args: [4]f32 = {}) -> bool {
    cutout := sheet_coverage(tex) != .Opaque && args.w >= 0 && !layer_texture(tex) && .Input not_in options && .Program_1 not_in options && .Over not_in options && .Add not_in options
    for page in 0..<light_draws(options,args.w>0 && !layer_texture(tex)) {
        params := args
        params.z += f32(2*page)
        if !bind_material(r, tex, options,params) { return false }
        batch, ok := scene_batch(r, id, 1, tex, light_options(options,page), layers, cutout && page == 0)
        if !ok { return false }
        draw.push(&batch, it)
        if draw.finish(&batch) != .None { return false }
    }
    return true
}

entity_instance :: proc(v: ^Room_View, m: ^Mesh, it: ^draw.Instance) -> bool {
    if is_sky(m.owner) || is_decal(m.owner) { return true }
    if m.owner & WIRE_MESH != 0 {
        wire := &v.wires[m.owner &~ WIRE_MESH]
        it.pos = actor_at(v.actors[wire.source]).offset
        return bool(wire.plugged)
    }
    slot, part := m.owner & 65535, m.owner >> 16
    if slot < 2 { return true }
    a := actor_at(v.actors[slot-2])
    if a.gone || a.hidden { return false }
    if part != 0 {
        if part == archive.SCRAP && a.kind == .Board {
            pool := boards[a.port].bus.scrap.parts
            if pool == nil { return false }
            for ref in pool.items[:pool.used] {
                if part_at(ref).material == ([2]u32{m.tex,m.finish}) {
                    it.pos = part_at(pool.items[0]).pos
                    return true
                }
            }
            return false
        }
        if a.kind == .Board { return board_instance(a, part, m.tex, it) }
        it.tint = a.driven ? 0xff65fd5e : 0xff3535ff
        return true
    }
    it.pos = a.offset
    if a.kind == .Follow {
        c := clamp(a.right.x,-1,1)
        it.rot.y = sqrt((1-c)*0.5)*(a.right.z > 0 ? -1 : 1)
        it.rot.w = sqrt((1+c)*0.5)
    } else if a.kind == .Lamp {
        level := u32(clamp(a.low+(a.high-a.low)*a.t, 0, 1)*255)
        it.tint = 0xff000000 | level*0x010101
    }
    return true
}

// Light transitions interpolate immutable pairs of endpoint samples.
relight :: proc(m: ^Mesh, t: f32) -> bool {
    if m.deltas == 0 { return false }
    alpha := u32(t*255+0.5)
    if alpha == m.alpha { return false }
    m.alpha = alpha
    if in_document() { preview.synced = false }
    for i in 0..<m.deltas {
        p := m.packet[m.n+12*i:]
        pixel := m.packet[12+36*word_at(p)+32:]
        for j in 0..<4 {
            pixel[j] = u8((u32(p[4+j])*(255-alpha)+u32(p[8+j])*alpha+127)/255)
        }
    }
    return true
}

update_light :: proc(m: ^Mesh, actors: []Thing_Id) -> bool {
    return m.deltas != 0 && live_lamp >= 0 && relight(m, actor_at(actors[live_lamp]).t)
}

draw_room :: proc(r: draw.Ring, v: ^Room_View, cam: ^draw.Camera, scratch: []u8) -> bool {
    width, height := session.width, session.height
    vis := sight(cam,width/height)
    pick_walls(&vis,v.walls)
    show_card:=true
    reuse := last_sight_valid && last_sight == vis
    last_sight_valid = false
    sun := sky_colour()
    // Produce the shared light strip before the first instanced draw.
    if !session.using_screen {
        for &m, i in v.meshes {
            if m.owner == PORTAL_MESH {
                if !draw_portals(r, m.packet[:m.n], scratch, v.dirty[i] != 0, cam, {width,height}, view_clock) {
                    return false
                }
                break
            }
        }
    }
    // Seed depth only for opaque room charts. Do not emit a second copy
    // into the optical replay or the shadow caster list.
    prepass := depth_receiver >= 1 && !session.using_screen && lightmap_mode == 0
    if prepass {
        state := draw.gpu_state()
        state.compare = .Less
        state.depth_write = true
        state.color_mask = 0
        for &m, i in v.meshes {
            if !mapped(&m) || m.n == 0 || m.owner != 1 { continue }
            flags := mesh_options(&m)-{.Program_1}
            if .Over in flags || .Add in flags || .Always in flags || .Input in flags { continue }
            if visibility_mode != 0 && m.has_bounds && !in_view(&vis, m.material_bounds) { continue }
            if draw.gpu_view(r,state=&state) != .None { return false }
            if draw.mesh_program(r,cfg.RECEIVER_PROGRAM,{m.rad_id,RAD_FINAL},{0,0,0,-1e25},block=&m.coat) != .None { return false }
            batch,ok := draw.begin(r,archive.mesh_id(i+1),1,m.tex,scene_options(flags),1)
            if !ok { return false }
            draw.push(&batch,draw.instance({}))
            if draw.finish(&batch) != .None { return false }
        }
    }
    for &m, i in v.meshes {
        if m.owner == PORTAL_MESH || (session.using_screen && m.input=="") { continue }
        fallback: Mesh_Visibility
        part := &fallback
        if i < len(v.selection) { part = &v.selection[i] }
        if visibility_mode != 0 && i < len(v.selection) && m.field != 0 && m.sweep == 0 && !in_view(&vis,part.strip) { continue }
        indirect := visibility_mode != 0 && !session.using_screen && gpu_cull.ready && part.cull_slot >= 0 && i < len(v.selection)
        if !indirect && visibility_mode != 0 && !session.using_screen && m.has_bounds && !in_view(&vis, m.material_bounds) { continue }
        id := archive.mesh_id(i+1)
        options := mesh_options(&m)
        if indirect || m.repeated.count != 0 {
            if !draw_visible(r,&m,id,options,&vis,reuse,part) { return false }
            continue
        }
        if m.prototype != 0 { id = archive.mesh_id(int(m.prototype)) }
        else if m.n == 0 { continue }
        if session.using_screen && m.owner!=0 && actor_at(v.actors[m.owner-2]).id!=workspace.focus {continue}
        sky := is_sky(m.owner)
        if sky && m.owner != SKY_MESH+board_io.sky { continue }
        it := draw.instance({})
        if sky { it.pos = cam.pos }
        layers := u32(1)
        params: [4]f32
        if m.finish != 0 {
            a2c := f32(1) if (lens.msaa && !session.using_screen && .Over not_in options && .Add not_in options) else f32(0)
            params = {f32(m.lighting.row), m.owner == 1 ? 1 : 0, a2c, f32(m.finish)}
            if is_decal(m.owner) {
                if .Over not_in options { params.y = 1 }
            } else { layers |= CAST_LAYER }
            if sheet_coverage(m.tex) == .Opaque { params.z = 0 }
        } else if sheet_texture(m.tex) {
            it.tint = sun
            layers |= CAST_LAYER
        } else if m.layer_scale != 0 || m.field != 0 || m.sweep != 0 {
            it.tint = m.layer_scale
            layers |= CAST_LAYER
        } else if lens.msaa && !session.using_screen && .Over not_in options && .Add not_in options && m.input=="" && !sky {
            params.z = 1
        }
        tex := m.tex
        if m.input!="" {
            if m.owner>=2 {
                board:=actor_at(v.actors[m.owner-2])
                if board.id!=workspace.visible || !display_connected(board) {continue}
            }
            input:=m.feed
            if input==0 {input,_=image_binding(m.input)}
            if input==0 {continue}
            tex=u32(input)
            options+={.Input}
        }
        if tex == CRT_TEXTURE && m.input=="" { tex = screen_id(actor_at(v.actors[(m.owner&65535)-2]).port) }
        if m.owner>>16 == archive.LEAD && (m.owner&65535) >= 2 {
            slot := (m.owner&65535)-2
            if studio_device(actor_at(v.actors[slot])) {
                if a:=actor_at(v.actors[slot]); has_deck(a) {
                    if !draw_reader(r,id,options,a,cam,show_card) { return false }
                    show_card=false
                }
                if !patch_cords(r,v,id,slot,options) { return false }
                continue
            }
        }
        if !entity_instance(v, &m, &it) { continue }
        if m.prototype != 0 { it.pos += m.translation }
        sea := cfg.room_sea[room] if room < len(cfg.room_sea) else f32(-1e20)
        tide := -1-f32(view_clock%1000000)*0.001
        if sky && sea > -1e20 && cam.pos.y > sea {
            // Zero alpha identifies the eye-centred dome.
            it.tint = 0
            params = {cam.pos.x,cam.pos.y-sea,cam.pos.z,tide}
        } else if m.input=="" && layer_texture(tex) {
            params = {cam.pos.x,cam.pos.y,cam.pos.z,transmute(f32)m.layer_scale}
            // Surface draws have no instance colour. Supply the water plane
            // in the same packed lane that carries material scale elsewhere.
            if m.layer_scale != 0 { it.tint = transmute(u32)sea }
        }
        if mapped(&m) {
            if grain_table >= 1 && assets.finish_cached && tex == resource(.Sheet,cfg.ROOM_TILES-1) { tex = resource(.Finish_Cache) }
            base := f32(rad_count) if spill_active && screen_light>0 else f32(0)
            flags := options-{.Program_1}
            lightmap_view := lightmap_mode != 0
            eye := cam.pos
            if lightmap_view { eye = {f32(lightmap_mode),0,0} }
            for page in 0..<light_draws(flags,!lightmap_view) {
                selector := -base-1 if lightmap_view else 2*base
                if page != 0 { selector = f32(2*page-1) }
                if prepass && page == 0 && m.owner == 1 && .Over not_in flags && .Add not_in flags && .Always not_in flags && .Input not_in flags {
                    state := draw.gpu_state()
                    state.compare = .Less_Equal
                    state.depth_write = true
                    if draw.gpu_view(r,state=&state) != .None { return false }
                }
                if draw.mesh_program(r,cfg.RECEIVER_PROGRAM,{m.rad_id,RAD_FINAL},{eye.x,eye.y,eye.z,selector},block=&m.coat) != .None { return false }
                batch,ok := scene_batch(r,id,1,tex,light_options(flags,page),layers)
                if !ok { return false }
                draw.push(&batch,it)
                if draw.finish(&batch) != .None { return false }
            }
            continue
        }
        if !draw_one(r, id, tex, options, layers, it, params) { return false }
        // Reuse the strip triangles as a depth-tested sea surface. Local
        // height supplies bathymetry without another height texture.
        if layer_texture(tex) && m.field != 0 && m.sweep == 0 && sea > -1e20 &&
           (i >= len(v.selection) || part.strip.centre.y-part.strip.half.y < sea) {
            it.pos.y = sea
            it.tint = 0xffffffff
            params.w = tide
            if !draw_one(r,id,tex,options,1,it,params) { return false }
        }
    }
    if visibility_mode != 0 && !session.using_screen {
        last_sight, last_sight_valid = vis,true
    }
    return true
}
