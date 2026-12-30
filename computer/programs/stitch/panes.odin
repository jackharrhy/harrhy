// Stage A hosts lend ordinary surfaces without child routing authority.
// The C rasterizers in stitch_panes.h and fb_ripple.h own the pixels.
package stitch

import "computer:draw"
import fe "computer:posix"
import "computer:ripple"

PANE_BYTES :: 440*320*4
Cube :: struct {
    w, h, phase_ticks, instance_tag: u32,
    spin_dir: i32,
    paused, dark, dirty, full_redraw: b8,
    dirty_x, dirty_y, dirty_w, dirty_h: u32,
    pixels: [PANE_BYTES]u8,
}
Leaf :: struct {
    local_id, x, y, w, h, hit_count, last_cx, last_cy, drag_count: u32,
    captured: b8,
    accent_idx: u8,
}
Nested :: struct {
    w, h: u32,
    leaves: [2]Leaf,
    focused_leaf, captured_leaf, fs_toggles: u32,
    is_fullscreen, dark, dirty: b8,
    pixels: [PANE_BYTES]u8,
}

foreign import panes "footbag.o"
@(default_calling_convention="c")
foreign panes {
    stitch_cube_init         :: proc(p: ^Cube, tag, w, h: u32, dark: i32) ---
    stitch_cube_set_theme    :: proc(p: ^Cube, dark: i32) ---
    stitch_cube_toggle_pause :: proc(p: ^Cube) ---
    stitch_cube_tick         :: proc(p: ^Cube) -> i32 ---
    stitch_cube_pointer      :: proc(p: ^Cube, x, y, buttons, kind: u32) -> i32 ---
    stitch_cube_render       :: proc(p: ^Cube) ---
    stitch_nested_init       :: proc(p: ^Nested, w, h: u32, dark: i32) ---
    stitch_nested_set_theme  :: proc(p: ^Nested, dark: i32) ---
    stitch_nested_pointer    :: proc(p: ^Nested, x, y, buttons, kind: u32) -> i32 ---
    stitch_nested_key        :: proc(p: ^Nested, code, state: u32) -> i32 ---
    stitch_nested_render     :: proc(p: ^Nested) ---
}

adder: ripple.Adder
cube: Cube
nested: Nested
sa_created, sa_pending_destroy: [STAGE_A_COUNT]bool
sa_gen: [STAGE_A_COUNT]u32

init_pane :: proc(port: u32) {
    assert(align_of(Cube) == 4 && offset_of(Cube, pixels) == 40 && size_of(Cube) == PANE_BYTES+40)
    assert(align_of(Nested) == 4 && offset_of(Nested, pixels) == 103 && size_of(Nested) == PANE_BYTES+104)
    switch port {
    case 0: ripple.init(&adder, dark)
    case 1: stitch_cube_init(&cube, 0, 300, 210, i32(dark))
    case 2: stitch_nested_init(&nested, 340, 210, i32(dark))
    }
}

pane_size :: proc(port: u32) -> (w, h: u32) {
    switch port {
    case 0: return adder.w, adder.h
    case 1: return cube.w, cube.h
    case 2: return nested.w, nested.h
    }
    return 0, 0
}

pane_theme :: proc() {
    ripple.set_theme(&adder, dark)
    stitch_cube_set_theme(&cube, i32(dark))
    stitch_nested_set_theme(&nested, i32(dark))
}

pane_pointer :: proc(port, x, y, buttons, kind: u32) -> bool {
    switch port {
    case 0: return ripple.pointer(&adder, x, y, buttons, kind)
    case 1: return stitch_cube_pointer(&cube, x, y, buttons, kind) != 0
    case 2: return stitch_nested_pointer(&nested, x, y, buttons, kind) != 0
    }
    return false
}

nested_key :: proc(code, state: u32) -> bool {
    return stitch_nested_key(&nested, code, state) != 0
}

animate_cube :: proc() -> bool {
    w := &wins[1]
    return !stage_b && w.used && w.visible && !w.paused && stitch_cube_tick(&cube) != 0
}

render_pane :: proc(port: u32) -> []u8 {
    switch port {
    case 0: ripple.render(&adder); return adder.pixels[:]
    case 1: stitch_cube_render(&cube); return cube.pixels[:]
    case 2: stitch_nested_render(&nested); return nested.pixels[:]
    }
    return nil
}

sync_stage_a_surfaces :: proc(r: draw.Ring) -> fe.Error {
    if stage_b || caps.feature_bits & FE_FEATURE_SURFACES == 0 { return .None }
    changed := [STAGE_A_COUNT]^b8{&adder.dirty, &cube.dirty, &nested.dirty}
    created, retired, uploaded: [STAGE_A_COUNT]bool
    for i in u32(0)..<STAGE_A_COUNT {
        handle := (sa_gen[i] << 16) | (i+1)
        if sa_pending_destroy[i] && sa_created[i] {
            draw.destroy(r, handle) or_return
            retired[i] = true
            continue
        }
        if !wins[i].used || !wins[i].visible { continue }
        w, h := pane_size(i)
        if !sa_created[i] {
            draw.create(r, handle, w, h) or_return
            created[i] = true
        } else if !changed[i]^ {
            continue
        }
        pixels := render_pane(i)
        // The C rasterizer clears its flag. Keep the upload pending until
        // every pane fits the same command ring, including on a short write.
        changed[i]^ = true
        draw.upload_bytes(r, handle, {0, 0, w, h}, pixels[:w*h*4]) or_return
        uploaded[i] = true
    }
    for i in u32(0)..<STAGE_A_COUNT {
        if retired[i] {
            sa_created[i], sa_pending_destroy[i] = false, false
            if sa_gen[i] < 65534 { sa_gen[i] += 1 }
        }
        if created[i] {
            sa_created[i] = true
            w := &wins[i]
            w.handle, w.epoch = (sa_gen[i] << 16) | (i+1), 1
            w.tex_w, w.tex_h = pane_size(i)
        }
        if uploaded[i] { changed[i]^ = false }
    }
    return .None
}
