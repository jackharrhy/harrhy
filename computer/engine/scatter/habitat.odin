package scatter

import "core:math"
import "../mesh"

// Local topographic position at two radii. Positive relief means a
// sheltered hollow. The highest upwind obstruction estimates wind shelter.
// A local convergence test avoids treating a uniform slope as a gully.
suitability :: proc(grids: []mesh.Grid, x,y,z,wind: f64) -> f64 {
    relief, shelter, convergence: f64
    for i in 0..<8 {
        angle := f64(i)*math.PI/4
        u,v := math.cos(angle),math.sin(angle)
        near, a := mesh.highest(grids,x+u*8,z+v*8,true)
        far, b := mesh.highest(grids,x+u*32,z+v*32,true)
        if a < 0 || b < 0 { continue }
        relief += (far-y)/8
        convergence += (near-y)/8
        shelter = max(shelter, (far-y)*max(0,math.cos(angle-wind)))
    }
    // Avoid exposed ridges and the deepest drainage lines.
    return clamp(relief*0.046,-0.32,0.12) + min(0.09,shelter*0.009) -
           clamp((convergence-0.55)*0.32,0,0.44)
}

Cell :: [2]i64
Stand :: map[Cell]Point

// One point per half-diagonal cell. Check adjacent cells too so that
// trunks on opposite sides of a grid boundary still respect spacing.
reserve_site :: proc(sites: ^Stand, p: Point, spacing: f64) -> bool {
    width := spacing*0.7
    key := Cell{i64(math.floor(p.x/width)),i64(math.floor(p.z/width))}
    for i in -2..=2 {
        for j in -2..=2 {
            if q,ok := sites^[key+Cell{i64(i),i64(j)}]; ok {
                dx,dz := p.x-q.x,p.z-q.z
                if dx*dx+dz*dz < spacing*spacing { return false }
            }
        }
    }
    sites^[key] = p
    return true
}

// Reject exposed rock even where the local triangle flattens near a crest.
// The turf channel is the part left after stone, gravel and pads are painted.
rootable :: proc(grids: []mesh.Grid,x,z,radius,min_y: f64) -> bool {
    for offset in ([5][2]f64{{0,0},{1,0},{-1,0},{0,1},{0,-1}}) {
        px,pz := x+radius*offset.x,z+radius*offset.y
        y,owner := mesh.highest(grids,px,pz,true)
        if owner < 0 || y < min_y || mesh.slope(grids[owner],px,pz) > 17 { return false }
        g := grids[owner]
        u,v := mesh.grid_coord(g,px,false),mesh.grid_coord(g,pz,true)
        i,j := min(u32(u),g.cols-2),min(u32(v),g.rows-2)
        a,b := u-f64(i),v-f64(j)
        turf,up: f64
        for w,k in ([4]f64{(1-a)*(1-b),a*(1-b),(1-a)*b,a*b}) {
            at := (j+u32(k/2))*g.cols+i+u32(k%2)
            if len(g.paint)>0 { turf += w*f64(g.paint[at].x) }
            if len(g.normals)>0 { up += w*f64(g.normals[at].y) }
        }
        if len(g.paint)>0 && turf < 0.72 || len(g.normals)>0 && up < 0.958 { return false }
    }
    return true
}
