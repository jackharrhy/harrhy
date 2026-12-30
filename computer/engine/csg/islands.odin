package csg

// Flood material, not surface triangles. The inside wall of a closed void
// belongs to the part around it. Only six-connected material joins parts.
components :: proc(s: ^Field, labels,queue: []u32) -> (u32,u32) {
    if min(len(labels),len(queue)) < len(s.nodes) { return 0,0 }
    for &id in labels[:len(s.nodes)] { id = 0 }
    total,main: u32
    largest := 0
    for sample,i in s.nodes {
        if sample.d >= 0 || labels[i] != 0 { continue }
        total += 1
        labels[i],queue[0] = total,u32(i)
        end := 1
        for j := 0; j < end; j += 1 {
            p := int(queue[j])
            for stride in s.stride {
                for q in ([2]int{p-stride,p+stride}) {
                    // The outside halo of a subtractive field stays positive.
                    if labels[q] != 0 || s.nodes[q].d >= 0 { continue }
                    queue[end],labels[q] = u32(q),total
                    end += 1
                }
            }
        }
        if end > largest { largest,main = end,total }
    }
    return total,main
}

component :: proc(s: ^Field, labels: []u32, v: Dual) -> u32 {
    i := int(v.cell)
    for z in 0..=1 {
        for y in 0..=1 {
            for x in 0..=1 {
                id := labels[i+x+s.stride.y*y+s.stride.z*z]
                if id != 0 { return id }
            }
        }
    }
    return 0
}
