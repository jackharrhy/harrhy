package main

import "core:encoding/json"
import "core:fmt"
import "core:math"
import "core:os"
import "core:slice"
import "core:strings"

Area :: struct {
    lat,lon:f64,
    size,pixels:int,
    cell,left,top:f64,
    epsg:i32,
    bbox:[4]f64,
    release,elevation,sources:string,
}

valid_area :: proc(lat,lon:f64,size:int) -> bool {
    return lat>=-80 && lat<=84 && abs(lon)<=180 && size>=16 && size%4==0
}

utm_code :: proc(lat,lon:f64) -> i32 {
    return (lat<0?32700:32600)+min(60,1+i32(math.floor((lon+180)/6)))
}

projection :: proc(code:i32) -> rawptr {
    s:=api.OSRNewSpatialReference(nil)
    if s==nil {return nil}
    if api.OSRImportFromEPSG(s,code)!=0 {
        api.OSRDestroySpatialReference(s)
        return nil
    }
    api.OSRSetAxisMappingStrategy(s,0) // traditional GIS order, longitude first
    return s
}

transform :: proc(src,dst:rawptr,x,y:[]f64) -> bool {
    tx:=api.OCTNewCoordinateTransformation(src,dst)
    if tx==nil {return false}
    defer api.OCTDestroyCoordinateTransformation(tx)
    return api.OCTTransform(tx,i32(len(x)),&x[0],&y[0],nil)!=0
}

bounds :: proc(a:^Area,deg,utm:rawptr) -> bool {
    x,y:=[4]f64{a.lon,0,0,0},[4]f64{a.lat,0,0,0}
    if !transform(deg,utm,x[:1],y[:1]) {return false}
    width:=f64(a.size)
    a.cell=width/f64(a.pixels)
    a.left,a.top=x[0]-width/2,y[0]+width/2
    for i in 0..<4 {
        x[i]=a.left+f64(i%2)*width
        y[i]=a.top-f64(i/2)*width
    }
    if !transform(utm,deg,x[:],y[:]) {return false}
    a.bbox={min(x[0],x[1],x[2],x[3]),min(y[0],y[1],y[2],y[3]),max(x[0],x[1],x[2],x[3]),max(y[0],y[1],y[2],y[3])}
    return a.bbox[2]-a.bbox[0]<=180
}

fetch :: proc(url:string) -> []byte {
    options:=[4]cstring{"TIMEOUT=90","MAX_RETRY=2","RETRY_DELAY=1",nil}
    r:=api.CPLHTTPFetch(strings.clone_to_cstring(url,context.temp_allocator),&options[0])
    if r==nil {return nil}
    defer api.CPLHTTPDestroyResult(r)
    if r.status!=0 || r.err!=nil || r.length<=0 {
        fmt.eprintln("Failed download",url,r.err)
        return nil
    }
    return slice.clone(r.data[:r.length])
}

streets :: proc(dir:string,a:Area) -> bool {
    b:=a.bbox
    box:=fmt.aprintf("(%.9f,%.9f,%.9f,%.9f);",b[1],b[0],b[3],b[2])
    q:strings.Builder
    defer strings.builder_destroy(&q)
    strings.write_string(&q,"[out:xml][timeout:55];(")
    for tag in ([]string{"node[natural=tree]","node[highway=crossing]","way[highway]"}) {
        fmt.sbprintf(&q,"%s%s",tag,box)
    }
    for tag in ([]string{"[building]",`["building:part"]`,"[amenity=parking]","[landuse=forest]",`[natural~"^(wood|water)$"]`}) {
        fmt.sbprintf(&q,"way%s%srel[type=multipolygon]%s%s",tag,box,tag,box)
    }
    strings.write_string(&q,");(._;>;);out body;")
    encoded:=api.CPLEscapeString(strings.to_cstring(&q),-1,2)
    defer api.VSIFree(rawptr(encoded))
    xml:=fetch(fmt.aprintf("https://overpass-api.de/api/interpreter?data=%s",encoded))
    defer delete(xml)
    return strings.contains(string(xml),"</osm>") && !strings.contains(string(xml),"<remark") &&
           os.write_entire_file(path(dir,"map.osm"),xml)==nil
}

download_survey :: proc(dir:string,lat,lon:f64,size:int) -> bool {
    a:=Area{lat=lat,lon=lon,size=size,pixels=min(1024,size),epsg=utm_code(lat,lon)}
    deg,utm:=projection(4326),projection(a.epsg)
    if deg==nil || utm==nil {return false}
    defer api.OSRDestroySpatialReference(deg)
    defer api.OSRDestroySpatialReference(utm)
    if !bounds(&a,deg,utm) {return false}
    if !streets(dir,a) {fmt.eprintln("Incomplete OpenStreetMap survey");return false}
    if !infill(dir,&a) {fmt.eprintln("Overture Buildings failed");return false}
    if !elevation(dir,&a,utm,deg) {fmt.eprintln("Missing elevation");return false}
    a.sources=fmt.aprintf("© OpenStreetMap contributors (ODbL), Overture Maps Buildings %s, %s",a.release,a.elevation)
    bytes,err:=json.marshal(a)
    return err==nil && os.write_entire_file(path(dir,"survey.json"),bytes)==nil
}
