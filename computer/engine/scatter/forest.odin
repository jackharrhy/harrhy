package scatter

import "core:math"
import la "core:math/linalg"

// Index conservative footprints in world metres. Each site appears in every
// bucket it overlaps, so neither large ledges nor negative coordinates alias.
Site :: struct { centre: [2]f64, radius: f64 }
Sites :: map[Cell][dynamic]Site

bucket :: proc(p: [2]f64) -> Cell {
    return {i64(math.floor(p.x/8)),i64(math.floor(p.y/8))}
}

plant :: proc(index: ^Sites, p: [2]f64, radius: f64) {
    lo,hi := bucket(p-radius),bucket(p+radius)
    for j in lo.y..=hi.y {
        for i in lo.x..=hi.x {
            key := Cell{i,j}
            list := index^[key]
            append(&list,Site{p,radius})
            index^[key] = list
        }
    }
}

overlaps :: proc(index: Sites,p: [2]f64,radius: f64) -> bool {
    lo,hi := bucket(p-radius),bucket(p+radius)
    for j in lo.y..=hi.y {
        for i in lo.x..=hi.x {
            for site in index[Cell{i,j}] {
                d := p-site.centre
                if la.dot(d,d) <= (site.radius+radius)*(site.radius+radius) { return true }
            }
        }
    }
    return false
}

cover :: proc(index: Sites,p: [2]f64) -> f32 {
    sum: f64
    for site in index[bucket(p)] {
        d := p-site.centre
        sum += max(0,1-la.dot(d,d)/(site.radius*site.radius))
    }
    return f32(min(1,sum*0.46))
}

// One wrap around the root ring. The two seam vertices deliberately
// have different U, so interpolation never crosses back through the bark.
bark_strip :: proc(out: ^[dynamic]Face,a,b,c,d: Point,i,n: int,length: f64) {
    begin := len(out^)
    emit(out,.Bark,[]Point{a,b,d,c})
    if len(out^) == begin { return }
    u,v := f64(i)/f64(n),f64(i+1)/f64(n)
    out^[begin].uv = {{u,0},{v,0},{v,length},{u,length}}
}

// Consecutive segments reuse the same ring, including at a bend.
// Construct it in the bisecting plane so there is no open elbow.
wood_path :: proc(out: ^[dynamic]Face,path: []Point,radii: []f64) {
    last: [6]Point
    for p,j in path {
        axis := la.normalize(path[min(j+1,len(path)-1)]-path[max(j-1,0)])
        side := la.normalize(la.cross(axis,Point{0,1,0}))
        up := la.cross(axis,side)
        ring: [6]Point
        for &q,i in ring {
            t := f64(i)*math.PI/3
            q = p+(side*math.cos(t)+up*math.sin(t))*radii[j]
        }
        for q,i in ring {
            k := (i+1)%len(ring)
            if j==0 {
                emit(out,.Bark,[]Point{p,ring[k],q})
            } else {
                bark_strip(out,last[i],last[k],q,ring[k],i,len(ring),la.length(p-path[j-1])/(2*math.PI*radii[j-1]))
            }
            if j==len(path)-1 { emit(out,.Bark,[]Point{p,q,ring[k]}) }
        }
        last = ring
    }
}

limb :: proc(out: ^[dynamic]Face, a,b: Point, r,s: f64) {
    wood_path(out,[]Point{a,b},[]f64{r,s})
}

buttress :: proc(out: ^[dynamic]Face,seed: i64) {
    rng := stream(seed)
    for i in 0..<5 {
        t := f64(i)*2*math.PI/5+uniform(&rng,-0.35,0.35)
        dir := Point{math.cos(t),0,math.sin(t)}
        bend := dir*uniform(&rng,0.26,0.49)+Point{0,0.048,0}
        end := dir*uniform(&rng,0.72,1.36)+Point{-dir.z,-1.7,dir.x}*0.21
        wood_path(out,[]Point{{0,0.17,0},bend,end},[]f64{0.122,0.064,0.012})
    }
}

deadfall :: proc(out: ^[dynamic]Face,seed: i64) {
    rng := stream(seed)
    limb(out,{-1.42,0.076,0},{1.42,0.055,0},0.145,0.074)
    for i in 0..<7 {
        x := uniform(&rng,-1.25,1.1)
        side := 1.0 if i%2 == 0 else -1.0
        limb(out,{x,0.07,0},{x+0.23,uniform(&rng,0.08,0.34),side*uniform(&rng,0.15,0.63)},0.042,0.014)
    }
}
