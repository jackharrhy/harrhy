package main
import s "shared:site"
import arch "shared:building"
import "core:fmt"
import "core:os"
import "core:encoding/json"
import "core:mem"

Object :: struct {feature:int, group:string, nv,nf:int, storey,datum:f32}
Scene :: struct {survey:Survey,objects:[dynamic]Object, bytes:[dynamic]byte}

add :: proc(scene:^Scene,mesh:s.Mesh,id:int,group:string, brush:=false) {
    defer delete(mesh.f)
    defer delete(mesh.v)
    if len(mesh.f)==0 {return}
    if !brush {collect_world(&scene.survey,mesh,group)}
    append(&scene.objects,Object{id,group,len(mesh.v),len(mesh.f),mesh.storey,mesh.datum})
    append(&scene.bytes,..mem.slice_to_bytes(mesh.v[:]))
    append(&scene.bytes,..mem.slice_to_bytes(mesh.f[:]))

}
cook :: proc(rows:[]s.Feature,g:s.Raster,out,path:string)->s.Raster {
    ctx:=start(path)
    defer lib.GEOS_finish_r(ctx)
    limit:=f64(g.w)*g.cell/2
    sc:Scene
    origin:=g.data[g.h/2*g.w+g.w/2]
    grid:=g
    grid.data=make([]f32,len(g.data))
    for &z,i in grid.data {z=g.data[i]-origin}

    blocks:[dynamic]s.Block
    streets:[dynamic]s.Feature
    mapped:[dynamic]s.Point
    for f in rows {
        if len(f.rings)==0 || len(f.rings[0])==0 {continue}
        if f.kind=="building" || f.kind=="part" || f.kind=="infill" {
            append(&sc.survey.clearance,s.block(f),s.block(f,2))
        }
    }
    for f,i in rows {
        if len(f.rings)==0 || len(f.rings[0])==0 {continue}
        switch f.kind {
        case "building","part","infill":
            a,b:=s.bounds(f.rings[0])
            if max(abs(a.x),abs(a.y),abs(b.x),abs(b.y))>limit {continue}
            cap:=triangulate(ctx,f.rings)
            defer delete(cap)
            e:=s.envelope(f,cap,origin)
            brushes:=arch.generate(&e.plan)
            defer arch.destroy(brushes)
            if len(brushes)==0 {continue}
            if !e.suspended && !e.plan.canopy {s.excavate(grid,&e.plan)}
            key:=fmt.aprintf("%s-%s",f.osm_type,f.id)
            for c in key {assert(c>='a' && c<='z' || c>='A' && c<='Z' || c>='0' && c<='9' || c=='-' || c=='_', "invalid building key")}
            for b in brushes {
                write_brush(&sc.survey,b,finishes[e.finish[b.role]],key)
                add(&sc,s.brush_mesh(b,&e),i,fmt.aprintf("%v-%d",b.role,b.level),true)
            }
            blocks_rows:=s.block(f)
            append(&blocks,blocks_rows)
        case "water","plaza","parking_area":
            cap:=triangulate(ctx,f.rings)
            defer delete(cap)
            mat:=f.kind=="water"?s.Surface.Water:f.kind=="plaza"?s.Surface.Walk:s.Surface.Parking
            level:f32
            if f.kind=="water" {
                temp:=f
                s.estimate(&temp,g,g)
                level=temp.ground-origin+.115
            }
            add(&sc,s.pavement(cap,grid,mat,level),i,f.kind=="water"?"Water":"Paving")
            append(&blocks,s.block(f))
        case "tree","wood","crossing":
        case:
            if f.tags["tunnel"]=="yes" {continue}
            info:=s.road_info(f)
            paving,paint:=s.road(f,grid,limit)
            add(&sc,paving,i,info.walk?"Paths":"Roads")
            add(&sc,paint,i,"Road markings")
            append(&blocks,s.block(f,info.width/2+.3))
            if !info.walk {append(&streets,f)}
        }
    }
    for f,i in rows {
        if f.kind!="tree" && f.kind!="crossing" {continue}
        p:=f.rings[0][0]
        if max(abs(p.x),abs(p.y))>limit {continue}
        if f.kind=="crossing" {
            v:=f.tags["crossing:markings"]
            if v=="zebra" || v=="lines" || v=="yes" {add(&sc,s.crossing(grid,p,streets[:],v=="zebra"),i,"Crosswalks")}
        } else if s.clear(p,blocks[:]) {
            state:=s.seed(f.id)
            add(&sc,s.tree(p,s.ground_at(grid,p),s.number(f.tags["height"]),&state,f.tags["leaf_type"]),i,"Trees")
            append(&mapped,p)
        }
    }
    for f,i in rows {
        if f.kind!="wood" {continue}
        a,b:=s.bounds(f.rings[0])
        state:=s.seed(f.id)
        for x:=max(a.x,-limit);x<min(limit,b.x);x+=6.65 {
            for y:=max(a.y,-limit);y<min(limit,b.y);y+=6.65 {
                p:=s.Point{x+s.rand(&state)*4-2,y+s.rand(&state)*4-2}
                if !s.contains(f.rings,p) || !s.clear(p,blocks[:]) {continue}
                close:=false
                for q in mapped {if s.length(p-q)<4 {close=true;break}}
                if !close {add(&sc,s.tree(p,s.ground_at(grid,p),0,&state,""),i,"Woodland")}
            }
        }
    }
    add(&sc,s.terrain(grid),-1,"Ground")
    fmt.println("CSG brushes",sc.survey.count)
    write_world(&sc.survey,grid,os.args[9],os.args[10])
    data,err:=json.marshal(sc.objects[:])
    assert(err==nil)
    assert(os.write_entire_file(fmt.tprintf("%s.objects",out),data)==nil)
    assert(os.write_entire_file(fmt.tprintf("%s.mesh",out),sc.bytes[:])==nil)

    fmt.println("objects",len(sc.objects),"mesh bytes",len(sc.bytes))
    return grid
}
