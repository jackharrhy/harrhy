package main
import s "shared:site"
import "core:dynlib"
import "core:reflect"

GEOS :: struct {
    GEOSDifference_r:proc "c" (ctx,a,b:rawptr)->rawptr,
    GEOSClipByRect_r:proc "c" (ctx,poly:rawptr,x0,y0,x1,y1:f64)->rawptr,
    GEOSGeomTypeId_r:proc "c" (ctx,poly:rawptr)->i32,
    GEOSGetNumInteriorRings_r:proc "c" (ctx,poly:rawptr)->i32,
    GEOSGetInteriorRingN_r:proc "c" (ctx,poly:rawptr,index:i32)->rawptr,
    GEOSCoordSeq_getSize_r:proc "c" (ctx,seq:rawptr,n:^u32)->i32,
    GEOS_init_r:proc "c" ()->rawptr,
    GEOS_finish_r:proc "c" (ctx:rawptr),
    GEOSCoordSeq_copyFromBuffer_r:proc "c" (ctx:rawptr,data:[^]f64,n:u32,z,m:i32)->rawptr,
    GEOSGeom_createLinearRing_r:proc "c" (ctx,coords:rawptr)->rawptr,
    GEOSGeom_createPolygon_r:proc "c" (ctx,outer:rawptr,inner:[^]rawptr,n:u32)->rawptr,
    GEOSConstrainedDelaunayTriangulation_r:proc "c" (ctx,p:rawptr)->rawptr,
    GEOSGetNumGeometries_r:proc "c" (ctx,p:rawptr)->i32,
    GEOSGetGeometryN_r:proc "c" (ctx,p:rawptr,i:i32)->rawptr,
    GEOSGetExteriorRing_r:proc "c" (ctx,p:rawptr)->rawptr,
    GEOSGeom_getCoordSeq_r:proc "c" (ctx,p:rawptr)->rawptr,
    GEOSCoordSeq_copyToBuffer_r:proc "c" (ctx,seq:rawptr,data:[^]f64,z,m:i32)->i32,
    GEOSGeom_destroy_r:proc "c" (ctx,p:rawptr),
}
lib:GEOS
start :: proc(name:string)->rawptr {
    count,ok:=dynlib.initialize_symbols(&lib,name)
    assert(ok && count==len(reflect.struct_fields_zipped(GEOS)))
    return lib.GEOS_init_r()
}
polygon :: proc(ctx:rawptr,rings:[][]s.Point)->rawptr {
    ptrs:=make([]rawptr,len(rings))
    defer delete(ptrs)
    for r,i in rings {
        assert(len(r)>=4 && r[0]==r[len(r)-1])
        seq:=lib.GEOSCoordSeq_copyFromBuffer_r(ctx,&r[0].x,u32(len(r)),0,0)
        ptrs[i]=lib.GEOSGeom_createLinearRing_r(ctx,seq)
    }
    poly:=lib.GEOSGeom_createPolygon_r(ctx,ptrs[0],raw_data(ptrs[1:]),u32(len(ptrs)-1))
    return poly
}
triangulate :: proc(ctx:rawptr,rings:[][]s.Point)->[][3]s.Point {
    poly:=polygon(ctx,rings)
    if poly==nil {return nil}
    defer lib.GEOSGeom_destroy_r(ctx,poly)
    cap:=lib.GEOSConstrainedDelaunayTriangulation_r(ctx,poly)
    if cap==nil {return nil}
    defer lib.GEOSGeom_destroy_r(ctx,cap)
    out:=make([][3]s.Point,lib.GEOSGetNumGeometries_r(ctx,cap))
    for &t,i in out {
        geom:=lib.GEOSGetGeometryN_r(ctx,cap,i32(i))
        seq:=lib.GEOSGeom_getCoordSeq_r(ctx,lib.GEOSGetExteriorRing_r(ctx,geom))
        v:[4]s.Point
        assert(lib.GEOSCoordSeq_copyToBuffer_r(ctx,seq,&v[0].x,0,0)!=0)
        t={v[0],v[1],v[2]}
        if s.cross(t[1]-t[0],t[2]-t[0])<0 {t[1],t[2]=t[2],t[1]}
    }
    return out
}

