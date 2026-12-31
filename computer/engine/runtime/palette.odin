// Labels borrow compiled radial choices or the game's material and sound library.
// A generated entity name is copied to the active tool when selected.
package simulation

import cfg "direct:cart/config"

import "engine:mapedit"
import fe "computer:posix"
import "core:mem"

PAGE_SIZE :: 8
Catalog :: struct {
    defs, library: [][32]u8,
    finishes: [][4]u8,
    tiles: [^]u8,
    tile_count, tile_side: u32,
    names: [20]Label,
    grid: Label,
}
catalog: Catalog
wheel: Wheel

colors := [?]string{"clay", "butter", "leaf", "teal", "azure", "iris", "chalk", "slate"}
swatches := [len(colors)]string{
    "color(0.82,0.39,0.27,1)", "color(1,0.8,0.24,1)",
    "color(0.4,0.74,0.24,1)", "color(0.1,0.7,0.73,1)",
    "color(0.22,0.44,0.88,1)", "color(0.56,0.32,0.8,1)",
    "color(0.95,0.94,0.90,1)", "color(0.16,0.18,0.22,1)",
}

// Both radial placement and console creation resolve the same authored entry.
device_preset :: proc(id: string) -> string {
    for items in cfg.radial_items {
        for c in items { if c.id==id { return c.preset } }
    }
    return ""
}

// Only a mounted document needs the radial layout and material index.
Palette_Storage :: struct {
    defs: [20][32]u8,
    library: [cfg.MATERIAL_COUNT+cfg.SOUND_COUNT][32]u8,
    finishes: [cfg.MATERIAL_COUNT][4]u8,
}

load_palette :: proc(h: fe.Host, p: ^Palette_Storage) -> bool {
    n := read_chunks(h,"assets/entities.bin",mem.slice_to_bytes(p.defs[:]))
    if n == i32(fe.Error.Not_Found) { n = 0 }
    if n < 0 || n%32 != 0 { return false }
    count := n/32
    n = read_chunks(h,"assets/library.bin",packaged[:])
    if n != size_of(p.library)+size_of(p.finishes) { return false }
    copy(mem.slice_to_bytes(p.library[:]),packaged[:size_of(p.library)])
    copy(mem.slice_to_bytes(p.finishes[:]),packaged[size_of(p.library):n])
    if cfg.MATERIAL_COUNT==0 { return false }
    catalog = {
        defs=p.defs[:count], library=p.library[:], finishes=p.finishes[:],
        tiles=raw_data(assets.tiles[:]), tile_count=cfg.ROOM_TILES, tile_side=cfg.TILE_SIDE,
    }
    r:=cfg.radial_radii
    wheel={hub=r[0],inner0=r[1],inner1=r[2],outer0=r[3],outer1=r[4],
           modes=len(cfg.radial_modes),mode=cfg.radial_modes}
    return true
}

wheel_close :: proc() {
    wheel.open, wheel.menu, wheel.ring, wheel.hover = 0, 0, 0, -1
    studio.refresh = true
}

wheel_begin :: proc(v: ^Editor_State, keyboard: bool) {
    studio.look, v.looking^, studio.mode = false, false, .None
    wheel.menu = 0
    if !keyboard {
        if doc.selected != 0 && pick_item(v, false).id == doc.selected {
            wheel.menu = 1
        }
    }
    active := studio.tool
    switch active {
    case "move", "resize": active = "select"
    case "place": active = "create"
    case "draw", "clip", "vertex": active = "shape"
    case "t_raise", "t_lower", "t_flatten", "t_smooth": active = "terrain"
    }
    stage := u32(0)
    for mode,i in wheel.mode[:wheel.modes] {
        if mode.id == active { stage = u32(i); break }
    }
    wheel_stage(stage)
}

wheel_add :: proc(id, label, kind: string) {
    if wheel.items >= len(wheel.item) { return }
    wheel.item[wheel.items] = {id=id, label=label, kind=kind}
    wheel.items += 1
}

wheel_library :: proc(sound: bool) {
    split := len(catalog.finishes)
    list := sound ? catalog.library[split:] : catalog.library[:split]
    wheel.pages = u32((len(list)+PAGE_SIZE-1)/PAGE_SIZE)
    wheel.items = 0
    if wheel.pages == 0 { return }
    wheel.page %= wheel.pages
    start := int(wheel.page)*PAGE_SIZE
    for &entry in list[start:min(start+PAGE_SIZE,len(list))] {
        key := line_text(entry[:])
        wheel_add(key, key, sound ? "sample" : "material")
    }
}

