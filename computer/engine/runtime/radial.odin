package simulation

import cfg "direct:cart/config"

import "core:math/linalg"
import kv "computer:kv3"
import "computer:draw"


WHEEL_SIDE :: 464
// The console and editor keep separate FE surfaces. Upload copies each
// rectangle, so both can paint into the same scratch pixels in a tick.
ui_pixels: [max(WHEEL_SIDE*WHEEL_SIDE, CONSOLE_W*CONSOLE_H)]u32le

engine_ui_bytes :: proc() -> u32 {
    return drawer.open ? CONSOLE_W*CONSOLE_H*4 : WHEEL_SIDE*WHEEL_SIDE*4
}

Choice :: struct {
    id, label, kind, action: string,
    color: u32,
}

Wheel :: struct {
    title: string,
    open, menu: i32,
    created: b32,
    stage, hover, ring: i32,
    modes, items, side, page, pages, reticle: u32,
    hub, inner0, inner1, outer0, outer1: f32,
    press: [2]f32,
    mode: [12]Choice,
    item: [20]Choice,
}

Editor_View :: struct {
    eye, forward, right: Vec,
    width, height, focal: f32,
    unsaved: b32,
    tile_count, tile_side, material_count, page_size: u32,
    tiles: [^]u8,
    finishes: [^][4]u8,
}

// Use the same approximation for hit testing and painting wedge boundaries.
sector :: proc(x, y: f32, count: u32) -> i32 {
    if count == 0 { return 0 }
    a, b := abs(x), abs(y)
    q := min(a,b)/max(f32(0.001), a, b)
    s := q*(PI*0.25 + 0.273*(1-q))
    if a > b { s = PI*0.5-s }
    if y > 0 { s = PI-s }
    if x < 0 { s = 2*PI-s }
    return i32(s*f32(count)/(2*PI)+0.5)%i32(count)
}

wheel_hover :: proc(w: ^Wheel, x, y: f32) -> bool {
    d := sqrt(x*x+y*y)*WHEEL_SIDE/max(1, f32(w.side))
    ring, index := i32(0), i32(-1)
    if d >= w.hub {
        if w.menu == 0 && d <= w.inner1+3 {
            ring, index = 1, sector(x, y, w.modes)
            if index != w.stage { wheel_stage(u32(index)) }
        } else if w.items > 0 {
            ring, index = 2, sector(x, y, w.items)
        }
    }
    changed := ring != w.ring || index != w.hover
    w.ring, w.hover = ring, index
    return changed
}

wheel_input :: proc(v: ^Editor_State, e: ^Input_Event) -> bool {
    w := &wheel
    x, y := studio.x-v.width*0.5, studio.y-v.height*0.5
    key, state := e.u[0], e.u[1]
    q := e.tag == .Key && key == 20
    ptr := e.tag == .Pointer
    if w.open == 0 {
        if !(q && state == 1 && e.u[2]&10 == 0) && !(ptr && state == 1 && key & 2 != 0) { return false }
        w.open = q ? 1 : 2
        w.press = {studio.x,studio.y}
        wheel_begin(v, q)
        w.hover, w.ring = -1, 0
        return true
    }
    if (e.tag == .Key && key == 41 && state == 1) || (ptr && state == 4) {
        wheel_close()
        return true
    }
    if e.tag == .Key && key < len(v.keys) && state == 0 { v.keys[key] = 0 }
    if ptr && state == 3 && e.f[5] != 0 {
        if w.pages > 1 {
            w.page = (w.page + (e.f[5] < 0 ? 1 : w.pages-1)) % w.pages
            wheel_library(w.item[0].kind == "sample")
        } else if w.menu == 0 {
            wheel_stage((u32(w.stage)+(e.f[5] < 0 ? 1 : w.modes-1))%w.modes)
        }
        w.hover, w.ring = -1, 0
        studio.refresh = true
        return true
    }
    // Opening is neutral until the user moves or explicitly clicks. A
    // right-click released in place must never run an unrelated action.
    click := ptr && state == 1 && key & 1 != 0
    release := ptr && state == 2 && key & 2 == 0 && w.open == 2
    // A coalesced release can be the only event carrying the final location.
    offset := [2]f32{studio.x,studio.y} - w.press
    if w.open == 2 && !click && abs(offset.x)+abs(offset.y) < 4 { x,y = 0,0 }
    if (click || release || (ptr && state == 0)) && wheel_hover(w, x, y) { studio.refresh = true }
    if click || (q && state == 0 && w.open == 1) ||
       release {
        ring, i := w.ring, w.hover
        wheel_close()
        if ring == 2 && i >= 0 && i < i32(w.items) {
            wheel_choose(w.item[i])
        } else if ring == 1 {
            id := w.mode[w.stage].id
            switch id {
            case "select": studio_tool("move")
            case "create": studio_tool("place")
            case "paint", "delete", "color": studio_tool(id)
            }
        }
    }
    return true
}

