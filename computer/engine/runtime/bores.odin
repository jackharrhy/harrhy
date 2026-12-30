// Measure through-holes on the frozen contour. A drawing or a part name
// says nothing about whether the cutter actually reached the far surface.
package simulation

Bore :: struct {
    front,back: Vec, // points in the original stock coordinates
    radius: f32,     // world units
}

bore_world :: proc(p: ^Part,v: Vec) -> Vec {
    return p.pos+transform_stock(p.basis,v-p.center)
}

bore_axis :: proc(p: ^Part,b: Bore) -> Vec {
    return normal(transform_stock(p.basis,b.front-b.back))
}

flatten :: proc(v: Vec,axis: int) -> Vec {
    if axis == 0 { return v.yzx }
    if axis == 1 { return v.zxy }
    return v
}

unflatten :: proc(v: Vec,axis: int) -> Vec {
    return flatten(v,(4-axis)%3)
}

bore_triangle :: proc(pool: ^Part_Store,p: ^Part,i,axis: int) -> (a,b,c: Vec) {
    q := pool.geometry.faces[p.first+i/2]
    v := pool.geometry.vertices[p.start:][:p.n]
    a = flatten(v[q[0]].p,axis)
    b = flatten(v[q[2]].p,axis)
    c = flatten(v[q[1+2*(i%2)]].p,axis)
    return
}

edge_side :: proc(a,b,c: Vec) -> f32 {
    return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
}

covers :: proc(a,b,c,q: Vec) -> bool {
    s,t,u := edge_side(a,b,q),edge_side(b,c,q),edge_side(c,a,q)
    return min(s,t,u) >= 0 || max(s,t,u) <= 0
}

// The silhouette locates candidates only. Check the whole shank against
// every projected triangle so a blind pocket or a thin web cannot pass.
bore_clearance :: proc(pool: ^Part_Store,p: ^Part,axis: int,q: Vec) -> f32 {
    best := f32(1e20)
    for i in 0..<2*p.count {
        a,b,c := bore_triangle(pool,p,i,axis)
        if edge_side(a,b,c) != 0 && covers(a,b,c,q) { return 0 }
        for _ in 0..<3 {
            e,d := b-a,q-a
            e.z,d.z = 0,0
            delta := d-e*clamp(dot(e,d)/max(dot(e,e),1e-16),0,1)
            best = min(best,dot(delta,delta))
            a,b,c = b,c,a
        }
    }
    return sqrt(best)
}

// Borrow separation scratch during an explicit pick. Never rasterize on a tick.
// Empty regions touching the border are outside the part, including open slots.
bore_face :: proc(pool: ^Part_Store,p: ^Part,axis: int,eye,ray: Vec,
                  best: ^f32,hole: ^Bore) {
    N :: 320
    if N*N > len(island) { return }
    z := normal(transform_stock(p.basis,unflatten({0,0,1},axis)))
    facing := dot(ray,z)
    if abs(facing) < 0.25 { return }
    lo,hi := Vec{1e9,1e9,1e9}, Vec{-1e9,-1e9,-1e9}
    for v in pool.geometry.vertices[p.start:][:p.n] {
        a := flatten(v.p,axis)
        for x,i in a { lo[i],hi[i] = min(x,lo[i]),max(x,hi[i]) }
    }
    side := max(hi.x-lo.x,hi.y-lo.y)
    if side < 0.0001 || hi.z <= lo.z { return }
    scale := (N-4)/side
    grid,queue := island[:N*N],remap[:N*N]
    for &cell in grid { cell = 0 }
    for i in 0..<2*p.count {
        a,b,c := bore_triangle(pool,p,i,axis)
        a,b,c = (a-lo)*scale+2,(b-lo)*scale+2,(c-lo)*scale+2
        if edge_side(a,b,c) == 0 { continue }
        for y in int(min(a.y,b.y,c.y))..=int(max(a.y,b.y,c.y)) {
            for x in int(min(a.x,b.x,c.x))..=int(max(a.x,b.x,c.x)) {
                if covers(a,b,c,{f32(x),f32(y),0}) { grid[y*N+x] = 1 }
            }
        }
    }
    for cell,start in grid {
        if cell != 0 { continue }
        grid[start],queue[0] = 1,u32(start)
        head,tail := 0,1
        outside := false
        sx,sy := 0,0
        for head < tail {
            j := int(queue[head])
            head += 1
            x,y := j%N,j/N
            sx,sy = sx+x,sy+y
            outside ||= x == 0 || y == 0 || x == N-1 || y == N-1
            for step in ([4]int{-N,N,-1,1}) {
                k := j+step
                if k < 0 || k >= len(grid) || grid[k] != 0 { continue }
                grid[k],queue[tail] = 1,u32(k)
                tail += 1
            }
        }
        if outside || tail < 4 { continue }
        center := lo+(Vec{f32(sx),f32(sy),0}/f32(tail)-2)/scale
        center.z = hi.z if facing < 0 else lo.z
        front := unflatten(center,axis)
        to := bore_world(p,front)-eye
        depth := dot(to,ray)
        if depth <= 0 || depth > 3.6 { continue }
        miss := length(to-ray*depth)
        unit := length(p.basis[0])
        if miss > 0.042+sqrt(f32(tail))/scale*unit { continue }
        r := bore_clearance(pool,p,axis,center)
        if r < 0.65/scale || miss > 0.042+r*unit { continue }
        score := miss+depth*0.003
        if score >= best^ { continue }
        center.z = lo.z if facing < 0 else hi.z
        best^,hole^ = score,Bore{front,unflatten(center,axis),r*unit}
    }
}

pick_bore :: proc(scene: ^Scene,eye,ray: Vec, fitted := false) -> (^Board,^Part,Bore) {
    owner: ^Board
    piece: ^Part
    result: Bore
    score := f32(1e9)
    for b in boards {
        pool := b.bus.scrap.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            p := part_at(ref)
            if p.fitted != fitted || (!fitted && p.body == 0) || p.holder != 0 { continue }
            if trace_bounds(p.pos+p.lo-eye-0.05,p.pos+p.hi-eye+0.05,ray,3.6) >= 3.6 { continue }
            hole: Bore
            best := score
            for axis in ([3]int{2,0,1}) { bore_face(pool,p,axis,eye,ray,&best,&hole) }
            if best >= score { continue }
            obstacle: ^Part
            hit: Hit
            delta := bore_world(p,hole.front)-eye
            if trace(scene,eye,delta*0.999,&hit,&obstacle) && obstacle != p { continue }
            owner,piece,result,score = b,p,hole,best
        }
    }
    return owner,piece,result
}
