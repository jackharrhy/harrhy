// FBT1 decoding and colour operations shared by graphics carts and native clients.
package theme

Face :: enum { UI, Bold, Mono, Mono_Bold }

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

when ODIN_OS == .Freestanding || ODIN_OS == .WASI {
    foreign import themes "footbag.o"
} else when ODIN_OS == .Windows {
    foreign import themes "system:computer_core_c89.lib"
} else {
    foreign import themes "system:computer_core_c89"
}
@(private, default_calling_convention="c")
foreign themes {
    fb_ui_graphite :: proc(t: ^Theme) ---
    fb_theme_preset_bytes :: proc(preset: u32, out: [^]u8, capacity: u32) -> i32 ---
    fb_ui_theme :: proc(src: [^]u8, n: u32, t: ^Theme) -> i32 ---
}

graphite :: proc "contextless"(t: ^Theme) { fb_ui_graphite(t) }

preset :: proc(dark: bool, dst: []byte) -> bool {
    return len(dst) == 320 && fb_theme_preset_bytes(u32(dark), raw_data(dst), 320) == 1
}

apply_theme :: proc(t: ^Theme, bytes: []u8) -> bool {
    return len(bytes) == 320 && fb_ui_theme(raw_data(bytes), 320, t) == 1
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

color_mix :: proc "contextless"(a, b: u32, t: f32) -> u32 { return fb_ui_color_mix(a, b, t) }
color_matrix :: proc "contextless"(hue, light: u32, grade: Color_Grade = .Standard) -> u32 { return fb_ui_color_matrix(hue, light, u32(grade)) }
color_neutral :: proc(step: u32) -> u32 { return fb_ui_color_neutral(step) }
color_warm :: proc(step: u32) -> u32 { return fb_ui_color_warm(step) }
color_alpha :: proc(rgba: u32, alpha: u8) -> u32 { return (rgba & 0x00FFFFFF) | (u32(alpha) << 24) }
