// Wasm's module instance owns a single inventory. Export only the wire ABI.
package firmware
import "base:intrinsics"
import "../rules"

inventory: rules.Inventory

session :: proc "contextless"() -> ^rules.Inventory {
    if inventory.pages == 0 {
        rules.initialize(&inventory, u32(intrinsics.wasm_memory_size(0)))
    }
    return &inventory
}

@(export)
gpu_profile :: proc "c"(index, value: u32) -> u32 {
    return rules.gpu_profile(session(), index, value)
}

@(export)
gpu_limits :: proc "c"(edge, storage: u32) -> u32 {
    return rules.gpu_limits(session(), edge, storage)
}

@(export)
memory_limits :: proc "c"(pages: u32, asset_kib: u32) -> u32 {
    return rules.memory_limits(session(), pages, asset_kib)
}

@(export)
desktop_calls :: proc "c"() -> u32 {
    return rules.desktop_calls()
}

@(export)
desktop_limits :: proc "c"() -> u32 {
    return rules.desktop_limits(session())
}

@(export)
staging_ptr :: proc "c"() -> u32 {
    return rules.staging_ptr(session())
}

@(export)
staging_cap :: proc "c"() -> u32 {
    return rules.staging_cap(session())
}

@(export)
rx_ptr :: proc "c"() -> u32 {
    return rules.rx_ptr(session())
}

@(export)
rx_cap :: proc "c"() -> u32 {
    return rules.rx_cap()
}

@(export)
out_ptr :: proc "c"() -> u32 {
    return rules.out_ptr(session())
}

@(export)
out_cap :: proc "c"() -> u32 {
    return rules.out_cap()
}

@(export)
caps_ptr :: proc "c"() -> u32 {
    return rules.caps_ptr(session())
}

@(export)
bom_validate_and_provision :: proc "c"(bom_len: u32, init_pages: u32, max_pages: u32, has_webgpu: u32, has_rx_cap: u32, disp_w: u32, disp_h: u32, granted_auth: u32) -> i32 {
    return rules.bom_validate_and_provision(session(), bom_len, init_pages, max_pages, has_webgpu, has_rx_cap, disp_w, disp_h, granted_auth)
}

@(export)
prov_ram_bytes :: proc "c"() -> u32 {
    return rules.prov_ram_bytes(session())
}

@(export)
prov_tx_bytes :: proc "c"() -> u32 {
    return rules.prov_tx_bytes(session())
}

@(export)
prov_features :: proc "c"() -> u32 {
    return rules.prov_features(session())
}

@(export)
prov_authority :: proc "c"() -> u32 {
    return rules.prov_authority(session())
}

@(export)
prov_dt_units :: proc "c"() -> u32 {
    return rules.prov_dt_units(session())
}

@(export)
prov_max_syscalls :: proc "c"() -> u32 {
    return rules.prov_max_syscalls(session())
}

@(export)
prov_max_syscall_io :: proc "c"() -> u32 {
    return rules.prov_max_syscall_io(session())
}

@(export)
prov_max_init_io :: proc "c"() -> u32 {
    return rules.prov_max_init_io(session())
}

@(export)
prov_max_file_bytes :: proc "c"() -> u32 {
    return rules.prov_max_file_bytes(session())
}

@(export)
program_admit :: proc "c"(len: u32) -> u32 {
    return rules.program_admit(session(), len)
}

@(export)
program_inputs :: proc "c"(id: u32) -> u32 {
    return rules.program_inputs(session(), id)
}

@(export)
prov_coproc_bits :: proc "c"() -> u32 {
    return rules.prov_coproc_bits(session())
}

@(export)
encode_host_caps :: proc "c"(schema: u32, disp_w: u32, disp_h: u32) -> i32 {
    return rules.encode_host_caps(session(), schema, disp_w, disp_h)
}

@(export)
fgs1_validate :: proc "c"(len: u32) -> i32 {
    return rules.fgs1_validate(session(), len)
}

@(export)
fgs1_prefix_ptr :: proc "c"(len: u32) -> u32 {
    return rules.fgs1_prefix_ptr(session(), len)
}

@(export)
fgs1_pack_validate_prefix :: proc "c"(prefix_len: u32, total_bytes: u32) -> i32 {
    return rules.fgs1_pack_validate_prefix(session(), prefix_len, total_bytes)
}

