package stitch

import view_api "shared:canvas"

import v "computer:vector"
import fe "computer:posix"
import "computer:draw"

themes: [2]v.Theme
fonts: v.Fonts
font_blob: [FONT_BLOB_CAP]u8
hits: []Hit
hit_count: u32

init_ui :: proc(h: fe.Host, files: bool) {
    dark = true
    hit_count = 0
    fonts = {}
    v.bond(&themes[0])
    v.load_theme(&themes[1],h,false)
    if !files { return }

    raw: [320]u8
    paths := [?]cstring{"/mnt/docs/theme/bond.fgs1", "/mnt/docs/theme/graphite.fgs1", "/mnt/docs/theme/active.fgs1"}
    for path, i in paths {
        data, err := fe.read_file(h,path,raw[:])
        decoded: v.Theme
        if err != .None || !v.apply_theme(&decoded,data) { continue }
        if i < len(themes) {
            themes[i] = decoded
        } else {
            dark = v.paper(&decoded) == .Graphite
            themes[int(dark)] = decoded
        }
    }
    v.load_fonts(&fonts,h,active_theme(),font_blob[:])
}

fonts_pending :: proc() -> bool {
    if !use_layers() { return false }
    if fonts.ready {
        for &f in fonts.faces {
            if !f.uploaded { return true }
        }
    }
    return false
}

upload_fonts :: proc(r: draw.Ring) -> fe.Error {
    return v.upload_fonts(&fonts,r)
}

// Register controls in paint order. The last hit wins, including overlaps
// between the workspace, a floating pane and the context menu.
push_hit :: proc(kind: u32, x0,y0,x1,y1: f32, a: u32 = 0, b: u32 = 0) {
    if hit_count >= u32(len(hits)) && !extend(&hits,max(16,len(hits)*2)) { return }
    if x1 <= x0 || y1 <= y0 { return }
    hits[hit_count] = {kind,a,b,x0,y0,x1,y1}
    hit_count += 1
}

is_hov :: proc(kind: u32, a: u32 = 0, b: u32 = 0) -> bool {
    return hover_kind == kind && hover_a == a && hover_b == b
}

find_top_hit :: proc(x,y: f32) -> ^Hit {
    for i := hit_count; i != 0; i -= 1 {
        hit := &hits[i-1]
        if view_api.hit({x,y},{hit.x0,hit.y0},{hit.x1,hit.y1}) { return hit }
    }
    return nil
}

socket :: proc(b: v.Canvas, disc: u32, x,y,outer,inner: f32, rim,hole: u32) {
    v.instance(b,0,disc,x,y,outer,0,0,outer,rim)
    v.instance(b,0,disc,x,y,inner,0,0,inner,hole)
}

hover_bg :: proc(t: ^v.Theme, kind: u32, id: u32 = 0, rest: u32 = 0) -> u32 {
    return is_hov(kind,id) ? t.bg_control_hover : rest
}

alert_ink :: proc(t: ^v.Theme) -> u32 { return dark ? t.ink_primary : t.ink_on_accent }

// Firmware without mounted fonts uses the BIOS ink pen. Its stroke
// glyphs have a different width and clipping rule from the UI faces.
text_run :: proc(b: v.Canvas, face: v.Face, px,x,base: f32, text: string, color: u32) {
    v.run(b,&fonts,face,px,x,base,text,fonts.ready ? color : 0)
}

text_clip :: proc(b: v.Canvas, face: v.Face, px,x,base,width: f32, text: string, color: u32) {
    if width <= 6 || len(text) == 0 { return }
    if fonts.ready {
        v.text(b,&fonts,face,px,x,base,width,text,color)
    } else {
        fit := min(len(text),int(width/(px*0.52)))
        text_run(b,face,px,x,base,text[:fit],color)
    }
}

button :: proc(b: v.Canvas, x,y,w,h: f32, bg,edge,ink: u32,
               face: v.Face, text: string, px: f32, kind: u32, id: u32 = 0) {
    if bg >> 24 != 0 { v.rect(b,x,y,w,h,bg) }
    if edge >> 24 != 0 { v.border(b,x,y,w,h,1,edge) }
    left := x+max(4,(w-v.measure(&fonts,face,px,text))*0.5)
    text_clip(b,face,px,left,y+(h+px*0.72)*0.5,w-6,text,ink)
    if kind != HIT_NONE { push_hit(kind,x,y,x+w,y+h,id) }
}

window_title :: proc(w: ^Window) -> string {
    if stage_b && w.app_idx < catalog_count {
        app := &catalog[w.app_idx]
        return string(app.title[:app.title_len])
    }
    switch w.port {
    case 0: return "4-BIT ADDER [C2]"
    case 1: return "3D CUBE // SCOPE"
    }
    return "NESTED LEAVES"
}
