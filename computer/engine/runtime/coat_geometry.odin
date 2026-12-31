package simulation

import cfg "direct:cart/config"

import "core:math/linalg"
import "engine:wear"
import "engine:mapedit"

// One record per chart, in packet order. Reuse the distance grids across
// stroke samples. They belong to the room arena, never to the document.
Wear_Plane :: struct {
    grid: wear.Grid,
    key: wear.Key,
    first,end: int,
    baked: int,
}
coat_geometry: struct {
    valid: bool,
    planes: []Wear_Plane,
    words: []u32,
    sources: []wear.Seam,
    source_count, plane_count: int,
}

wear_scratch :: proc($T:typeid,n:int) -> []T {
    if n<=0 || u64(n)*size_of(T)>0x7fff_ffff { return nil }
    p:=cast([^]T)room_memory(u32(n)*size_of(T))
    return p[:n] if p!=nil else nil
}

wear_target :: proc(c:Chart_View, sheet:u32, layers:bool) -> wear.Key {
    slot:=c.finish>>24
    surface:=surface_key(sheet,slot)
    if c.brush==0 || surface==0 { return {} }
    key:=wear.Key{c.brush,surface}
    if cfg.finish_feed(sheet,slot)==2 { return key }
    if layers || preview_faces!={} {
        face:=chart_face(c)
        if layers && layer_at(face,surface)!=0 { return key }
        for target in preview_faces {
            if matches_target(target,face,surface) { return key }
        }
    }
    return {}
}

// Map the whole brush finish to [0,1], even if CSG split it into many
// planar receivers. Gradient axes follow the brush when it rotates.
wear_frame :: proc(plane:^Wear_Plane,tris:[]wear.Triangle,dst:[]u32) {
    rot:Vec
    if in_document() {
        if it:=mapedit.find(doc.index,plane.key[0]); it!=nil { rot=it.rot }
    }
    lo,hi:=Vec{max(f32),max(f32),max(f32)},Vec{-max(f32),-max(f32),-max(f32)}
    for &t in tris {
        if t.key!=plane.key { continue }
        for p in t.p {
            local:=rotate_brush(p,rot,true)
            for x,i in local { lo[i],hi[i]=min(lo[i],x),max(hi[i],x) }
        }
    }
    g:=plane.grid
    for p,j in ([3]Vec{g.p,g.u,g.v}) {
        local:=rotate_brush(p,rot,true)
        if j==0 { local-=lo }
        for x,i in local {
            value:=f32(0)
            if hi[i]-lo[i]>0.0001 { value=x/(hi[i]-lo[i]) }
            dst[2+3*j+i]=transmute(u32)value
        }
    }
}

build_coat_geometry :: proc(v:^Room_View) -> bool {
    cache:=&coat_geometry
    if cache.valid { return true }
    // Only reuse a complete prior bake. A failed rebuild may have
    // overwritten some ranges, even if another edit restores the layout.
    previous := cache.plane_count
    cache.plane_count = 0
    count,triangles,rows:=0,0,0
    for &m in v.meshes {
        if !mapped(&m) { continue }
        triangles+=int(word_at(m.packet,8)/3)
        rows=max(rows,int(m.rad_rows))
        src:=m.packet[m.n:m.n+m.image_bytes]
        for len(src)>0 {
            _,ok:=read_chart(&src)
            if !ok { return false }
            count+=1
        }
    }
    if count > len(cache.planes) { previous = 0 }
    if !room_reserve(&cache.planes,u32(count),0x7fffffff/size_of(Wear_Plane)) { return false }
    planes:=cache.planes[:count]
    layers:=pack_layers(nil)>4
    total:=u64(0)
    at:=0
    for &m in v.meshes {
        if !mapped(&m) { continue }
        src:=m.packet[m.n:m.n+m.image_bytes]
        for len(src)>0 {
            c,_:=read_chart(&src)
            key:=wear_target(c,image_index(m.tex)+1,layers)
            plane:=&planes[at]
            at+=1
            g:=wear.grid(c.p,c.u*f32(c.w-3),c.v*f32(c.h-3))
            // A changed chart layout can shift later allocations. Only
            // keep bytes still owned by this exact projection and range.
            baked := 0
            if at <= previous && plane.key == key && plane.grid == g && plane.first == int(total) {
                baked = plane.end - plane.first
            }
            plane^={g,key,int(total),int(total),baked}
            if key=={} { continue }
            if g.w<2 || g.h<2 || g.w>0x1fffffff || g.h>0x1fffffff { return false }
            total+=wear.words(g)
            if total>0x7fffffff/4 { return false }
            plane.end=int(total)
        }
    }
    if total==0 { cache.valid=true; return true }
    if total > u64(len(cache.words)) { previous = 0 }
    if !room_reserve(&cache.words,u32(total),0x7fffffff/4) { return false }
    mark:=arena.used
    defer arena.used=mark
    tris:=wear_scratch(wear.Triangle,triangles)
    lookup:=wear_scratch(int,rows)
    if len(tris)!=triangles || len(lookup)!=rows { return false }
    at=0
    n:=0
    for &m in v.meshes {
        if !mapped(&m) { continue }
        src:=m.packet[m.n:m.n+m.image_bytes]
        base:=0
        for len(src)>0 {
            c,_:=read_chart(&src)
            for &index in lookup[base:base+int(c.h)] { index=at }
            base+=int(c.h)
            at+=1
        }
        points:=m.packet[12:]
        indices:=points[36*word_at(m.packet,4):]
        for i:=u32(0); i+2<word_at(m.packet,8); i+=3 {
            a:=points[36*word_at(indices,i*4):]
            row:=int(word_at(a,32)>>20)
            if row>=base { return false }
            plane:=&planes[lookup[row]]
            p:=[3]Vec{vec_at(a),vec_at(points,36*word_at(indices,i*4+4)),vec_at(points,36*word_at(indices,i*4+8))}
            normal:=linalg.normalize(linalg.cross(plane.grid.u,plane.grid.v))
            tris[n]=wear.triangle(p,normal,plane.key)
            n+=1
        }
    }
    size:=wear.collect(tris,nil)
    seams:=wear_scratch(wear.Seam,size)
    if len(seams)!=size || (size>0 && wear.collect(tris,seams)!=size) { return false }
    for &plane in planes {
        if plane.key=={} { continue }
        dst:=cache.words[plane.first:plane.end]
        wear_frame(&plane,tris,dst)
        // Always update the local UV frame above. The expensive seam grid
        // depends on the projection and this brush's ordered sources only.
        if previous > 0 && plane.baked > 0 && wear.same_sources(plane.key,cache.sources[:cache.source_count],seams) {
            plane.end = plane.first + plane.baked
        } else {
            plane.end=plane.first+wear.raster(plane.grid,plane.key,seams,dst)
        }
    }
    // Keep the compact inputs for the next edit. At this point the
    // triangle and row scratch can be reclaimed. The copy may overlap.
    arena.used = mark
    if room_reserve(&cache.sources,u32(size),0x7fffffff/size_of(wear.Seam)) {
        copy(cache.sources,seams)
        cache.source_count,cache.plane_count = size,count
        mark = arena.used
    }
    cache.valid=true
    return true
}
