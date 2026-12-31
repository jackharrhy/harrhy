// A transient typed view over authored records. Indices live only until the
// next build. A node's key is stable across local sorting and recompilation.
package graph

Kind :: enum { Invalid, Scalar, Colour, Vector, Surface, Pair, Notes, Clock, Audio, Image, Bento, Mask, Probe, Events, Registers }
Key :: struct { library, id: u32 }
Node :: struct {
    key: Key,
    first: int,
    seen: bool,
}
Port :: struct {
    node, socket: int,
    kind: Kind,
    output: bool,
}
Edge :: struct {
    source, sink: Port,
    next: int,
}
Graph :: struct {
    nodes: []Node,
    edges: []Edge,
    queue: []int,
    count, used: int,
}

reset :: proc(g:^Graph) {
    g.count, g.used = 0, 0
}

node :: proc(g:^Graph, key:Key) -> int {
    i := g.count
    g.nodes[i] = {key=key, first=-1}
    g.count += 1
    return i
}

matches :: proc(a,b:Port) -> bool {
    return a.node>=0 && b.node>=0 && a.node!=b.node && a.output && !b.output &&
           a.kind!=.Invalid && a.kind==b.kind && a.socket>=0 && b.socket>=0
}

// Existing edges come from validated runtime records. Summing sockets
// may have multiple incoming connections.
link :: proc(g:^Graph, a,b:Port) -> bool {
    if !matches(a,b) || a.node>=g.count || b.node>=g.count || g.used>=len(g.edges) { return false }
    g.edges[g.used]={a,b,g.nodes[b.node].first}
    g.nodes[b.node].first=g.used
    g.used+=1
    return true
}

accepts :: proc(g:^Graph, source,sink:Port) -> bool {
    if !matches(source,sink) || source.node>=g.count || sink.node>=g.count { return false }
    if len(g.queue)<g.count { return false }
    g.queue[0]=source.node
    g.nodes[source.node].seen=true
    n:=1
    defer {
        for i in g.queue[:n] { g.nodes[i].seen=false }
    }
    for head:=0;head<n;head+=1 {
        for i:=g.nodes[g.queue[head]].first;i>=0;i=g.edges[i].next {
            prev:=g.edges[i].source.node
            if prev==sink.node { return false }
            if g.nodes[prev].seen { continue }
            g.nodes[prev].seen=true
            g.queue[n]=prev
            n+=1
        }
    }
    return true
}

screen :: proc(pos,origin:[2]f32, zoom,bar:f32) -> [2]f32 {
    return (pos-origin)*zoom+[2]f32{0,bar}
}

placement :: proc(pointer,grab,origin:[2]f32, zoom,bar:f32) -> [2]f32 {
    return (pointer-grab-[2]f32{0,bar})/zoom+origin
}
