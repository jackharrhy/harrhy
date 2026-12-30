package generator

import "core:fmt"
import "../../core/kv3"
import "../source"

@(private)
Member :: struct {
    lo, hi: Point,
    name: string,
}

// An edge or a point is not a joint. Allow a micron of numerical noise
// when transforming a common room frame back to local coordinates.
@(private)
touch :: proc(a, b: Member) -> bool {
    area_axes := 0
    for i in 0..<3 {
        extent := min(a.hi[i],b.hi[i])-max(a.lo[i],b.lo[i])
        if extent < -1e-6 { return false }
        if extent > 1e-6 { area_axes += 1 }
    }
    return area_axes >= 2
}

// Opt-in for assemblies of boxes aligned in the generator's own frame.
// The first member is the datum. Flood through shared faces, keeping
// unvisited members in the tail of the same array.
connected_boxes :: proc(frame: Frame, rows: []kv3.Document) -> string {
    parts := make([]Member,len(rows))
    defer delete(parts)
    n := 0
    for row in rows {
        kind := kv3.text(row,0,"kind")
        if kind=="socket" { continue }
        name := kv3.text(row,0,"name")
        rot,_ := source.point(row,kv3.get(row,0,"rot"))
        if kind!="box" || rot!=frame.angles || kv3.text(row,0,"csg")=="sub" {
            return fmt.aprintf("expected aligned additive room box %s",name)
        }
        lo,_ := source.point(row,kv3.get(row,0,"min"))
        hi,_ := source.point(row,kv3.get(row,0,"max"))
        half := (hi-lo)*0.5
        local: Point
        for axis,k in axes {
            if half[k]<=0 { return fmt.aprintf("invalid room box %s",name) }
            v := (lo+half-frame.origin)*rotate(axis,frame.angles)
            local[k] = v.x+v.y+v.z
        }
        parts[n] = {local-half,local+half,name}
        n += 1
    }
    if n==0 { return "empty room assembly" }
    joined := 1
    for i:=0; i<joined && joined<n; i+=1 {
        for j:=joined; j<n; j+=1 {
            if touch(parts[i],parts[j]) {
                parts[j],parts[joined] = parts[joined],parts[j]
                joined += 1
            }
        }
    }
    if joined<n { return fmt.aprintf("room member %s at %v disconnected from %s",parts[joined].name,parts[joined].lo,parts[0].name) }
    return ""
}
