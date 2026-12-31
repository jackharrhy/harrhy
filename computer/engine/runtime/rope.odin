package simulation

import "engine:physics"
import "core:math/linalg"

// Resolve the room last so two cables pressing against each other
// cannot force one through a wall. Refit after the pair corrections.
rope_contacts :: proc(scene:^Scene,ropes:[]physics.Rope) {
    for &r in ropes {physics.bounds(&r)}
    physics.collide_ropes(ropes)
    for &r in ropes {
        lo,hi:=physics.bounds(&r)
        rope_room(scene,&r,lo,hi)
    }
}

// Query once per length of cable. Use the same outward-facing triangles
// as player movement, including furniture and live brush cuts.
rope_room :: proc(scene:^Scene,r:^physics.Rope,lo,hi:Vec) {
    q:=movement_query(scene,lo,hi,0)
    for batch in next_batch(&q) {
        for &f in batch {
            if f.inactive || !intersects(lo,hi,f.lo,f.hi) {continue}
            tri:=[3]Vec{f.a,f.b,f.c}
            area:=dot(linalg.cross(f.b-f.a,f.c-f.a),f.n)
            if abs(area)<1e-10 {continue}
            if area<0 {tri[1],tri[2]=tri[2],tri[1]}
            for i in 0..<physics.LINKS {
                if !intersects(r.low[i],r.high[i],f.lo,f.hi) {continue}
                hits:[2][4]f32
                n:=physics.fb_link_triangle(&r.p[i],&r.p[i+1],r.radius,&tri,&hits)
                for hit in hits[:n] {
                    a,b:=physics.weights(i,hit.w)
                    correction:=hit.xyz/max(f32(0.5),a*a+b*b)
                    r.p[i]+=correction*a
                    r.p[i+1]+=correction*b
                }
            }
        }
    }
}
