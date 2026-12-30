package wear

import "core:math"
import "core:math/linalg"

// The coarse grid only selects nearby segments. Bento measures the distance
// from the actual fragment to each candidate, independently of grid scale.
Grid :: struct {
    p,u,v: Vec,
    w,h: int,
}
HEADER :: 11 // size and three vectors mapping chart UV to brush coordinates
grid :: proc(p,u,v: Vec) -> Grid {
    return {p,u,v,int(math.ceil(linalg.length(u)*4))+1,int(math.ceil(linalg.length(v)*4))+1}
}
words :: proc(g: Grid) -> u64 {
    // At most one unique seven-word segment per index, before deduplication.
    return HEADER+3*8*u64(g.w)*u64(g.h)
}

raster :: proc(g: Grid,key: Key, seams: []Seam, dst: []u32) -> int {
    dst[0],dst[1]=u32(g.w),u32(g.h)
    du,dv:=g.u/f32(g.w-1),g.v/f32(g.h-1)
    // Reject distant segments conservatively for a tile, then sample the
    // exact closest point on every remaining segment at each grid point.
    TILE :: 4
    cursor:=HEADER+3*g.w*g.h
    for &s in seams { s.packed=0 }
    for y:=0; y<g.h; y+=TILE {
        for x:=0; x<g.w; x+=TILE {
            w,h:=min(TILE,g.w-x),min(TILE,g.h-y)
            origin:=g.p+du*f32(x)+dv*f32(y)
            centre:=origin+0.5*(du*f32(w-1)+dv*f32(h-1))
            diameter:=linalg.length(du*f32(w-1)+dv*f32(h-1))
            nearest:=[Feature]f32{.Edge=max(f32),.Contact=max(f32),.Foot=max(f32)}
            values:[TILE*TILE][Feature]f32
            ids:[TILE*TILE][Feature]u32
            for &v in values { v=nearest }
            for &s,id in seams {
                if s.key!=key { continue }
                kind:=s.kind
                d:=math.sqrt(distance_sq(&s,centre))
                if d>nearest[kind]+diameter { continue }
                nearest[kind]=min(nearest[kind],d)
                for j in 0..<h {
                    row:=origin+dv*f32(j)
                    for i in 0..<w {
                        q:=&values[j*TILE+i][kind]
                        sq:=distance_sq(&s,row+du*f32(i))
                        if sq<q^ { q^=sq; ids[j*TILE+i][kind]=u32(id+1) }
                    }
                }
            }
            for j in 0..<h {
                for i in 0..<w {
                    at:=HEADER+3*((y+j)*g.w+x+i)
                    for id,k in ids[j*TILE+i] {
                        if id==0 { dst[at+int(k)]=0; continue }
                        s:=&seams[id-1]
                        if s.packed==0 {
                            s.packed=u32(cursor)
                            for c in 0..<3 {
                                dst[cursor+c]=transmute(u32)s.a[c]
                                dst[cursor+c+3]=transmute(u32)s.delta[c]
                            }
                            dst[cursor+6]=transmute(u32)s.inverse
                            cursor+=7
                        }
                        dst[at+int(k)]=s.packed
                    }
                }
            }
        }
    }
    return cursor
}
