package document_index

import "../../sdk/odin/canvas"

// One absolute target per field, regardless of how many samples are in flight.
// The base follows authoritative writes, including those by another author.
Prediction :: struct {
    base, target: canvas.Change,
    serial: u32,
    unsent: bool,
}

predict :: proc(p:^Prediction, target:canvas.Change) {
    p.target=target
    p.unsent=true
}

pending :: proc(p:Prediction, receipt:u32) -> bool {
    // Serial numbers are local to the display lease. A repeated value is
    // not an acknowledgment (dragging back and forth can produce A,B,A).
    return p.unsent || i32(p.serial-receipt)>0
}

find_prediction :: proc(rows:[]Prediction,c:canvas.Change) -> int {
    for p,i in rows {
        if canvas.same_field(p.target,c) { return i }
    }
    return -1
}
