package main

import "core:dynlib"
import "core:fmt"
import "core:os"
import "core:strings"
import "core:math"
import "core:reflect"
import "core:encoding/json"
import geo "shared:site"
import hf "engine:heightfield"

api: Gdal

read :: proc(ds:rawptr)->geo.Raster {
    assert(ds!=nil,"missing raster")
    gt:[6]f64
    assert(api.GDALGetGeoTransform(ds,&gt[0])==0 && gt[1]>0 && gt[1]==-gt[5] && gt[2]==0 && gt[4]==0,"need a square north-up grid")
    w,h:=api.GDALGetRasterXSize(ds),api.GDALGetRasterYSize(ds)
    assert(w>0 && h>0)
    b:=api.GDALGetRasterBand(ds,1)
    assert(b!=nil)
    d:=make([]f32,int(w)*int(h))
    ok:i32
    nodata:=f32(api.GDALGetRasterNoDataValue(b,&ok))
    if ok==0 {nodata=math.nan_f32()}
    assert(api.GDALRasterIO(b,0,0,0,w,h,raw_data(d),w,h,6,0,0)==0,"raster read failed")
    return {int(w),int(h),gt[1],{gt[0]+f64(w)*gt[1]/2,gt[3]+f64(h)*gt[5]/2},d,nodata}
}

field :: proc(f:rawptr,n:cstring)->string {
    i:=api.OGR_F_GetFieldIndex(f,n)
    if i<0 {return ""}
    return string(api.OGR_F_GetFieldAsString(f,i))
}

points :: proc(g:rawptr,origin:geo.Point)->[]geo.Point {
    result:=make([]geo.Point,int(api.OGR_G_GetPointCount(g)))
    for &v,i in result {
        v=geo.Point{api.OGR_G_GetX(g,i32(i)),api.OGR_G_GetY(g,i32(i))}-origin
    }
    return result
}

collect :: proc(osm:cstring,srs:rawptr,land,top:geo.Raster,layer_name:cstring, features:^[dynamic]geo.Feature){
    ds:=api.GDALOpenEx(osm,4,nil,nil,nil)
    assert(ds!=nil,"cannot open OSM")
    defer api.GDALClose(ds)
    layer:=api.GDALDatasetGetLayerByName(ds,layer_name)
    areas:=string(layer_name)=="multipolygons"
    nodes:=string(layer_name)=="points"
    assert(layer!=nil)
    tx:=api.OCTNewCoordinateTransformation(api.OGR_L_GetSpatialRef(layer),srs)
    assert(tx!=nil,"cannot project OSM")
    defer api.OCTDestroyCoordinateTransformation(tx)
    for {
        f:=api.OGR_L_GetNextFeature(layer)
        if f==nil {break}
        defer api.OGR_F_Destroy(f)
        kind:=field(f,"highway")
        if areas {
            switch {
            case field(f,"building:part")!="" && field(f,"building:part")!="no": kind="part"
            case field(f,"building")!="" && field(f,"building")!="no": kind="building"
            case field(f,"natural")=="water": kind="water"
            case field(f,"amenity")=="parking": kind="parking_area"
            case field(f,"landuse")=="forest" || field(f,"natural")=="wood": kind="wood"
            case field(f,"highway")=="pedestrian": kind="plaza"
            case: continue
            }
        } else if nodes {
            if field(f,"natural")=="tree" {kind="tree"}
            else if kind!="crossing" {continue}
        }
        if kind=="" || kind=="no" {continue}
        id:=field(f,"osm_id")
        osm_type:=nodes?"node":areas?"relation":"way"
        if id=="" {id=field(f,"osm_way_id");osm_type="way"}
        g:=api.OGR_F_GetGeometryRef(f)
        if g==nil || api.OGR_G_Transform(g,tx)!=0 {continue}
        count:=areas?int(api.OGR_G_GetGeometryCount(g)):1
        for k in 0..<count {
            row:=geo.Feature{id=strings.clone(id),name=strings.clone(field(f,"name")),kind=strings.clone(kind),osm_type=osm_type,tags=make(map[string]string)}
            for key in ([]cstring{"building","building:part","building:levels","building:min_level","building:material","building:colour","roof:shape","roof:colour","roof:material","roof:direction","roof:orientation","roof:height","roof","min_height","height","bridge","layer","tunnel","width","lanes","oneway","service","surface","markings","leaf_type","genus","crossing","crossing:markings"}) {
                if val:=field(f,key);val!="" {row.tags[string(key)]=strings.clone(val)}
            }
            if areas {
                row.bridge = row.tags["building"]=="bridge" || row.tags["bridge"]=="yes"
                poly:=api.OGR_G_GetGeometryRef(g,i32(k))
                row.rings=make([][]geo.Point,int(api.OGR_G_GetGeometryCount(poly)))
                for &r,i in row.rings {r=points(api.OGR_G_GetGeometryRef(poly,i32(i)),land.origin)}
                if kind=="building" || kind=="part" {geo.estimate(&row,land,top)}
            } else {
                row.rings=make([][]geo.Point,1)
                row.rings[0]=points(g,land.origin)
            }
            append(features,row)
        }
    }
}