center_label :: proc(p: Panel, x, y: int, s: string, color: u32) {
    label(p, x-len(s)*4, y-8, s, color)
}

stroke :: proc(p: Panel, x, y, u, v: int, color: u32) {
    n := 1+max(abs(x-u), abs(y-v))
    for k in 0..=n {
        ui_pixel(p, x+(u-x)*k/n, y+(v-y)*k/n, color)
    }
}

// Coordinate pairs on a 13 by 13 grid. Spaces lift the pen.
icon_path :: proc(id: string) -> string {
    switch id {
    case "plate": return "afgbmfgjaf afajgmmjmf gjgm"
    case "tire": return "agccgakcmgkkgmckag eggeiggie geeg"
    case "chair": return "cbbcbililmlkbkbm cbebeglgli"
    case "undo": return "aeeb ebaeei aejeldljhl"
    case "bolt": return "acbakambicac ccclilid ceie cgie cijg ckjj"
    case "cut": return "bblbllblbb eggeiggie eg"
    case "box": return "adgamdmjgmajadggmd gggm"
    case "ramp": return "abfdmmgmakab fdflmm akfl"
    case "stairs": return "alaididfgfgcjcmcmlal"
    case "cylinder": return "bceaialcljilelbjbceeielc"
    case "prism": return "bcgalcgebcbkgmlklc gegm"
    case "cone": return "gaakemimmkga akeiiimk"
    case "sphere": return "agccgakcmgkkgmckag gaeddjgmjjidga agdijimg"
    case "arch": return "amagcdgakdmgmmjmjgifgeefdgdmam"
    case "calabi_yau": return "agddjamdjmdjag gajdmjgmdgga ddjdjjdjdd"
    case "text": return "bdbblbld gbgl elil hbhl"
    case "surf_curve": return "acbfehhlmljhifhcac ehif hlhc"
    case "terrain": return "akdegiicmjijgmak giij deij"
    case "light": return "ejegceccebibkckeigijej elil glgm"
    case "portal": return "cmccgakckmcm efifgjef"
    }
    if matches_name(id, "spawn_", true) { return "ecgaicgeec gegidm gijm cgggkg" }
    if matches_name(id, "device_", true) { return "bdldljbjbd dggg jgjh flhl" }
    return ""
}

tool_icon :: proc(p: Panel, x, y: int, id: string, color: u32) {
    path := icon_path(id)
    u, v, lift := 0, 0, true
    for i := 0; i+1 < len(path); {
        if path[i] == ' ' { lift = true; i += 1; continue }
        if path[i+1] == ' ' { i += 1; continue }
        a := x + (int(path[i])-'g')*2
        b := y + (int(path[i+1])-'g')*2
        i += 2
        if !lift {
            stroke(p, u, v, a, b, color)
            stroke(p, u+1, v, a+1, b, color)
        }
        u, v, lift = a, b, false
    }
}

swatch :: proc(v: ^Editor_View, id: u32, x, y: int) -> u32 {
    if id >= v.material_count { return 0 }
    entry := v.finishes[id]
    tile, side := u32(entry[0]), int(v.tile_side)
    sample: [^]u8
    if tile > 0 && tile <= v.tile_count && side > 104 {
        offset := (int(tile)-1)*side*side + (y*4+64)*side + (x+16)*3
        sample = v.tiles[4*offset:]
    }
    pixel := u32(0xff000000)
    for i in 0..<3 {
        channel := sample == nil ? u32(255) : u32(sample[i])
        pixel |= ((channel*u32(entry[i+1])+127)/255) << uint(8*i)
    }
    return pixel
}

