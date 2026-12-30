// Native results only. The C codec decodes FBP1 and FBS1/FBS3 wire bytes.
package probe

Header :: struct {
    version, kind, flags, src_port, frame, tick_us, fps_x10, surface_w: u32,
    surface_h, audio_level_x1000, packets_this_frame: u32,
    target_id: [24]u8,
    target_title: [32]u8,
    node_label: [24]u8,
}

Chip :: struct {
    kind, flags: u16,
    pos_x_mm, pos_y_mm, size_w_mm, size_h_mm: f32,
    pin_in, pin_out, fuel_pct_x10, mem_kib: u32,
    id: [12]u8,
    label: [16]u8,
    label_x_q4, label_y_q4: i16,
    pkg_code, thermal_x10: u16,
    refdes: [8]u8,
}

Link :: struct {
    from_chip_idx, to_chip_idx, from_port, to_port, flags, width_lanes: u16,
    burst_packets, burst_bytes, total_packets_lo: u32,
    label: [8]u8,
}

Wire :: struct {
    from_chip_idx, to_chip_idx: u16,
    from_pin, to_pin, value, fault: u8,
    label: [8]u8,
}

Segment :: struct {
    owner_idx, first_pt: u16,
    pt_count, flags, width_lanes, reserved: u8,
}

Point :: struct {
    x_q4, y_q4: i16,
}

Hole :: struct {
    x_q4, y_q4: i16,
    drill_q4, flags: u16,
}

Slot :: struct {
    x0_q4, y0_q4, x1_q4, y1_q4: i16,
}

Message :: struct {
    frame: u32,
    len: u16,
    flags, preview_len: u8,
    from_id: [8]u8,
    to_id: [8]u8,
    tag: [12]u8,
    preview: [12]u8,
}

Board :: struct {
    board_w_mm, board_h_mm: f32,
    total_fuel_lo, total_fuel_hi, chip_count, link_count, wire_count, seg_count: u32,
    pt_count, via_count, board_flags, mask_rgba: u32,
    outline_count, hole_count, slot_count, attr_flags: u16,
    reserved1: u32,
    attribution: [96]u8,
    chips: [64]Chip,
    links: [64]Link,
    wires: [128]Wire,
    segs: [384]Segment,
    pts: [1536]Point,
    vias: [192]Point,
    outline: [32]Point,
    holes: [16]Hole,
    slots: [8]Slot,
}

Wasm :: struct {
    wasm_pages_cur, wasm_pages_max, fuel_used_k, fuel_budget_k, tx_bytes: u32,
    tx_cap_bytes, tx_commands, rx_events, rx_drops, vfs_entries, vfs_bytes: u32,
    syscalls_last_tick, feature_bits, authority_bits, cart_bytes: u32,
    tx_opcode_hist: [16]u32,
}

Service :: struct {
    transport_kind, link_state, rtt_us, credit_avail, frames_rx, frames_dropped: u32,
    bytes_rx_lo, bytes_tx_lo, rx_kbps, tx_kbps, input_events_tx: u32,
    remote_pid_or_port, epoch: u32,
    protocol: [32]u8,
    endpoint: [40]u8,
}

Packet :: struct {
    hdr: Header,
    board: Board,
    wasm: Wasm,
    svc: Service,
    pkt_count: u32,
    pkts: [12]Message,
}

Gate :: struct {
    kind, out_state, in_packed, in_cnt: u8,
    x_q4, y_q4, t_pd_ns_x10, out_net: u16,
    in_nets: [4]u16,
    label: [5]u8,
}

Net :: struct {
    state, fault: u8,
    edges: u16,
    last_edge_ns: u32,
    name: [9]u8,
}

Trace :: struct {
    net_idx, flags, x0_q4, y0_q4, x1_q4, y1_q4: u16,
}

Logic :: struct {
    flags: u16,
    frame, cycle: u32,
    vdd_mv, gate_cnt, net_cnt, wire_cnt: u16,
    target_ref: [9]u8,
    target_part: [17]u8,
    gates: [64]Gate,
    nets: [128]Net,
    wires: [128]Trace,
}

Channel :: struct {
    kind, flags: u8,
    mv_per_div: u16,
    us_per_div_x100: u32,
    min_mv, max_mv, avg_mv: i16,
    freq_hz: u16,
    label: [17]u8,
}

Scope :: struct {
    flags: u16,
    frame: u32,
    ch_cnt, samp_per_ch, therm_w, therm_h: u16,
    sample_rate_hz: u32,
    v_rail_mv, temp_max_c_x10, cap_esr_mohm, aging_yr_x10: u16,
    power_mw: u32,
    board_tag: [17]u8,
    chs: [4]Channel,
    samples: [4*256]i16,
    thermal: [48*32]u16,
}

#assert(size_of(Header) == 124)
#assert(size_of(Chip) == 80)
#assert(size_of(Link) == 32)
#assert(size_of(Wire) == 16)
#assert(size_of(Segment) == 8)
#assert(size_of(Point) == 4)
#assert(size_of(Hole) == 8)
#assert(size_of(Slot) == 8)
#assert(size_of(Message) == 48)
#assert(size_of(Board) == 19676)
#assert(size_of(Wasm) == 124)
#assert(size_of(Service) == 124)
#assert(size_of(Packet) == 20628)
#assert(size_of(Gate) == 26)
#assert(size_of(Net) == 20)
#assert(size_of(Trace) == 12)
#assert(size_of(Logic) == 5808)
#assert(size_of(Channel) == 36)
#assert(size_of(Scope) == 5316)

foreign import wire "footbag.o"
@(private, default_calling_convention="c")
foreign wire {
    fb_odin_packet :: proc(p: [^]u8, n: u32, out: ^Packet) -> i32 ---
    fb_odin_logic :: proc(p: [^]u8, n: u32, out: ^Logic) -> i32 ---
    fb_odin_scope :: proc(p: [^]u8, n: u32, out: ^Scope) -> i32 ---
}

// Decode into scratch and publish only after success.
read_packet :: proc(data: []u8, out: ^Packet) -> bool {
    return len(data) > 0 && len(data) <= 32768 && fb_odin_packet(raw_data(data),u32(len(data)),out) != 0
}

read_logic :: proc(data: []u8, out: ^Logic) -> bool {
    return len(data) > 0 && len(data) <= 8192 && fb_odin_logic(raw_data(data),u32(len(data)),out) != 0
}

read_scope :: proc(data: []u8, out: ^Scope) -> bool {
    return len(data) > 0 && len(data) <= 16384 && fb_odin_scope(raw_data(data),u32(len(data)),out) != 0
}

text :: proc(src: []u8) -> string {
    for ch,i in src { if ch == 0 { return string(src[:i]) } }
    return string(src)
}