object_actions :: proc(obj: ^mapedit.Brush) {
    if obj == nil { return }
    wheel_add("move", "move", "tool")
    switch obj.kind {
    case "light":
        wheel_add("energy", "energy", "field")
        wheel_add("range", "range", "field")
    case "portal":
        wheel_add("target_map", "target map", "field")
        wheel_add("label", "label", "field")
    case "spawn":
        wheel_add("role", "role", "field")
        wheel_add("yaw", "yaw", "field")
    case "model":
        wheel_add("mat", "material", "field")
    case "terrain":
        wheel_add("t_raise", "raise", "tool")
        wheel_add("t_lower", "lower", "tool")
        wheel_add("t_smooth", "smooth", "tool")
        wheel_add("t_flatten", "flatten", "tool")
    case "text": wheel_add("text", "text (T)", "field")
    case "device": wheel_add("device", "device", "field")
    case "ent", "gen": wheel_add("params", "params", "field")
    case:
        sub := obj.subtract
        wheel_add("toggle_csg_sub", sub ? "make solid" : "carve", "action")
        wheel_add("tool_vertex", "verts (V)", "action")
        wheel_add("snap", "snap", "action")
        wheel_add("smooth_angle", "smooth angle", "field")
    }
    if obj.bounded || len(obj.points)>0 { wheel_add("resize", "resize", "tool") }
    wheel_add("rotate", "rotate", "action")
    wheel_add("duplicate", "duplicate", "action")
    wheel_add("delete_selected", "delete", "action")
    wheel_add("focus", "focus", "action")
    wheel_add("inspect", "fields (I)", "action")
    wheel_add("save", "save", "action")
}

wheel_stage :: proc(i: u32) {
    if i >= wheel.modes { return }
    wheel.stage, wheel.pages, wheel.page, wheel.items = i32(i), 0, 0, 0
    studio.refresh = true
    if wheel.menu != 0 {
        object_actions(mapedit.find(doc.index,doc.selected))
        return
    }
    switch wheel.mode[i].id {
    case "paint": wheel_library(false)
    case "color":
        for key in colors { wheel_add(key, key, "color") }
    case:
        for entry in cfg.radial_items[i] {
            if wheel.items==len(wheel.item) { break }
            c:=entry
            if c.id == "grid" {
                catalog.grid.n = 0
                decimal(&catalog.grid, studio.grid)
                put(&catalog.grid, "m")
                c.label = text(&catalog.grid)
            }
            wheel.item[wheel.items] = c
            wheel.items += 1
        }
    }
}

entity_choice :: proc(name: string) {
    if len(name) > 31 || wheel.items >= len(catalog.names) { return }
    id := &catalog.names[wheel.items]
    id.n = 0
    put(id, "ent_")
    put(id, name)
    wheel_add(text(id), text(id)[4:], "entity")
}

wheel_choose :: proc(c: Choice) {
    selected := doc.selected
    obj := mapedit.find(doc.index,selected)
    id := c.id
    action := len(c.action) == 0 ? id : c.action
    switch {
    case c.kind == "field": inspect_open(id)
    case c.kind == "sample":
        for &entry, i in catalog.library[len(catalog.finishes):] {
            if id == line_text(entry[:]) { sound_preview(u32(i)) }
        }
        notice(id)
    case action == "snap" && obj != nil:
        if obj.box {
            a:=obj.lo
            delta := snapped(a)-a
            transform_item(selected, delta, .Move)
        }
    case c.kind == "brush" || c.kind == "entity" || action == "spawn_terrain_preset":
        studio.rotation = 0
        studio.shape_name.n = 0
        put(&studio.shape_name, id)
        studio.shape = text(&studio.shape_name)
        studio.size = {1,1,1}
        if id == "spawn_player" || id == "spawn_bot" {
            studio.rotation = studio.yaw*180/PI
        }
        if id == "portal" { studio.size = {2,3,0.3} }
        if id == "terrain" || matches_name(id,"t_new",true) { studio.size = {12,1,12} }
        if id == "stairs" { studio.size = {2,2,4} }
        studio_tool("place")
    case c.kind == "material":
        studio.mat = id
        studio_tool("paint")
    case c.kind == "color":
        for name, i in colors {
            if name == id { studio.color = swatches[i] }
        }
        studio_tool("color")
    case c.kind == "tool": studio_tool(id)
    case:
        switch action {
        case "inspect": inspect_open("name")
        case "tool_clip": shape_mode("clip")
        case "tool_vertex": shape_mode("vertex")
        case "tool_draw_convex": shape_mode("draw")
        case "bake_csg", "fuse_csg": shape_request(action == "bake_csg" ? 1 : 2, studio.eye, studio.eye)
        case "terrain_sculpt_mode": studio_tool(id)
        case "terrain_exit_sculpt": studio_tool("move")
        case "open_entities_menu":
            wheel.items = 0
            for &name in catalog.defs { entity_choice(line_text(name[:])) }
            for name in doc.index.entities { entity_choice(name) }
            if wheel.items > 0 { wheel.open, wheel.menu = 3, 3 }
            else { notice("Project has no custom entities.") }
        case "material", "sfx":
            wheel.open, wheel.menu, wheel.page = 3, 3, 0
            wheel_library(action == "sfx")
        case "crosshair":
            wheel.reticle = (wheel.reticle+1)%3
            notice(wheel.reticle == 0 ? "Aim mark off" : (wheel.reticle == 1 ? "Aim mark +" : "Aim mark dot"))
        case "grid_step":
            studio.grid = studio.grid >= 2 ? 0.0625 : studio.grid*2
            notice("")
        case "save": doc.saving = true
        case "undo", "redo": doc_undo(action == "redo")
        case "duplicate": transform_item(selected, {studio.grid,0,0}, .Copy)
        case "delete_selected": remove_item(selected)
        case "focus": focus_item(selected)
        case "rotate": rotate_item(90)
        case "toggle_csg_sub":
            if obj != nil {
                sub := obj.subtract
                set_field("csg", sub ? "\"add\"" : "\"sub\"")
            }
        case: notice(obj != nil ? "No action for this object." : "Select a brush first.")
        }
    }
}
