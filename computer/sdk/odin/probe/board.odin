package probe

import v "computer:vector"

Layout :: struct {
    vx, vy, vw, vh, ox, oy, scale, bw_mm, bh_mm: f32,
    sh_rect, sh_disc, sh_notch: u32,
}

Palette :: struct {
    is_dark: i32,
    desk_bg, mask_base, mask_pour, mask_rim, mask_shadow, trace_idle_top: u32,
    trace_idle_bot, copper_exposed, copper_live, signal_pulse, fault_red: u32,
    warn_amber, alu_base, alu_hi, alu_lo, alu_stamp, tin_pad, tin_shadow, nickel: u32,
    nickel_dark, gold, gold_rim, epoxy_body, epoxy_chamfer, epoxy_shadow: u32,
    epoxy_legend, ceramic_body, ceramic_rim, cavity_dark, cap_can, cap_stripe: u32,
    smd_ceramic, smd_res, flex_amber, carbon_pad, silk, silk_muted, led_ok: u32,
    led_ok_halo, led_off, key_cream, key_red: u32,
}

#assert(size_of(Layout) == 48)
#assert(size_of(Palette) == 172)

Package :: enum u16 {
    AUTO = 0, QFP = 1, BGA = 2, QFN = 3, DIP = 4,
    SOP = 5, CRT_MOD = 6, ROM_CART = 7, NIC_RJ = 8, TACT_SW = 9,
    TACT_BTN = 10, LED = 11, XTAL = 12, HDR_HID = 13, DIP40 = 14,
    DIP24 = 15, DIP20 = 16, DIP16 = 17, DIP14 = 18, QFP128 = 19,
    TSOP28 = 20, PGA168 = 21, CARD_EDGE = 22, RF_CAN = 23, TO220 = 24,
    CAP_RAD = 25, PASSIVE_SMD = 26, FFC_RIBBON = 27, CARBON_PAD = 28,
}

foreign import pcb "footbag.o"
@(default_calling_convention="c")
foreign pcb {
    @(link_name="fb_odin_package")
    package_id :: proc(chip: ^Chip) -> Package ---
    @(link_name="fb_odin_part")
    part_name :: proc(kind: u16) -> cstring ---
    @(link_name="fb_odin_is_third_party_board")
    is_third_party_board :: proc(hdr: ^Header, bd: ^Board) -> i32 ---
    @(link_name="fb_odin_palette_init")
    palette_init :: proc(p: ^Palette, t: ^v.Theme, hdr: ^Header, bd: ^Board) ---
    @(link_name="fb_odin_fit")
    fit :: proc(ctx: ^Layout, bw_mm, bh_mm, vx, vy, vw, vh, pad_px: f32) ---
    @(link_name="fb_odin_init_shapes")
    init_shapes :: proc(ctx: ^Layout, b: v.Canvas) ---
    @(link_name="fb_odin_disc")
    disc :: proc(ctx: ^Layout, b: v.Canvas, cx, cy, r: f32, rgba: u32) ---
    @(link_name="fb_odin_seg")
    seg :: proc(ctx: ^Layout, b: v.Canvas, ax, ay, bx, by, width_px: f32, rgba: u32) ---
    @(link_name="fb_odin_seg_dashed")
    seg_dashed :: proc(ctx: ^Layout, b: v.Canvas, ax, ay, bx, by, width_px, dash_px, gap_px: f32,
        rgba: u32) ---
    @(link_name="fb_odin_draw_substrate")
    draw_substrate :: proc(ctx: ^Layout, b: v.Canvas, pal: ^Palette, bd: ^Board) ---
    @(link_name="fb_odin_draw_poly_ribbon")
    draw_poly_ribbon :: proc(ctx: ^Layout, b: v.Canvas, xs, ys: [^]f32, npts, lanes: u32,
        pitch_px, stroke_px: f32, dashed, is_cut: i32, col, fault_col: u32) ---
    @(link_name="fb_odin_draw_via")
    draw_via :: proc(ctx: ^Layout, b: v.Canvas, pal: ^Palette, x_mm, y_mm: f32) ---
    @(link_name="fb_odin_brushed_metal")
    brushed_metal :: proc(ctx: ^Layout, b: v.Canvas, pal: ^Palette, x, y, w, h: f32, vertical_grain: i32) ---
    @(link_name="fb_odin_draw_chip")
    draw_chip :: proc(ctx: ^Layout, b: v.Canvas, pal: ^Palette, c: ^Chip, x, y, w, h: f32,
        audio_hot: i32) ---
}
