package player

import le "core:encoding/endian"
import "core:fmt"
import g "../graphics"
import "../../../../core/validator/rules"

Traffic :: struct {
    calls, bytes, peak: int,
    by_op: map[u16]struct { calls, bytes: int },
}

// Called after validation, only while profiling. Include the header and
// alignment padding so opcode totals reconcile to the complete TX buffer.
@(private)
measure_tx :: proc(m: ^Traffic, tx: []byte, committed := -1, commands := 0) {
    m.calls += 1
    m.bytes += len(tx)
    m.peak = max(m.peak, len(tx))
    length := len(tx) if committed < 0 else committed
    records := 0
    for at := 0; at < length; {
        op := le.unchecked_get_u16le(tx[at:])
        size := (int(le.unchecked_get_u32le(tx[at+4:])) + 8 + 15) &~ 15
        entry := m.by_op[op]
        entry.calls += 1
        entry.bytes += size
        m.by_op[op] = entry
        at += size
        records += 1
    }
    // split_stage_b_tx removes only SURFACE commands. The validator index
    // may already occupy the vacated tail, so account for it by difference.
    if length < len(tx) {
        entry := m.by_op[rules.FE_CMD_SURFACE]
        entry.calls += commands - records
        entry.bytes += len(tx) - length
        m.by_op[rules.FE_CMD_SURFACE] = entry
    }
}

report_traffic :: proc(app: ^Player) {
    if d := app.desktop; d != nil {
        dsp := 0
        for &pane in d.panes { if pane.native_dsp { dsp += 1 } }
        fmt.println("stitch linked", d.root.guest.linked.init != nil,
                    "native_validator", len(d.root.guest.native.reservation) != 0,
                    "native_children", native_count(d), "native_dsp", dsp)
    }
    for label, i in ([3]string{"world", "stitch", "children"}) {
        m := &app.transactions[i]
        if m.calls == 0 { continue }
        fmt.println("tx", label, "calls", m.calls, "bytes", m.bytes, "peak", m.peak)
        for op, v in m.by_op {
            fmt.println("tx_op", label, op, g.tag(u32(op)), v.calls, v.bytes)
        }
    }
}
