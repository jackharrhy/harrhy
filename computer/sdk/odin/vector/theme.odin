package vector

import fe "computer:posix"

// Native fb_theme_t. Only the shared FBT1 decoder reads the 320 wire bytes.
Theme :: struct {
    flags: u32,
    bg_desk, bg_dot, bg_bar, bg_surface, bg_win, bg_title_idle, bg_title_focus: u32,
    bg_control, bg_control_hover, bg_control_active: u32,
    border_idle, border_focus, border_subtle: u32,
    ink_primary, ink_secondary, ink_muted, ink_on_accent: u32,
    signal_accent, signal_ok, signal_warn, signal_fault, wire_copper, note_bg, scrim: u32,
    bar_h, title_h, border_idle_px, border_focus_px, tile_gap, ui_font_px, mono_font_px, reserved: u16,
    name: [24]u8,
    paths: [Face][40]u8,
}
#assert(size_of(Theme) == 300 && offset_of(Theme, paths) == 140)

foreign import themes "footbag.o"
@(private, default_calling_convention="c")
foreign themes {
    fb_ui_graphite :: proc(t: ^Theme) ---
    fb_theme_preset_bytes :: proc(preset: u32, out: [^]u8, capacity: u32) -> i32 ---
    fb_ui_theme :: proc(src: [^]u8, n: u32, t: ^Theme) -> i32 ---
}

paper :: proc(t: ^Theme) -> Paper { return t.flags & 1 != 0 ? .Graphite : .Bond }

preset :: proc(dark: bool, dst: []byte) -> bool {
    return len(dst) == 320 && fb_theme_preset_bytes(u32(dark), raw_data(dst), 320) == 1
}

apply_theme :: proc(t: ^Theme, bytes: []u8) -> bool {
    return len(bytes) == 320 && fb_ui_theme(raw_data(bytes), 320, t) == 1
}

load_theme :: proc(t: ^Theme, h: fe.Host, mounted: bool) {
    fb_ui_graphite(t)
    if mounted {
        buf: [320]u8
        for path in ([?]cstring{"/mnt/theme/active.fgs1", "/mnt/docs/theme/active.fgs1"}) {
            data, err := fe.read_file(h, path, buf[:])
            if err == .None && apply_theme(t, data) { return }
        }
    }
}

@(private, default_calling_convention="c")
foreign themes {
    fb_ui_bond :: proc(t: ^Theme) ---
}

bond :: proc(t: ^Theme) { fb_ui_bond(t) }