paint_choices :: proc(p: Panel, w: ^Wheel, v: ^Editor_View, choices: []Choice, outer: bool) {
    hues := [?]u32{0xff4563d1, 0xff3dccff, 0xff3dbd66, 0xffbab219,
                   0xffe07038, 0xffcc528f, 0xffe5f0f2, 0xff382e29}
    radius := outer ? f32(151) : f32(75)
    if w.title!="" { radius=(w.outer0+w.outer1)*0.5 }
    for &item, i in choices {
        angle := f32(i*2)*PI/f32(len(choices))
        x := 232+int(sine(angle)*radius)
        y := 232-int(sine(angle+0.5*PI)*radius)
        s := item.label
        selected := outer ? (w.ring == 2 && i32(i) == w.hover) : w.stage == i32(i)
        color := selected ? u32(0xff231e19) : u32(0xfff7f6f4)
        if !outer {
            if s == "entities" { s = "entity" }
        } else {
            if len(s) >= 8 {
                if x < 134 { x += 9 } else if x > 330 { x -= 9 }
            }
            kind := item.kind
            switch kind {
            case "material", "color":
                for dy in -10..=10 {
                    for dx in -16..=16 {
                        c := hues[i%len(hues)]
                        if kind == "material" { c = swatch(v, w.page*v.page_size+u32(i), dx, dy) }
                        ui_pixel(p, x+dx, y+dy-9, c)
                    }
                }
                y += 14
            case "brush", "entity":
                tool_icon(p, x, y-9, item.id, selected ? color : w.mode[w.stage].color)
                y += 15
            }
        }
        center_label(p, x, y, s[:min(11,len(s))], color)
    }
}

paint_wheel :: proc(p: Panel, w: ^Wheel, v: ^Editor_View) {
    accent := w.mode[w.stage].color
    for y in -196..=196 {
        for x in -196..=196 {
            d := f32(x*x + y*y)
            color: u32
            if d > w.outer1*w.outer1 { continue }
            if d < w.hub*w.hub {
                color = 0xff27221f
            } else if w.menu == 0 && d >= w.inner0*w.inner0 && d <= w.inner1*w.inner1 {
                i := sector(f32(x), f32(y), w.modes)
                color = i == w.stage ? accent : (i & 1 != 0 ? 0xff36312c : 0xff403a34)
            } else if w.items != 0 && d >= w.outer0*w.outer0 {
                i := sector(f32(x), f32(y), w.items)
                color = i & 1 != 0 ? 0xf4282421 : 0xf4322c28
                if (i == w.hover && w.ring == 2) || d > (w.outer1-3)*(w.outer1-3) { color = accent }
            } else { continue }
            ui_pixel(p, 232+x, 232+y, color)
        }
    }
    if w.pages > 1 {
        page: Label
        put(&page, "scroll  ")
        number(&page, w.page+1)
        put(&page, " / ")
        number(&page, w.pages)
        center_label(p, 232, 15, text(&page), 0xfff0efef)
    }
    title := w.menu == 3 ? "PICK" : (w.menu != 0 ? "OBJECT" : "EDIT")
    if w.title!="" {
        center_label(p,232,232,w.title,accent)
        paint_choices(p,w,v,w.item[:w.items],true)
        return
    }
    center_label(p, 232, 224, title, accent)
    center_label(p, 232, 241, v.unsaved ? "unsaved" : "map", 0xfff0efef)
    if w.ring == 2 && w.hover >= 0 {
        hint: Label
        put(&hint, w.open == 1 ? "Release Q  /  " : (w.open == 2 ? "Release  /  " : "Pick  /  "))
        put(&hint, w.item[w.hover].label)
        half := 4*hint.n+10
        ui_fill(p, 232-half, 433, 2*half+1, 26, 0xf4282421)
        center_label(p, 232, 446, text(&hint), 0xffffffff)
    }
    if w.menu == 0 { paint_choices(p, w, v, w.mode[:w.modes], false) }
    paint_choices(p, w, v, w.item[:w.items], true)
}

