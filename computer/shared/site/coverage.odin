package site

supported :: proc(f:Feature)->bool {
    return f.samples>=12 && f.elevated*10>=f.samples*7
}

cross :: proc(a,b:Point)->f64 {return a.x*b.y-b.x*a.y}

bounds :: proc(r:[]Point)->(lo,hi:Point) {
    lo,hi=r[0],r[0]
    for p in r {lo={min(lo.x,p.x),min(lo.y,p.y)};hi={max(hi.x,p.x),max(hi.y,p.y)}}
    return
}

overlaps :: proc(f:Feature,rows:[]Feature)->bool {
    lo,hi:=bounds(f.rings[0])
    for g in rows {
        if g.kind!="building" && g.kind!="infill" && g.kind!="part" {continue}
        a,b:=bounds(g.rings[0])
        if hi.x<=a.x || hi.y<=a.y || lo.x>=b.x || lo.y>=b.y {continue}
        if contains(g.rings,f.interior) || contains(f.rings,g.rings[0][0]) {return true}
        for p,i in f.rings[0][1:] {
            q:=f.rings[0][i]
            if contains(g.rings,p) {return true}
            for r in g.rings {
                for x,j in r[1:] {
                    y:=r[j]
                    if cross(p-q,x-q)*cross(p-q,y-q)<0 && cross(x-y,p-y)*cross(x-y,q-y)<0 {return true}
                }
            }
        }
    }
    return false
}
