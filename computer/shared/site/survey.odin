package site

import "core:math"
import "core:slice"

Point :: [2]f64
Feature :: struct {
    id, name, kind: string,
    osm_type, parent: string,
    tags: map[string]string,
    rings: [][]Point,
    interior: Point,
    median, ground: f32,
    samples: int,
    elevated: int,
    bridge: bool,
    base, roof, relief: f32,
}

Raster :: struct {
    w, h: int,
    cell: f64,
    origin: Point,
    data: []f32,
    nodata: f32,
}

contains :: proc(poly: [][]Point, p: Point) -> bool {
    inside := false
    for ring in poly {
        if len(ring)<3 {continue}
        a := ring[len(ring)-1]
        for b in ring {
            if (a.y > p.y) != (b.y > p.y) && p.x < (b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x {
                inside = !inside
            }
            a = b
        }
    }
    return inside
}

valid :: proc(r: Raster, i: int) -> bool {
    x := r.data[i]
    return x != r.nodata && !math.is_nan(x) && !math.is_inf(x)
}

// Keep roof altitude independent from the foundation on a hillside.
// The relief sample is a separate comparison to the legacy DSM-DTM estimate.
estimate :: proc(f: ^Feature, ground, surface: Raster) {
    if len(f.rings)==0 || len(f.rings[0])<3 {return}
    x0, x1, y0, y1 := ground.w, 0, ground.h, 0
    for p in f.rings[0] {
        x,y := int(p.x/ground.cell)+ground.w/2, int(-p.y/ground.cell)+ground.h/2
        x0,x1=min(x0,x-1),max(x1,x+1)
        y0,y1=min(y0,y-1),max(y1,y+1)
    }
    levels, heights, bases := make([dynamic]f32),make([dynamic]f32),make([dynamic]f32)
    defer delete(bases)
    defer delete(levels)
    defer delete(heights)
    f.base = max(f32)
    for y in max(0,y0)..<min(ground.h,y1+1) {
        for x in max(0,x0)..<min(ground.w,x1+1) {
            p := (Point{f64(x)+0.5,f64(y)+0.5}-Point{f64(ground.w),f64(ground.h)}*0.5)*Point{ground.cell,-ground.cell}
            if !contains(f.rings,p) {continue}
            i := y*ground.w+x
            if !valid(ground,i) {continue}
            f.base=min(f.base,ground.data[i])
            if !valid(surface,i) {continue}
            z := surface.data[i]
            if len(levels)==0 {f.interior=p}
            append(&bases,ground.data[i])
            append(&levels,z)
            append(&heights,z-ground.data[i])
            if z-ground.data[i]>2.5 { f.elevated+=1 }
        }
    }
    f.samples=len(levels)
    if f.samples==0 {f.base=0;return}
    slice.sort(levels[:])
    slice.sort(heights[:])
    j:=(f.samples-1)*3/4
    slice.sort(bases[:])
    f.ground=bases[f.samples/2]
    f.median=levels[f.samples/2]
    f.roof=levels[j]
    f.relief=heights[j]
}

// Use an interior sample to avoid assigning a part by a centroid in a courtyard.
// In a stack of nested shells, prefer the smallest containing shell.
assign_parents :: proc(features: []Feature) {
    for &part in features {
        if part.kind!="part" || part.samples==0 {continue}
        best:=max(int)
        for shell in features {
            if shell.kind=="building" && shell.samples>=part.samples && shell.samples<best &&
               contains(shell.rings,part.interior) {
                best=shell.samples
                part.parent=shell.id
            }
        }
    }
}