clip :: proc(rows:[]s.Feature,g,top:s.Raster,path:string)->[dynamic]s.Feature {
    ctx:=start(path)
    defer lib.GEOS_finish_r(ctx)
    out:[dynamic]s.Feature
    l:=f64(g.w-1)*g.cell/2
    for row in rows {
        switch row.kind {
        case "building","part","plaza","parking_area","water","wood":
        case:append(&out,row);continue
        }
        if len(row.rings)==0 || len(row.rings[0])<4 {continue}
        a,b:=s.bounds(row.rings[0])
        if max(abs(a.x),abs(a.y),abs(b.x),abs(b.y))<=l {append(&out,row);continue}
        poly:=polygon(ctx,row.rings)
        if poly==nil {continue}
        defer lib.GEOSGeom_destroy_r(ctx,poly)
        cut:=lib.GEOSClipByRect_r(ctx,poly,-l,-l,l,l)
        if cut==nil {continue}
        defer lib.GEOSGeom_destroy_r(ctx,cut)
        collect_polygons(ctx,cut,row,g,top,&out)
    }
    return out
}

collect_polygons :: proc(ctx,cut:rawptr,row:s.Feature,g,top:s.Raster,out:^[dynamic]s.Feature) {
    for k in 0..<lib.GEOSGetNumGeometries_r(ctx,cut) {
        piece:=lib.GEOSGetGeometryN_r(ctx,cut,i32(k))
        if piece==nil || lib.GEOSGeomTypeId_r(ctx,piece)!=3 {continue}
        f:=row
        f.rings=make([][]s.Point,1+lib.GEOSGetNumInteriorRings_r(ctx,piece))
        good:=true
        for &ring,i in f.rings {
            edge:=i==0?lib.GEOSGetExteriorRing_r(ctx,piece):lib.GEOSGetInteriorRingN_r(ctx,piece,i32(i-1))
            if edge==nil {good=false;break}
            seq:=lib.GEOSGeom_getCoordSeq_r(ctx,edge)
            count:u32
            if seq==nil || lib.GEOSCoordSeq_getSize_r(ctx,seq,&count)==0 || count<4 {good=false;break}
            ring=make([]s.Point,count)
            if lib.GEOSCoordSeq_copyToBuffer_r(ctx,seq,&ring[0].x,0,0)==0 {good=false;break}
        }
        if !good || s.area(f)<1e-6 {continue}
        if f.kind=="building" || f.kind=="part" {
            f.elevated=0
            s.estimate(&f,g,top)
        }
        append(out,f)
    }
}

// Subtract the union of child footprints. Adding their areas loses uncovered
// wings when two building parts overlap or are stacked at different heights.
split_parents :: proc(rows:[]s.Feature,g,top:s.Raster,path:string)->[dynamic]s.Feature {
    ctx:=start(path)
    defer lib.GEOS_finish_r(ctx)
    parts:map[string][dynamic]int
    for f,i in rows {
        if f.kind=="part" && f.parent!="" && f.samples>0 && s.area(f)>=1 {
            _,indices,_,_:=map_entry(&parts,f.parent)
            append(indices,i)
        }
    }
    out:[dynamic]s.Feature
    for f in rows {
        if f.kind!="building" || f.id not_in parts {append(&out,f);continue}
        remaining:=polygon(ctx,f.rings)
        assert(remaining!=nil,"invalid parent polygon")
        for i in parts[f.id] {
            child:=polygon(ctx,rows[i].rings)
            assert(child!=nil,"invalid part polygon")
            next:=lib.GEOSDifference_r(ctx,remaining,child)
            lib.GEOSGeom_destroy_r(ctx,child)
            lib.GEOSGeom_destroy_r(ctx,remaining)
            assert(next!=nil,"building difference failed")
            remaining=next
        }
        collect_polygons(ctx,remaining,f,g,top,&out)
        lib.GEOSGeom_destroy_r(ctx,remaining)
    }
    return out
}
