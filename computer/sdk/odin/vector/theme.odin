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
    fb_ui_color_mix :: proc(a, b: u32, t: f32) -> u32 ---
    fb_ui_color_matrix :: proc(hue, light, grade: u32) -> u32 ---
    fb_ui_color_neutral :: proc(step: u32) -> u32 ---
    fb_ui_color_warm :: proc(step: u32) -> u32 ---
}

bond :: proc(t: ^Theme) { fb_ui_bond(t) }

// FB-STD-008 Oklab/OKLCH color derivations — use these instead of hardcoded hex literals.
Color_Grade :: enum u32 { Muted = 0, Standard = 1, Vivid_P3 = 2 }

color_mix :: proc(a, b: u32, t: f32) -> u32 { return fb_ui_color_mix(a, b, t) }
color_matrix :: proc(hue, light: u32, grade: Color_Grade = .Standard) -> u32 { return fb_ui_color_matrix(hue, light, u32(grade)) }
color_neutral :: proc(step: u32) -> u32 { return fb_ui_color_neutral(step) }
color_warm :: proc(step: u32) -> u32 { return fb_ui_color_warm(step) }
color_alpha :: proc(rgba: u32, alpha: u8) -> u32 { return (rgba & 0x00FFFFFF) | (u32(alpha) << 24) }

// Semantic, hue-agnostic surface & state roles derived mathematically from the active Theme.
surface_well :: proc(t: ^Theme) -> u32       { return color_mix(t.bg_win, t.bg_desk, 0.60) }
surface_row_alt :: proc(t: ^Theme) -> u32    { return color_mix(t.bg_win, t.bg_surface, 0.45) }
surface_row_active :: proc(t: ^Theme) -> u32 { return color_mix(t.bg_win, t.bg_surface, 0.85) }
surface_beat :: proc(t: ^Theme) -> u32       { return color_mix(t.bg_control, t.border_idle, 0.45) }
surface_selection :: proc(t: ^Theme) -> u32  { return color_mix(t.bg_win, t.wire_copper, 0.35) }
surface_toggle :: proc(t: ^Theme) -> u32     { return color_mix(t.bg_bar, t.wire_copper, 0.35) }
grid_minor :: proc(t: ^Theme) -> u32         { return color_mix(t.bg_win, t.border_idle, 0.60) }
grid_major :: proc(t: ^Theme) -> u32         { return color_mix(t.bg_win, t.border_focus, 0.45) }

// Semantic signal & syntax roles (never name a hue in a cart; let the theme decide).
Signal_Role :: enum u32 {
    Clock,
    Events,
    Registers,
    Notes,
    Shader,
    Image,
    Keyword,
    Literal,
}

role_signal :: proc(t: ^Theme, role: Signal_Role) -> u32 {
    l: u32 = 6 if paper(t) == .Graphite else 3
    switch role {
    case .Clock:     return color_matrix(5, l)
    case .Events:    return color_matrix(8, l)
    case .Registers: return t.signal_ok
    case .Notes:     return color_matrix(10, l)
    case .Shader:    return color_matrix(11, l)
    case .Image:     return t.signal_warn
    case .Keyword:   return color_matrix(11, l)
    case .Literal:   return color_matrix(8, l)
    }
    return t.signal_accent
}

// Deterministic semantic channel/track colors for multi-lane instruments & trackers.
role_channel :: proc(t: ^Theme, index: u32) -> u32 {
    l: u32 = 6 if paper(t) == .Graphite else 3
    hues := [8]u32{8, 10, 3, 5, 11, 2, 7, 1}
    return color_matrix(hues[index % 8], l)
}

