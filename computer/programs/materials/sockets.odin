package materials

import "shared:graph"
import canvas "shared:canvas"
import "shared:studio"
import "computer:pins"

// The current field row stores an opcode, its inputs and a control word.
// The canvas never infers a socket count from that representation.
input_count :: proc(row: pins.Row) -> int {
    if row[0] >= u32(len(pins.ops)) { return 0 }
    inputs := pins.ops[pins.Op(row[0])].inputs
    for i := len(inputs); i > 0; i -= 1 {
        if inputs[i-1].kind != .None { return i }
    }
    return 0
}

port :: proc(row: pins.Row, node, index: int, output: bool) -> graph.Port {
    if row[0] >= u32(len(pins.ops)) { return {} }
    op := pins.ops[pins.Op(row[0])]
    inputs: [pins.FIELD_WIDTH-2]graph.Kind
    outputs := [1]graph.Kind{studio.field_type(op.output)}
    for item, i in op.inputs { inputs[i] = studio.field_type(item.kind) }
    return canvas.port({inputs[:input_count(row)],outputs[:]},node,index,output)
}
