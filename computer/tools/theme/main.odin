// Canonical FB-STD-008 / FBT1 token emitter.
// Calls the real C implementations in sdk/fb_color.c + sdk/fb_theme.c (compiled
// with zero libc headers) to emit exact sRGB hex tokens for apps/hub.
package main

import "core:fmt"
import "core:os"
import "core:strings"

Oklab :: struct {
	L, a, b: f32,
}

Theme_Raw :: struct {
	flags:             u32,
	bg_desk:           u32,
	bg_dot:            u32,
	bg_bar:            u32,
	bg_surface:        u32,
	bg_win:            u32,
	bg_title_idle:     u32,
	bg_title_focus:    u32,
	bg_control:        u32,
	bg_control_hover:  u32,
	bg_control_active: u32,
	border_idle:       u32,
	border_focus:      u32,
	border_subtle:     u32,
	ink_primary:       u32,
	ink_secondary:     u32,
	ink_muted:         u32,
	ink_on_accent:     u32,
	signal_accent:     u32,
	signal_ok:         u32,
	signal_warn:       u32,
	signal_fault:      u32,
	wire_copper:       u32,
	note_bg:           u32,
	scrim:             u32,
	bar_h:             u16,
	title_h:           u16,
	border_idle_px:    u16,
	border_focus_px:   u16,
	tile_gap:          u16,
	ui_font_px:        u16,
	mono_font_px:      u16,
	reserved:          u16,
	name:              [24]u8,
	paths:             [4][40]u8,
}
#assert(size_of(Theme_Raw) == 300)

foreign import fb_sdk {
	"../../target/fb_color.obj",
	"../../target/fb_theme.obj",
	"../../target/fb_theme_bridge.obj",
}

@(default_calling_convention = "c")
foreign fb_sdk {
	fb_emit_init_bond :: proc(t: ^Theme_Raw) ---
	fb_emit_init_graphite :: proc(t: ^Theme_Raw) ---
	fb_emit_link_color :: proc(dark: i32) -> u32 ---
}

write_rgba :: proc(b: ^strings.Builder, key: string, c: u32) {
	r := c & 0xFF
	g := (c >> 8) & 0xFF
	bl := (c >> 16) & 0xFF
	a := (c >> 24) & 0xFF
	if a == 255 {
		fmt.sbprintf(b, "  %s: \"#%02x%02x%02x\",\n", key, r, g, bl)
	} else {
		fmt.sbprintf(b, "  %s: \"rgba(%d, %d, %d, %.3f)\",\n", key, r, g, bl, f64(a) / 255.0)
	}
}

cstr_name :: proc(arr: []u8) -> string {
	n := 0
	for n < len(arr) && arr[n] != 0 {
		n += 1
	}
	return string(arr[:n])
}

emit_preset :: proc(b: ^strings.Builder, ident: string, t: ^Theme_Raw) {
	dark := (t.flags & 1) != 0
	fmt.sbprintf(b, "export const %s = {{\n", ident)
	fmt.sbprintf(b, "  name: \"%s\",\n", cstr_name(t.name[:]))
	fmt.sbprintf(b, "  dark: %s,\n", "true" if dark else "false")
	write_rgba(b, "bgDesk", t.bg_desk)
	write_rgba(b, "bgDot", t.bg_dot)
	write_rgba(b, "bgBar", t.bg_bar)
	write_rgba(b, "bgSurface", t.bg_surface)
	write_rgba(b, "bgWin", t.bg_win)
	write_rgba(b, "bgTitleIdle", t.bg_title_idle)
	write_rgba(b, "bgTitleFocus", t.bg_title_focus)
	write_rgba(b, "bgControl", t.bg_control)
	write_rgba(b, "bgControlHover", t.bg_control_hover)
	write_rgba(b, "bgControlActive", t.bg_control_active)
	write_rgba(b, "borderIdle", t.border_idle)
	write_rgba(b, "borderFocus", t.border_focus)
	write_rgba(b, "borderSubtle", t.border_subtle)
	write_rgba(b, "inkPrimary", t.ink_primary)
	write_rgba(b, "inkSecondary", t.ink_secondary)
	write_rgba(b, "inkMuted", t.ink_muted)
	write_rgba(b, "inkOnAccent", t.ink_on_accent)
	write_rgba(b, "signalAccent", t.signal_accent)
	write_rgba(b, "signalOk", t.signal_ok)
	write_rgba(b, "signalWarn", t.signal_warn)
	write_rgba(b, "signalFault", t.signal_fault)
	write_rgba(b, "wireCopper", t.wire_copper)
	write_rgba(b, "noteBg", t.note_bg)
	write_rgba(b, "scrim", t.scrim)
	write_rgba(b, "signalLink", fb_emit_link_color(1 if dark else 0))
	strings.write_string(b, "} as const;\n\n")
}

