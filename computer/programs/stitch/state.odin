package stitch

import fe "computer:posix"
import v "computer:vector"

FONT_BLOB_CAP :: 1048576
SLAB0_ARENA_CAP :: 393216
SLAB0_OUT_CAP :: 393216
pins_per_window: int
VIEW_TILES :: 0
VIEW_DESK :: 1
VIEW_CANVAS :: 2
WIN_MIN_W :: 180.0
WIN_MIN_H :: 130.0
CAP_NONE :: 0
CAP_WIN_CONTENT :: 1
CAP_WIN_DRAG :: 2
CAP_WIN_RESIZE :: 3
CAP_CANVAS_PAN :: 4
CAP_NOTE_DRAG :: 5
CAP_SPLIT_X :: 6
CAP_SPLIT_Y :: 7
CAP_WIRE_DRAG :: 9
HIT_NONE :: 0
HIT_DESK_BG :: 1
HIT_APPS_BTN :: 2
HIT_NEW_BTN :: 3
HIT_VIEW_BTN :: 4
HIT_PAUSE_BTN :: 5
HIT_SOLO_BTN :: 6
HIT_MUTE_BTN :: 7
HIT_THEME_BTN :: 8
HIT_ADD_NOTE_BTN :: 9
HIT_FIT_BTN :: 10
HIT_TASK_WIN :: 11
HIT_WIN_CONTENT :: 12
HIT_WIN_TITLE :: 13
HIT_WIN_RESIZE :: 14
HIT_WIN_PAUSE :: 15
HIT_WIN_SOLO :: 16
HIT_WIN_CLOSE :: 17
HIT_NOTE_BODY :: 18
HIT_NOTE_CLOSE :: 19
HIT_SPLIT_X :: 20
HIT_SPLIT_Y :: 21
HIT_MENU_BG :: 22
HIT_APP_LAUNCH :: 23
HIT_RIO_ACT :: 24
HIT_RIO_SWAP :: 25
HIT_WIN_WAKE :: 28
HIT_WIN_PLUG :: 29
HIT_PIN_OUT :: 30
HIT_PIN_IN :: 31
HIT_WIRE_DEL :: 32
HIT_BANNER_CLOSE :: 33
HIT_PATCH :: 34
HIT_GROUP :: 35
RIO_ACT_NEW :: 0
RIO_ACT_PAUSE :: 1
RIO_ACT_SOLO :: 2
RIO_ACT_RESTART :: 3
RIO_ACT_CLOSE :: 4
RIO_ACT_CANVAS :: 5
RIO_ACT_TILES :: 6
RIO_ACT_DESK :: 7
RIO_ACT_PLUG :: 9
RIO_ACT_UNPLUG :: 10
STAGE_A_COUNT :: 3
MAX_HELD_KEYS :: 16
INITIAL_ROUTES :: 64
HIT_OWNER :: 26
HIT_DESTINATION :: 27
CAP_OWNER :: 8
RIO_ACT_MOVE :: 8
NO_WINDOW :: STITCH_MAX_PORTS

Hit :: struct {
    kind, a, b: u32,
    x0, y0, x1, y1: f32,
}

App :: struct {
    app_idx, category, def_w, def_h, flags, title_len, id_len: u32,
    title: [36]u8,
    id: [24]u8,
}

Window :: struct {
    used: bool,
    port, app_idx, state, handle, epoch, tex_w, tex_h, flags: u32,
    paused: bool,
    fx, fy, fw, fh: f32, // desk
    cx, cy, cw, ch: f32, // canvas
    sx, sy, sw, sh: f32, // displayed content
    card_x, card_y, card_w, card_h: f32,
    visible: bool,
    last_sent_vp_w, last_sent_vp_h, last_sent_dpr: u32,
    move_start, landing, from, to, notice, pending_move_exec: u32,
    terminal: string,
    scope: u32,
    project_label:[32]byte,
    bound_epoch, bound_handle: u32,
    score_version,score_transport:u32,
    sent_initial_route: bool,
}

Rect :: struct { x, y, w, h: f32 }
Geometry :: struct {
    valid: bool,
    fx, fy, fw, fh, cx, cy, cw, ch: f32,
}
Note :: struct {
    creator, serial: u32,
    used: bool,
    wx, wy, ww, wh: f32,
    len: u32,
    text: [MAX_NOTE_TEXT]u8,
    accent_idx: u32,
}
Wire :: struct { from_port, from_pin, to_port, to_pin, dst_socket: u32 }
Executor :: struct { mask_lo, mask_hi: u32, name: [21]u8 }
Held_Key :: struct { code, handle, epoch: u32 }

caps: fe.Host_Caps
inited, stage_b, dark, dirty: bool
view, vp_w, vp_h, dpr_x100, tick_count: u32
catalog: []App
catalog_count, catalog_expected: u32
boot_spawned, have_restored_layout: bool
restored_geom: []Geometry
wins: []Window
z_order, tile_order: []u32
focused_port, audio_sent_port: u32
solo_active, audio_muted: bool
split_x, split_y: f32
initial_route, exhibit_notice: [128]u8
initial_route_len, exhibit_notice_len: u32
cam_x, cam_y, cam_zoom: f32
notes: []Note
edit_note_idx: int
wires: []Wire
wire_count, plug_from, wire_drag_pin: u32
graph_revision: u64
namespace_size: u32
mouse_x, mouse_y: f32
rio_menu_open: bool
rio_x, rio_y: f32
rio_target_port: u32
hosts: [STITCH_MAX_EXECUTORS]Executor
picker: u32 = NO_WINDOW

// Capture belongs to one lease. Never forward a release to its successor.
hover_kind, hover_a, hover_b: u32
cap_kind, cap_target, cap_handle, cap_epoch: u32
cap_sx, cap_sy, cap_ox, cap_oy, cap_ow, cap_oh: f32
held_keys: [MAX_HELD_KEYS]Held_Key
held_key_count: u32

active_theme :: proc() -> ^v.Theme { return &themes[int(dark)] }
topbar_h :: proc() -> f32 { return f32(active_theme().bar_h) }
win_title_h :: proc() -> f32 { return f32(active_theme().title_h) }
win_border :: proc() -> f32 { return f32(active_theme().border_focus_px) }
HIT_ROUTING :: 89
RIO_ROUTING :: 18
show_wires: [3]bool

routing :: proc() -> bool { return stage_b && !solo_active && show_wires[view] }

toggle_routing :: proc() {
    if !stage_b || solo_active { return }
    show_wires[view] = !show_wires[view]
    magnet, dirty = {}, true
}

tile_gap :: proc() -> f32 {
    return max(f32(active_theme().tile_gap), 48 if routing() else 0)
}
