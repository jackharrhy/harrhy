package document_index

import "../../sdk/odin/canvas"
import "../../sdk/odin/pins"

// The working set is private to one proposal. Never mutate the accepted
// graph until every edge in the final assignment has been checked.
Links :: struct {
    edges: []canvas.Change,
    count: int,
}

assign :: proc(g:^Links, c:canvas.Change, loading:=false) -> bool {
    if c.kind!=canvas.WIRE && c.kind!=canvas.UNWIRE {return true}
    for &old in g.edges[:g.count] {
        if !canvas.same_field(old,c) {continue}
        if !loading && c.kind==canvas.UNWIRE && (old.kind!=canvas.WIRE || old.property!=c.property || old.x!=c.x) {return false}
        // A live replacement first releases the exact observed source in
        // the same proposal. Snapshots already contain the winning value.
        if !loading && old.kind==canvas.WIRE && c.kind==canvas.WIRE && old!=c {return false}
        old=c
        return true
    }
    if c.kind==canvas.UNWIRE && !loading {return false}
    if g.count>=len(g.edges) {return false}
    g.edges[g.count]=c
    g.count+=1
    return true
}

// Destructively peel roots from the scratch graph after the entire gesture.
// Edges of different types participate in the same dependency order.
acyclic :: proc(g:^Links) -> bool {
    edges:=g.edges[:g.count]
    for e,i in edges {
        if e.kind!=canvas.WIRE || !pins.exclusive(u32(e.x)) {continue}
        for other in edges[:i] {
            if other.kind==canvas.WIRE && other.property==e.property && other.x==e.x {return false}
        }
    }
    for {
        remaining,advanced:=false,false
        for &edge in edges {
            if edge.kind!=canvas.WIRE {continue}
            incoming:=false
            for other in edges {
                if other.kind==canvas.WIRE && other.node==edge.property {incoming=true;break}
            }
            if incoming {remaining=true;continue}
            edge.kind=canvas.UNWIRE
            advanced=true
        }
        if !remaining || !advanced {return !remaining}
    }
}