paint_inspector :: proc(p: Panel, sheet: ^Inspector) {
    ui_fill(p, 12, 85, 440, 294, 0xf3292420)
    ui_fill(p, 12, 202, 440, 29, 0xff55483b)
    center_label(p, 232, 106, "OBJECT PROPERTIES", 0xff88daff)
    for i in -2..=2 {
        row := int(sheet.row)+i
        if row < 0 { continue }
        name: [48]u8
        if inspect_row(u32(row), name[:]) == nil && i != 0 { continue }
        key := line_text(name[:])
        if len(key) == 0 { key = sheet.edit_key ? "+ property name" : line_text(sheet.name[:]) }
        center_label(p, 232, 216+27*i, key, i == 0 ? 0xffe6f4ff : 0xffaea99f)
    }
    s := sheet.edit_key ? line_text(sheet.name[:]) : line_text(sheet.value[:])
    caret := min(int(sheet.caret), len(s))
    start := max(0, caret-46)
    window := s[start:min(len(s),start+50)]
    center_label(p, 232, 302, window, sheet.replace ? 0xff8ad9ff : 0xfff9f9f9)
    ui_fill(p, 232-len(window)*4+(caret-start)*8, 293, 1, 18, 0xff8ad9ff)
    error := line_text(sheet.error[:])
    hint := len(error) > 0 ? error : "Tab / arrows   select field     type to replace"
    center_label(p, 232, 331, hint, 0xffcfae87)
    center_label(p, 232, 355, "Enter   apply      Esc   cancel", 0xfff9f9f9)
}

Guide_Canvas :: struct {
    panel: Panel,
    view: ^Editor_View,
    up: Vec,
    scale: f32,
}

project_guide :: proc(canvas: ^Guide_Canvas, point: Vec) -> (x, y: int, visible: bool) {
    v := canvas.view
    delta := point-v.eye
    z := dot(v.forward, delta)
    if z <= 0.03 { return 0, 0, false }
    s := canvas.scale/(z*max(1, v.width, v.height))
    x = 232+int(clamp(dot(v.right, delta)*s, -2048, 2048))
    y = 232-int(clamp(dot(canvas.up, delta)*s, -2048, 2048))
    return x, y, true
}

Guide_Kind :: enum u32 { Cross, Circle, Line, Box }

draw_guide :: proc(canvas: ^Guide_Canvas, kind: Guide_Kind, a, b: Vec, color: u32) {
    p := canvas.panel
    switch kind {
    case .Cross, .Circle:
        x, y, ok := project_guide(canvas, a)
        if ok { center_label(p, x, y, kind == .Cross ? "+" : "o", color) }
    case .Line:
        x, y, ok := project_guide(canvas, a)
        u, v, end_ok := project_guide(canvas, b)
        if ok && end_ok { stroke(p, x, y, u, v, color) }
    case .Box:
        x, y: [8]int
        ok: [8]bool
        for i in 0..<8 {
            point := Vec{i&1 != 0 ? b.x : a.x, i&2 != 0 ? b.y : a.y, i&4 != 0 ? b.z : a.z}
            x[i], y[i], ok[i] = project_guide(canvas, point)
        }
        for i in 0..<8 {
            if !ok[i] { continue }
            for bit in ([3]int{1, 2, 4}) {
                j := i | bit
                if i != j && ok[j] { stroke(p, x[i], y[i], x[j], y[j], color) }
            }
        }
    }
}

studio_draw :: proc(r: draw.Ring) -> i32 {
    state := editor()
    w, sheet := &wheel, &inspector
    v := &Editor_View{
        eye=studio.eye, forward=studio_forward(), right=studio_right(),
        width=state.width, height=state.height, focal=state.focal,
        unsaved=b32(unsaved()), tile_count=catalog.tile_count, tile_side=catalog.tile_side,
        material_count=u32(len(catalog.finishes)), page_size=PAGE_SIZE,
        tiles=catalog.tiles, finishes=raw_data(catalog.finishes),
    }
    side := u32(min(WHEEL_SIDE, v.width, v.height))
    if side == 0 { return 0 }
    if w.side != side { w.side, studio.refresh = side, true }
    if !w.created {
        if draw.create(r, surface(.Radial), WHEEL_SIDE, WHEEL_SIDE) != .None { return 1 }
        w.created, studio.refresh = true, true
    }
    src := draw.Source{0, 0, WHEEL_SIDE, WHEEL_SIDE}
    if studio.refresh {
        p := Panel{ui_pixels[:WHEEL_SIDE*WHEEL_SIDE], WHEEL_SIDE, WHEEL_SIDE}
        for &pixel in p.pixels { pixel = 0 }
        if picker.id!=0 { paint_finishes(p,v) } else if sheet.open {
            paint_inspector(p, sheet)
        } else if w.open != 0 {
            paint_wheel(p, w, v)
        } else {
            if w.reticle != 0 { center_label(p, 232, 232, w.reticle == 1 ? "+" : ".", 0xffffffff) }
            canvas := Guide_Canvas{p, v, linalg.cross(v.right, v.forward), v.focal*WHEEL_SIDE}
            paint_guides(&canvas, &state)
        }
        if draw.upload(r, surface(.Radial), src, p.pixels) != .None { return 1 }
        studio.refresh = false
    }
    if picker.id!=0 {
        side = u32(f32(side)*finish_scale()+0.5)
    }
    dst := draw.Rect{i32(v.width-f32(side))/2, i32(v.height-f32(side))/2, side, side}
    if picker.id==0 && !sheet.open && w.open == 0 {
        ratio := WHEEL_SIDE/max(v.width, v.height)
        src.w = u32(max(1, v.width*ratio+0.5))
        src.h = u32(max(1, v.height*ratio+0.5))
        src.x, src.y = (WHEEL_SIDE-src.w)/2, (WHEEL_SIDE-src.h)/2
        dst = {0, 0, u32(v.width), u32(v.height)}
    }
    return i32(draw.composite(r, {surface(.Radial), .Nearest_Over, 1, src, dst, dst}) != .None)
}

