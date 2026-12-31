package main
import "core:fmt"
import "core:strings"
import s "shared:site"

// Overture Buildings GeoJSON. Its OSM-derived features are already in the import.
additions :: proc(path:string,crs:rawptr,ground,top:s.Raster,features:^[dynamic]s.Feature,lidar:bool) -> bool {
    ds:=api.GDALOpenEx(strings.clone_to_cstring(path),4,nil,nil,nil)
    if ds==nil {return false}
    defer api.GDALClose(ds)
    l:=api.GDALDatasetGetLayer(ds,0)
    if l==nil {return false}
    tx:=api.OCTNewCoordinateTransformation(api.OGR_L_GetSpatialRef(l),crs)
    if tx==nil {return false}
    defer api.OCTDestroyCoordinateTransformation(tx)
    added,edge,weak,overlap:=0,0,0,0
    for {
        row:=api.OGR_L_GetNextFeature(l)
        if row==nil {break}
        defer api.OGR_F_Destroy(row)
        sources:=field(row,"sources")
        if !strings.contains(sources,"Microsoft ML Buildings") || strings.contains(sources,"OpenStreetMap") {continue}
        g:=api.OGR_F_GetGeometryRef(row)
        if g==nil || api.OGR_G_Transform(g,tx)!=0 || api.OGR_G_GetGeometryCount(g)<1 {continue}
        multi:=api.OGR_G_GetPointCount(api.OGR_G_GetGeometryRef(g,0))==0
        for j in 0..<(multi?int(api.OGR_G_GetGeometryCount(g)):1) {
        poly:=multi?api.OGR_G_GetGeometryRef(g,i32(j)):g
        f:=s.Feature{osm_type="Microsoft",kind="infill",id=strings.clone(field(row,"id")),tags=make(map[string]string)}
        assert(f.id!="")
        f.tags["source"]="Microsoft ML Buildings via Overture"
        f.rings=make([][]s.Point,int(api.OGR_G_GetGeometryCount(poly)))
        outside:=false
        for &r,i in f.rings {
            r=points(api.OGR_G_GetGeometryRef(poly,i32(i)),ground.origin)
            if len(r)<4 {outside=true}
            for pt in r {if max(abs(pt.x),abs(pt.y))>f64(ground.w)*ground.cell/2 {outside=true}}
        }
        if h:=field(row,"height");h!="" {f.tags["height"]=strings.clone(h)}
        if outside {edge+=1;continue}
        s.estimate(&f,ground,top)
        if lidar && !s.supported(f) {weak+=1;continue}
        if s.overlaps(f,features[:]) {overlap+=1;continue}
        append(features,f)
        added+=1
        }
    }
    fmt.println("Overture additions",added,"weak",weak,"edge",edge,"duplicates",overlap)
    return true
}
