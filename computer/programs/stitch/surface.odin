package stitch

import fe "computer:posix"
import "computer:draw"
import "computer:pins"
import "core:math"

// Private Stage B parent protocol. Mirrors stitch_stage_b.h in the validator.
FE_FEATURE_SURFACES :: 16384
STITCH_CAP_SURFACE_ROUTE :: 32
STITCH_MAX_PORTS :: (1<<16)-STITCH_IMPORT_SLOT_BASE
STITCH_IMPORT_SLOT_BASE :: 1
STITCH_MAX_EXECUTORS :: 16
STITCH_RX_EXECUTOR :: 9
STITCH_RX_SURFACE_STATE :: 7
STITCH_RX_APP_CATALOG :: 8
STITCH_RX_LAUNCH_REQ :: 10
STITCH_PORT_EMPTY :: 0
STITCH_PORT_BOOTING :: 1
STITCH_PORT_LIVE :: 2
STITCH_PORT_PAUSED :: 3
STITCH_PORT_FAULTED :: 4
STITCH_PORT_REVOKED :: 5
STITCH_PORT_DORMANT :: 6
STITCH_DORMANT_HAS_CHECKPOINT :: 0x00010000
STITCH_DORMANT_REMOTE :: 0x00020000
STITCH_PROBE_SHIFT :: 18
STITCH_PROBE_CHECKING :: 0
STITCH_PROBE_LIVE_REMOTE :: 1
STITCH_PROBE_STOPPED_REMOTE :: 2
STITCH_PROBE_OFFLINE :: 3
STITCH_RESUME_DEFAULT :: 0
STITCH_RESUME_REATTACH :: 1
STITCH_RESUME_RELAUNCH :: 2
STITCH_RESUME_MOVE_LOCAL :: 3
STITCH_PORT_FLAG_HAS_AUDIO :: 1
STITCH_PORT_FLAG_IS_SLUG :: 2
STITCH_CAT_SYSTEM :: 0
STITCH_CAT_WORKBENCH :: 3
STITCH_APP_FLAG_HAS_AUDIO :: 1
STITCH_APP_FLAG_ALLOW_NESTED :: 2
STITCH_APP_FLAG_DEFAULT_BOOT :: 4
STITCH_APP_FLAG_WANTS_KEYS :: 8
STITCH_APP_FLAG_MOVABLE :: 16
STITCH_APP_FLAG_FOREIGN :: 32
STITCH_APP_FLAG_CONTAIN :: 64
STITCH_APP_FLAG_THEME :: 128
STITCH_MOVE_PENDING :: 0x0800
STITCH_MOVE_DECLINED :: 0x1000
STITCH_SURF_ACT_ROUTE :: 4
STITCH_SURF_ACT_VIEWPORT :: 5
STITCH_SURF_ACT_SLOT_CTL :: 6
STITCH_ROUTE_EV_KEY :: 1
STITCH_ROUTE_EV_TEXT :: 2
STITCH_ROUTE_EV_PTR :: 3
STITCH_ROUTE_EV_CANCEL :: 4
STITCH_ROUTE_EV_ROUTE_OPEN :: 5
STITCH_ROUTE_EV_PICK :: 6
STITCH_ROUTE_HDR_BYTES :: 48
STITCH_ROUTE_MAX_DATA :: 256
STITCH_CTL_SPAWN :: 1
STITCH_CTL_CLOSE :: 2
STITCH_CTL_PAUSE :: 3
STITCH_CTL_RESUME :: 4
STITCH_CTL_RESTART :: 5
STITCH_CTL_AUDIO_FOCUS :: 6
STITCH_CTL_MOVE :: 7
STITCH_CTL_SET_THEME :: 8
STITCH_CTL_WIRE_ADD :: 9
STITCH_CTL_WIRE_DEL :: 10
STITCH_CTL_SOCKET :: 11

STITCH_PIN_TAP :: 1
STITCH_PIN_PROBE :: 2
STITCH_PIN_AUDIO_OUT :: 3
STITCH_PIN_AUDIO_IN :: 4
STITCH_AUDIO_MUTE_ALL :: 0xFFFFFFFF

owner :: proc(flags: u32) -> u32 { return ((flags>>8)&7) | (((flags>>20)&1)<<3) }
move_target :: proc(flags: u32) -> u32 { return ((flags>>13)&7) | (((flags>>21)&1)<<3) }
probe_status :: proc(flags: u32) -> u32 { return (flags>>STITCH_PROBE_SHIFT)&3 }

foreign import protocol "footbag.o"
@(default_calling_convention="c")
foreign protocol {
    stitch_next :: proc(rx: [^]u8, n: u32, cursor: ^u32, ev: ^fe.Event) -> fe.Error ---
    stitch_ctl :: proc(r: draw.Ring, handle, op: u32, args: ^[3]u32) -> fe.Error ---
    stitch_viewport :: proc(r: draw.Ring, handle, epoch, w, h, dpr: u32) -> fe.Error ---
    stitch_route :: proc(r: draw.Ring, handle, epoch, kind: u32, u: ^[6]u32, data: [^]u8, n: u32) -> fe.Error ---
}