@(export)
fgs1_pack_validate :: proc "c"(len: u32) -> i32 {
    return rules.fgs1_pack_validate(session(), len)
}

@(export)
fb_meta_validate :: proc "c"(len: u32) -> i32 {
    return rules.fb_meta_validate(session(), len)
}

@(export)
fb_defs_validate :: proc "c"(len: u32) -> i32 {
    return rules.fb_defs_validate(session(), len)
}

@(export)
rx_begin :: proc "c"(tick: u32, time_units_300: u32, dt_units_300: u32, buttons: u32, pressed: u32, released: u32, key_mods: u32, move_fwd: f32, move_right: f32, look_yaw: f32, look_pitch: f32, dropped: u32) -> i32 {
    return rules.rx_begin(session(), tick, time_units_300, dt_units_300, buttons, pressed, released, key_mods, move_fwd, move_right, look_yaw, look_pitch, dropped)
}

@(export)
rx_push_key :: proc "c"(subtick_us: u32, seq: u32, key_code: u32, state: u32, mods: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_key(session(), subtick_us, seq, key_code, state, mods, max_in_cap)
}

@(export)
rx_push_text :: proc "c"(subtick_us: u32, seq: u32, staging_off: u32, len: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_text(session(), subtick_us, seq, staging_off, len, max_in_cap)
}

@(export)
rx_push_ptr :: proc "c"(subtick_us: u32, seq: u32, x: f32, y: f32, dx: f32, dy: f32, wx: f32, wy: f32, buttons: u32, kind: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_ptr(session(), subtick_us, seq, x, y, dx, dy, wx, wy, buttons, kind, max_in_cap)
}

@(export)
rx_push_viewport :: proc "c"(subtick_us: u32, seq: u32, w: u32, h: u32, dpr_x100: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_viewport(session(), subtick_us, seq, w, h, dpr_x100, max_in_cap)
}

@(export)
rx_push_intent :: proc "c"(subtick_us: u32, seq: u32, intent_kind: u32, staging_off: u32, len: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_intent(session(), subtick_us, seq, intent_kind, staging_off, len, max_in_cap)
}

@(export)
theme_preset_encode :: proc "c"(preset_id: u32) -> u32 {
    return rules.theme_preset_encode(session(), preset_id)
}

@(export)
theme_validate_staging :: proc "c"(len: u32) -> u32 {
    return rules.theme_validate_staging(session(), len)
}

@(export)
rx_push_midi :: proc "c"(subtick_us: u32, seq: u32, port_id: u32, word_count: u32, w0: u32, w1: u32, w2: u32, w3: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_midi(session(), subtick_us, seq, port_id, word_count, w0, w1, w2, w3, max_in_cap)
}

@(export)
set_stage_b_parent :: proc "c"(enable: u32) -> u32 {
    return rules.set_stage_b_parent(session(), enable)
}

@(export)
set_catalog_count :: proc "c"(n: u32) -> u32 {
    return rules.set_catalog_count(session(), n)
}

@(export)
set_import_surface :: proc "c"(port: u32, handle: u32, epoch: u32, w: u32, h: u32, present: u32) -> u32 {
    return rules.set_import_surface(session(), port, handle, epoch, w, h, present)
}

@(export)
clear_import_prev :: proc "c"(port: u32) -> u32 {
    return rules.clear_import_prev(session(), port)
}

@(export)
rx_push_surface_state :: proc "c"(subtick_us: u32, seq: u32, port: u32, state: u32, handle: u32, epoch: u32, w: u32, h: u32, app_idx: u32, flags: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_surface_state(session(), subtick_us, seq, port, state, handle, epoch, w, h, app_idx, flags, max_in_cap)
}

@(export)
rx_push_executor :: proc "c"(subtick_us: u32, seq: u32, id: u32, mask: u32, len: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_executor(session(), subtick_us, seq, id, mask, len, max_in_cap)
}

@(export)
rx_push_executor64 :: proc "c"(subtick_us: u32, seq: u32, id: u32, mask_lo: u32, mask_hi: u32, len: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_executor64(session(), subtick_us, seq, id, mask_lo, mask_hi, len, max_in_cap)
}

@(export)
rx_push_app_catalog :: proc "c"(subtick_us: u32, seq: u32, app_idx: u32, total_apps: u32, category: u32, def_w: u32, def_h: u32, flags: u32, title_len: u32, id_len: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_app_catalog(session(), subtick_us, seq, app_idx, total_apps, category, def_w, def_h, flags, title_len, id_len, max_in_cap)
}