main :: proc() {
	bond, graphite: Theme_Raw
	fb_emit_init_bond(&bond)
	fb_emit_init_graphite(&graphite)

	b: strings.Builder
	strings.builder_init(&b)
	defer strings.builder_destroy(&b)

	strings.write_string(&b, "// Generated from computer/sdk/fb_theme.h + fb_color.c (FB-STD-008 / FBT1).\n")
	strings.write_string(&b, "// Do not hand-edit. Re-run computer/tools/theme to regenerate.\n\n")
	emit_preset(&b, "FBT1_BOND", &bond)
	emit_preset(&b, "FBT1_GRAPHITE", &graphite)
	strings.write_string(&b, "export type Fbt1Preset = typeof FBT1_BOND | typeof FBT1_GRAPHITE;\n\n")
	strings.write_string(&b, "export function fbt1CssVars(t: Fbt1Preset): string {\n")
	strings.write_string(&b, "  return [\n")
	strings.write_string(&b, "    `--fb-bg-desk: ${t.bgDesk};`,\n")
	strings.write_string(&b, "    `--fb-bg-bar: ${t.bgBar};`,\n")
	strings.write_string(&b, "    `--fb-bg-surface: ${t.bgSurface};`,\n")
	strings.write_string(&b, "    `--fb-bg-win: ${t.bgWin};`,\n")
	strings.write_string(&b, "    `--fb-bg-control: ${t.bgControl};`,\n")
	strings.write_string(&b, "    `--fb-bg-control-hover: ${t.bgControlHover};`,\n")
	strings.write_string(&b, "    `--fb-bg-control-active: ${t.bgControlActive};`,\n")
	strings.write_string(&b, "    `--fb-border-idle: ${t.borderIdle};`,\n")
	strings.write_string(&b, "    `--fb-border-focus: ${t.borderFocus};`,\n")
	strings.write_string(&b, "    `--fb-border-subtle: ${t.borderSubtle};`,\n")
	strings.write_string(&b, "    `--fb-ink-primary: ${t.inkPrimary};`,\n")
	strings.write_string(&b, "    `--fb-ink-secondary: ${t.inkSecondary};`,\n")
	strings.write_string(&b, "    `--fb-ink-muted: ${t.inkMuted};`,\n")
	strings.write_string(&b, "    `--fb-ink-on-accent: ${t.inkOnAccent};`,\n")
	strings.write_string(&b, "    `--fb-signal-accent: ${t.signalAccent};`,\n")
	strings.write_string(&b, "    `--fb-signal-ok: ${t.signalOk};`,\n")
	strings.write_string(&b, "    `--fb-signal-warn: ${t.signalWarn};`,\n")
	strings.write_string(&b, "    `--fb-signal-fault: ${t.signalFault};`,\n")
	strings.write_string(&b, "    `--fb-wire-copper: ${t.wireCopper};`,\n")
	strings.write_string(&b, "    `--fb-note-bg: ${t.noteBg};`,\n")
	strings.write_string(&b, "    `--fb-signal-link: ${t.signalLink};`,\n")
	strings.write_string(&b, "  ].join(\"\\n  \");\n")
	strings.write_string(&b, "}\n")

	out := strings.to_string(b)
	if len(os.args) >= 2 {
		if err := os.write_entire_file(os.args[1], transmute([]u8)out); err != nil {
			fmt.eprintfln("theme: write failed: %v", err)
			os.exit(1)
		}
		fmt.printfln("wrote %s (%d bytes)", os.args[1], len(out))
	} else {
		fmt.print(out)
	}
}