Control :: struct { handle, op: u32, args: [3]u32 }
Route :: struct {
    handle, epoch, kind: u32,
    u: [6]u32,
    len: u32,
    data: [128]u8,
}
controls: []Control
routes: []Route
control_count: u32
route_count: int

import_handle :: proc(port: u32) -> u32 { return (1<<16) | (STITCH_IMPORT_SLOT_BASE+port) }

queue_ctl :: proc(port, op, handle, a0, a1, a2: u32) -> bool {
    if !stage_b || port >= u32(len(wins)) || control_count >= u32(len(controls)) { return false }
    controls[control_count] = {handle, op, {a0, a1, a2}}
    control_count += 1
    dirty = true
    return true
}

queue_route :: proc(handle, epoch, kind: u32, u: [6]u32 = {}, data: string = "") {
    if !stage_b || handle == 0 || epoch == 0 { return }
    if route_count>=len(routes) && !extend(&routes,max(1,2*len(routes))) { return }
    ev := &routes[route_count]
    ev.handle, ev.epoch, ev.kind, ev.u = handle, epoch, kind, u
    ev.len = u32(copy(ev.data[:], data))
    route_count += 1
    dirty = true
}

pane_edge :: proc() -> f32 { return f32(caps.max_texture_edge) }

child_viewport :: proc(w: ^Window) -> (u32,u32) {
    width, height := w.sw, w.sh
    // The bezel is a thumbnail. Its size must never become the resolution
    // or pointer coordinate space of the image published into World.
    if jack:=world_socket(w.port); jack!=nil && jack.pin==pins.IMAGE+1 {
        width,height=w.cw,w.ch
    } else if view == VIEW_CANVAS && !solo_active && world_terminal(w.port)<0 {
        width, height = w.cw-2*win_border(), w.ch-win_title_h()-win_border()
    }
    return u32(clamp(width,64,pane_edge())), u32(clamp(height,64,pane_edge()))
}

// A child must see its lifecycle and geometry changes before its first event.
flush_parent :: proc(r: draw.Ring) -> fe.Error {
    for &c in controls[:control_count] {
        stitch_ctl(r, c.handle, c.op, &c.args) or_return
    }
    control_count = 0
    for &w in wins {
        if !w.used || !w.visible || w.handle == 0 || w.epoch == 0 { continue }
        if w.state != STITCH_PORT_LIVE && w.state != STITCH_PORT_PAUSED { continue }
        x, y := child_viewport(&w)
        // Keep the cart's coordinate system stable. Only step its pixel
        // density when magnification crosses a half-scale boundary.
        scale:=max(1,math.ceil(pane_scale(w.port)*2)*0.5)
        density:=u32(clamp(f32(dpr_x100)*scale,25,800))
        if x == w.last_sent_vp_w && y == w.last_sent_vp_h && density == w.last_sent_dpr { continue }
        stitch_viewport(r, w.handle, w.epoch, x, y, density) or_return
        w.last_sent_vp_w, w.last_sent_vp_h, w.last_sent_dpr = x, y, density
    }
    for &ev in routes[:route_count] {
        stitch_route(r, ev.handle, ev.epoch, ev.kind, &ev.u, raw_data(ev.data[:]), ev.len) or_return
    }
    route_count = 0
    return .None
}

cancel_target_input :: proc(handle, epoch: u32) {
    if handle == 0 || epoch == 0 { return }
    kept: u32
    for key in held_keys[:held_key_count] {
        if key.handle == handle && key.epoch == epoch { continue }
        held_keys[kept] = key
        kept += 1
    }
    captured := cap_kind == CAP_WIN_CONTENT && cap_handle == handle && cap_epoch == epoch
    if captured { cap_kind, cap_handle, cap_epoch = CAP_NONE, 0, 0 }
    if captured || kept != held_key_count { queue_route(handle, epoch, STITCH_ROUTE_EV_CANCEL) }
    held_key_count = kept
}

record_key_down :: proc(code, handle, epoch: u32) {
    if handle == 0 || epoch == 0 { return }
    for &k in held_keys[:held_key_count] {
        if k.code == code {
            k.handle, k.epoch = handle, epoch
            return
        }
    }
    if held_key_count < len(held_keys) {
        held_keys[held_key_count] = {code,handle,epoch}
        held_key_count += 1
    }
}

consume_key_up_for :: proc(code, handle, epoch: u32) -> bool {
    for k, i in held_keys[:held_key_count] {
        if k.code == code {
            held_key_count -= 1
            held_keys[i] = held_keys[held_key_count]
            return k.handle == handle && k.epoch == epoch
        }
    }
    return false
}