@(export)
rx_push_launch_req :: proc "c"(subtick_us: u32, seq: u32, app_idx: u32, exec_idx: u32, flags: u32, max_in_cap: u32) -> i32 {
    return rules.rx_push_launch_req(session(), subtick_us, seq, app_idx, exec_idx, flags, max_in_cap)
}

@(export)
rx_push_gpu :: proc "c"(seq: u32, tag: u32, bytes: u32, status: u32, cap: u32) -> i32 {
    return rules.rx_push_gpu(session(), seq, tag, bytes, status, cap)
}

@(export)
rx_finish :: proc "c"(use_rx_ring: u32) -> i32 {
    return rules.rx_finish(session(), use_rx_ring)
}

@(export)
tx_limit_kind :: proc "c"() -> u32 {
    return rules.tx_limit_kind(session())
}

@(export)
tx_limit_need :: proc "c"() -> u32 {
    return rules.tx_limit_need(session())
}

@(export)
tx_limit_cap :: proc "c"() -> u32 {
    return rules.tx_limit_cap(session())
}

@(export)
live_assets :: proc "c"() -> u32 {
    return rules.live_assets(session())
}

@(export)
prepared_assets :: proc "c"() -> u32 {
    return rules.prepared_assets(session())
}

@(export)
asset_limit :: proc "c"() -> u32 {
    return rules.asset_limit(session())
}

@(export)
command_limit :: proc "c"() -> u32 {
    return rules.command_limit(session())
}

@(export)
tx_prepare :: proc "c"(tx_len: u32) -> i32 {
    return rules.tx_prepare(session(), tx_len)
}

@(export)
tx_discard :: proc "c"() -> i32 {
    return rules.tx_discard(session())
}

@(export)
tx_scene_ptr :: proc "c"() -> u32 {
    return rules.tx_scene_ptr(session())
}

@(export)
tx_commit :: proc "c"() -> i32 {
    return rules.tx_commit(session())
}

@(export)
tx_process :: proc "c"(tx_len: u32) -> i32 {
    return rules.tx_process(session(), tx_len)
}

@(export)
prep_create_count :: proc "c"() -> u32 {
    return rules.prep_create_count(session())
}

@(export)
prep_create_handle :: proc "c"(i: u32) -> u32 {
    return rules.prep_create_handle(session(), i)
}

@(export)
prep_create_w :: proc "c"(i: u32) -> u32 {
    return rules.prep_create_w(session(), i)
}

@(export)
prep_create_h :: proc "c"(i: u32) -> u32 {
    return rules.prep_create_h(session(), i)
}

@(export)
surf_slot_gen :: proc "c"(slot: u32) -> u32 {
    return rules.surf_slot_gen(session(), slot)
}

@(export)
vec_paper_rgba8 :: proc "c"(paper_id: u32) -> u32 {
    return rules.vec_paper_rgba8(paper_id)
}

@(export)
vec_pen_rgba8 :: proc "c"(paper_id: u32, pen_id: u32) -> u32 {
    return rules.vec_pen_rgba8(paper_id, pen_id)
}

@(export)
vec_to_svg :: proc "c"(slab_ptr: u32, slab_len: u32, paper_override: u32) -> u32 {
    return rules.vec_to_svg(session(), slab_ptr, slab_len, paper_override)
}

@(export)
vec_to_rgba :: proc "c"(slab_ptr: u32, slab_len: u32, paper_override: u32, out_w: u32, out_h: u32) -> u32 {
    return rules.vec_to_rgba(session(), slab_ptr, slab_len, paper_override, out_w, out_h)
}

@(export)
pool_clear_out_rgba :: proc "c"(out_w: u32, out_h: u32, rgba8: u32) -> u32 {
    return rules.pool_clear_out_rgba(session(), out_w, out_h, rgba8)
}

@(export)
pool_rasterize_batch :: proc "c"(bi: u32, out_w: u32, out_h: u32, dpr: f32) -> u32 {
    return rules.pool_rasterize_batch(session(), bi, out_w, out_h, dpr)
}

@(export)
pool_rasterize_rgba :: proc "c"(out_w: u32, out_h: u32, dpr: f32) -> u32 {
    return rules.pool_rasterize_rgba(session(), out_w, out_h, dpr)
}