draw_start :: proc(canvas: ^Guide_Canvas, feet: Vec, degrees: f32, color: u32) {
    dir := facing(degrees*PI/180)
    side := Vec{-dir.z,0,dir.x}
    p := feet+Vec{0,0.08,0}
    tip := p+dir*1.4
    draw_guide(canvas,.Line,p,p+Vec{0,cfg.MOVE_EYE,0},color)
    draw_guide(canvas,.Line,p,tip,color)
    for sign in ([2]f32{-1,1}) {
        draw_guide(canvas,.Line,tip,tip-dir*0.45+side*sign*0.32,color)
    }
}

paint_guides :: proc(canvas: ^Guide_Canvas, v: ^Editor_State) {
    green :: 0xffb8ff63
    amber :: 0xff6acfff
    for it := doc.list.items; it != nil; it = it.next {
        a, b: Vec
        if !object_box(it.value, &a, &b) { continue }
        selected := item_id(it.value) == doc.selected
        if selected {
            if studio.mode == .Move { a += studio.drag }
            if studio.mode == .Move || studio.mode == .Resize { b += studio.drag }
            draw_guide(canvas, .Box, a, b, 0xff5bdfff)
        }
        if kind_of(it.value) == "spawn" && kv.text(kv.get(it.value,"role")) != "bag" {
            p := (a+b)*0.5
            if kv.get(it.value,"min") != nil { p.y = a.y < 0 && b.y >= 0 ? 0 : max(a.y,p.y-0.5) }
            draw_start(canvas,p,spawn_degrees(it.value),selected ? amber : green)
        } else if !selected {
            switch kind_of(it.value) {
            case "light", "spawn", "device", "ent": draw_guide(canvas, .Cross, a+(b-a)*0.5, {}, 0xfface9a8)
            }
        }
    }
    if studio.tool == "color" && studio.scope == 2 { draw_guide(canvas, .Circle, studio.ghost, {}, green) }
    if studio.tool == "vertex" {
        if points := control_points(item_value(doc.selected)); points != nil {
            index := 0
            for it := points.items; it != nil; it = it.next {
                index += 1
                a := kv.point(it.value, studio.eye)
                if studio.mode == .Vertex && studio.vertex == index { a += studio.drag }
                draw_guide(canvas, .Circle, a, {}, green)
            }
        }
    } else {
        for point in studio.points[:studio.count] { draw_guide(canvas, .Cross, point, {}, green) }
    }
    if studio.tool == "draw" || studio.tool == "clip" {
        solid := studio.tool == "draw"
        offset := Vec{0,studio.rise,0}
        for a, i in studio.points[:studio.count] {
            if !solid && i > 0 { break }
            b := i+1 < studio.count ? studio.points[i+1] : studio.ghost
            draw_guide(canvas, .Line, a, b, amber)
            if solid {
                draw_guide(canvas, .Line, a, a+offset, amber)
                draw_guide(canvas, .Line, a+offset, b+offset, green)
            }
        }
        if solid && studio.count > 1 { draw_guide(canvas, .Line, studio.ghost, studio.points[0], amber) }
    }
    if terrain_tool() {
        g, center := terrain_point(v)
        if g != nil {
            a := center+Vec{0,0,studio.radius}
            visible := field_surface(g, &a)
            for j in 1..=40 {
                t := 2*PI*f32(j)/40
                b := center+Vec{sine(t),0,sine(t+HALF_PI)}*studio.radius
                next := field_surface(g, &b)
                if visible && next { draw_guide(canvas, .Line, a, b, amber) }
                visible, a = next, b
            }
        }
    }
    if studio.tool == "place" {
        if placing_start() {
            color := studio.blocked ? u32(0xff5544ff) : u32(green)
            half := Vec{cfg.MOVE_RADIUS,0,cfg.MOVE_RADIUS}
            draw_guide(canvas,.Box,studio.ghost-half,studio.ghost+half+Vec{0,cfg.MOVE_STAND,0},color)
            draw_start(canvas,studio.ghost,studio.rotation,color)
        } else {
            half := studio.size*0.5
            draw_guide(canvas, .Box, studio.ghost-half, studio.ghost+half, green)
        }
    }
}

