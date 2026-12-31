package validator
import "rules"

// Only host-selected entry points are reachable. No guest-provided symbol lookup.
invoke :: proc(v: State, label: string, a: []u32) -> (u32, bool) {
    lease := cast(^rules.Inventory)raw_data(v.reservation)
    switch label {
    case "gpu_profile": if len(a) == 2 { return rules.gpu_profile(lease, a[0], a[1]), true }
    case "gpu_limits": if len(a) == 2 { return rules.gpu_limits(lease, a[0], a[1]), true }
    case "memory_limits": if len(a) == 2 { return rules.memory_limits(lease, a[0], a[1]), true }
    case "staging_ptr": if len(a) == 0 { return rules.staging_ptr(lease), true }
    case "staging_cap": if len(a) == 0 { return rules.staging_cap(lease), true }
    case "bom_validate_and_provision": if len(a) == 8 { return u32(rules.bom_validate_and_provision(lease, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7])), true }
    case "prov_ram_bytes": if len(a) == 0 { return rules.prov_ram_bytes(lease), true }
    case "prov_dt_units": if len(a) == 0 { return rules.prov_dt_units(lease), true }
    case "tx_scene_ptr": if len(a) == 0 { return rules.tx_scene_ptr(lease), true }
    case "prov_max_syscalls": if len(a) == 0 { return rules.prov_max_syscalls(lease), true }
    case "prov_max_syscall_io": if len(a) == 0 { return rules.prov_max_syscall_io(lease), true }
    case "prov_max_init_io": if len(a) == 0 { return rules.prov_max_init_io(lease), true }
    case "prov_max_file_bytes": if len(a) == 0 { return rules.prov_max_file_bytes(lease), true }
    case "prov_authority": if len(a) == 0 { return rules.prov_authority(lease), true }
    case "caps_ptr": if len(a) == 0 { return rules.caps_ptr(lease), true }
    case "rx_ptr": if len(a) == 0 { return rules.rx_ptr(lease), true }
    case "prov_coproc_bits": if len(a) == 0 { return rules.prov_coproc_bits(lease), true }
    case "prov_features": if len(a) == 0 { return rules.prov_features(lease), true }
    case "prov_tx_bytes": if len(a) == 0 { return rules.prov_tx_bytes(lease), true }
    case "fgs1_prefix_ptr": if len(a) == 1 { return rules.fgs1_prefix_ptr(lease,a[0]), true }
    case "program_admit": if len(a) == 1 { return rules.program_admit(lease, a[0]), true }
    case "program_inputs": if len(a) == 1 { return rules.program_inputs(lease, a[0]), true }
    case "rx_begin": if len(a) == 12 { return u32(rules.rx_begin(lease, a[0], a[1], a[2], a[3], a[4], a[5], a[6], transmute(f32)a[7], transmute(f32)a[8], transmute(f32)a[9], transmute(f32)a[10], a[11])), true }
    case "rx_push_key": if len(a) == 6 { return u32(rules.rx_push_key(lease, a[0], a[1], a[2], a[3], a[4], a[5])), true }
    case "rx_push_ptr": if len(a) == 11 { return u32(rules.rx_push_ptr(lease, a[0], a[1], transmute(f32)a[2], transmute(f32)a[3], transmute(f32)a[4], transmute(f32)a[5], transmute(f32)a[6], transmute(f32)a[7], a[8], a[9], a[10])), true }
    case "rx_push_text": if len(a) == 5 { return u32(rules.rx_push_text(lease, a[0], a[1], a[2], a[3], a[4])), true }
    case "rx_push_intent": if len(a) == 6 { return u32(rules.rx_push_intent(lease, a[0], a[1], a[2], a[3], a[4], a[5])), true }
    case "rx_push_viewport": if len(a) == 6 { return u32(rules.rx_push_viewport(lease, a[0], a[1], a[2], a[3], a[4], a[5])), true }
    case "rx_push_app_catalog": if len(a) == 11 { return u32(rules.rx_push_app_catalog(lease, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10])), true }
    case "rx_push_surface_state": if len(a) == 11 { return u32(rules.rx_push_surface_state(lease, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10])), true }
    case "set_stage_b_parent": if len(a)==1 { return rules.set_stage_b_parent(lease,a[0]), true }
    case "set_catalog_count": if len(a)==1 { return rules.set_catalog_count(lease,a[0]), true }
    case "set_import_surface": if len(a) == 6 { return rules.set_import_surface(lease, a[0], a[1], a[2], a[3], a[4], a[5]), true }
    case "rx_finish": if len(a) == 1 { return u32(rules.rx_finish(lease, a[0])), true }
    case "encode_host_caps": if len(a) == 3 { return u32(rules.encode_host_caps(lease, a[0], a[1], a[2])), true }
    case "tx_prepare": if len(a) == 1 { return u32(rules.tx_prepare(lease, a[0])), true }
    case "tx_commit": if len(a) == 0 { return u32(rules.tx_commit(lease)), true }
    }
    return 0, false
}