main :: proc(){
    if len(os.args)!=12 {fmt.eprintln("site GDAL_LIBRARY ground.tif surface.tif map.osm output_prefix osmconf.ini overture.geojson GEOS_LIBRARY output_directory map_name project");os.exit(2)}
    write_palette(os.args[11],os.args[5])
    count,ok:=dynlib.initialize_symbols(&api,os.args[1])
    assert(ok && count==len(reflect.struct_fields_zipped(Gdal)),"incomplete GDAL library")
    assert(os.exists(os.args[6]),"OSM config required for building parts")
    api.CPLSetConfigOption("OSM_CONFIG_FILE",strings.clone_to_cstring(os.args[6]))
    api.GDALAllRegister()
    ground:=api.GDALOpenEx(strings.clone_to_cstring(os.args[2]),2,nil,nil,nil)
    top:=api.GDALOpenEx(strings.clone_to_cstring(os.args[3]),2,nil,nil,nil)
    assert(ground!=nil && top!=nil)
    defer api.GDALClose(ground)
    defer api.GDALClose(top)
    srs:=api.GDALGetSpatialRef(ground)
    assert(srs!=nil && api.GDALGetSpatialRef(top)!=nil && api.OSRIsProjected(srs)!=0 && api.OSRGetLinearUnits(srs,nil)==1 && api.OSRIsSame(srs,api.GDALGetSpatialRef(top))!=0,"need a common projected CRS in metres")
    a,b:=read(ground),read(top)
    assert(a.w==a.h && a.w>1,"expected a square survey of at least two samples per side")
    assert(a.w==b.w && a.h==b.h && a.cell==b.cell && a.origin==b.origin,"grids differ")
    features:=make([dynamic]geo.Feature)
    for layer in ([]cstring{"multipolygons","lines","points"}) {
        collect(strings.clone_to_cstring(os.args[4]),srs,a,b,layer,&features)
    }
    features=clip(features[:],a,b,os.args[8])
    geo.assign_parents(features[:])
    additions(os.args[7],srs,a,b,&features)
    features=split_parents(features[:],a,b,os.args[8])
    h0:=a.data[a.w*(a.h/2)+a.w/2]
    for _,i in a.data {assert(geo.valid(a,i),"fill missing terrain samples first")}
    grid:=cook(features[:],a,os.args[5],os.args[8])

    data,err:=json.marshal(features[:])
    assert(err==nil)
    h:=hf.Header{version=hf.VERSION,cols=u32(a.w),rows=u32(a.h),cell_size=f32(a.cell),min_x=-f32(a.w-1)*f32(a.cell)/2,min_z=-f32(a.h-1)*f32(a.cell)/2,origin_e=a.origin.x,origin_n=a.origin.y,origin_h=f64(h0),nodata=math.nan_f32()}
    size,good:=hf.encoded_size(h)
    assert(good)
    raw:=make([]byte,size)
    assert(hf.encode(raw,{h,grid.data}))
    assert(os.write_entire_file(fmt.tprintf("%s/survey.fhm",os.args[9]),raw)==nil)
    assert(os.write_entire_file(fmt.tprintf("%s.json",os.args[5]),data)==nil)
    fmt.println("features",len(features),"metre origin",a.origin,h0)
}