finish_scale :: proc() -> f32 {
    t:=min(1,f32(view_clock-picker.opened)/48)
    return 1-0.22*(1-t)*(1-t)*(1-t)
}

// Index the fixed wheel once per sector count. Hover and scrolling only
// change the palette and swatches, never the wedge boundaries.
finish_mask: [WHEEL_SIDE*WHEEL_SIDE]u8
finish_sectors: u32

finish_background :: proc(p: Panel, count: u32) {
    if count != finish_sectors {
        finish_sectors = count
        for y in -202..=202 {
            for x in -202..=202 {
                d := x*x+y*y
                if d>202*202 || (d>96*96 && d<101*101) { continue }
                tag := u8(1)
                if d>96*96 {
                    index := sector(f32(x),f32(y),count)
                    a := (f32(index)+0.5)*2*PI/f32(count)
                    tag = 3+u8(index)*2+u8(d>199*199)
                    if abs(f32(x)*sine(a+HALF_PI)+f32(y)*sine(a))<0.8 { tag=2 }
                }
                finish_mask[(232+y)*WHEEL_SIDE+232+x] = tag
            }
        }
    }
    colors: [3+2*PAGE_SIZE]u32le
    colors[1],colors[2] = 0xf01e1c1b,0x80676361
    for i in 3..<len(colors) { colors[i]=0xe8272524 }
    if picker.hover>=0 && picker.hover<i32(count) {
        i := 3+2*picker.hover
        colors[i],colors[i+1] = 0xf64b4641,0xffe6dcce
    }
    for tag,i in finish_mask { p.pixels[i]=colors[tag] }
}

paint_finishes :: proc(p:Panel,v:^Editor_View) {
    count:=min(PAGE_SIZE,picker.count)
    finish_background(p,count)
    if picker.brush || picker.lamp.mount!=0 { return }
    for i in 0..<count {
        name:=finish_at((picker.index+i)%picker.count)
        angle:=f32(i)*2*PI/f32(count)
        x:=232+int(151*sine(angle))
        y:=232-int(151*sine(angle+HALF_PI))
        selected:=i32(i)==picker.hover
        size:=36 if selected else 32
        for &entry,j in catalog.library[:len(catalog.finishes)] {
            if line_text(entry[:])!=name { continue }
            material:=v.finishes[j]
            tile,side:=u32(material[0]),int(v.tile_side)
            for dy in -size-2..=size+2 {
                for dx in -size-2..=size+2 {
                    d:=dx*dx+dy*dy
                    if d>(size+2)*(size+2) { continue }
                    if d>size*size {
                        ui_pixel(p,x+dx,y+dy,0xfff4f0eb if selected else 0xff635e58)
                        continue
                    }
                    pixel:=u32(0xff000000)
                    for ch in 0..<3 {
                        value:=u32(255)
                        if tile>0 && tile<=v.tile_count && side>0 {
                            u:=(dx+size)*side/(2*size+1)
                            t:=(dy+size)*side/(2*size+1)
                            value=u32(v.tiles[4*((int(tile)-1)*side*side+t*side+u)+ch])
                        }
                        pixel|=((value*u32(material[ch+1])+127)/255)<<uint(8*ch)
                    }
                    ui_pixel(p,x+dx,y+dy,pixel)
                }
            }
            break
        }
    }
    ui_fill(p,39,439,386,25,0xed1e1c1b)
}
