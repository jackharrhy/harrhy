package vector

import fe "computer:posix"
import "../theme"

Theme :: theme.Theme
Face :: theme.Face
preset :: theme.preset
apply_theme :: theme.apply_theme
bond :: theme.bond
Color_Grade :: theme.Color_Grade
color_mix :: theme.color_mix
color_matrix :: theme.color_matrix
color_neutral :: theme.color_neutral
color_warm :: theme.color_warm
color_alpha :: theme.color_alpha

paper :: proc(t: ^Theme) -> Paper { return t.flags & 1 != 0 ? .Graphite : .Bond }

load_theme :: proc(t: ^Theme, h: fe.Host, mounted: bool) {
    theme.graphite(t)
    if mounted {
        buf: [320]u8
        for path in ([?]cstring{"/mnt/theme/active.fgs1", "/mnt/docs/theme/active.fgs1"}) {
            data, err := fe.read_file(h, path, buf[:])
            if err == .None && apply_theme(t, data) { return }
        }
    }
}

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

