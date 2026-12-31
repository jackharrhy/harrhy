// Combines sampled motion with linear blends and scalar spring smoothing.
package animation

// A topological schedule for linear blends. Leaves precede all operations
// in the node enum. Reusing a node accumulates its weight before sampling.
Blend :: struct($Node, $Control: typeid) {
    output, a, b: Node,
    ratio: Control,
}

// first is the first non-leaf node. Each remaining node must have exactly
// one operation, in order, whose inputs are already available.
valid :: proc(ops: []Blend($Node,$Control), first: Node) -> bool {
    if int(first) + len(ops) != len(Node) {return false}
    for op,i in ops {
        if int(op.output)!=int(first)+i || op.a>=op.output || op.b>=op.output {return false}
    }
    return true
}

// Walk backwards from one output. The caller samples each live leaf once.
// Only use this for linear quantities, never rotations or discrete events.
weights :: proc(ops: []Blend($Node,$Control), root: Node, ratios: [Control]f32) -> (out: [Node]f32) {
    out[root]=1
    #reverse for op in ops {
        w:=out[op.output]
        if w==0 {continue}
        b:=w*clamp(ratios[op.ratio],0,1)
        out[op.a]+=w-b
        out[op.b]+=b
    }
    return
}
