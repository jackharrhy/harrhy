package main

import "core:dynlib"
import "core:encoding/json"
import "core:fmt"
import "core:os"
import "core:path/filepath"
import "core:reflect"
import "core:strconv"

path :: proc(base, file:string) -> string {
    return fmt.aprintf("%s/%s",base,file)
}

env :: proc(key:string) -> string {
    return os.get_env(key,context.allocator)
}

library :: proc(key, id:string) -> string {
    if file:=env(key); file!="" {return file}
    file:=id
    when ODIN_OS==.Windows {
        file=fmt.aprintf("%s.dll",id)
    } else when ODIN_OS==.Darwin {
        file=fmt.aprintf("lib%s.dylib",id)
    } else {
        file=fmt.aprintf("lib%s.so",id)
    }
    for base in ([]string{"target/atlas-libs","/opt/homebrew/lib","/usr/local/lib"}) {
        if candidate:=path(base,file); os.exists(candidate) {return candidate}
    }
    return file
}

load_gdal :: proc() -> bool {
    if env("ATLAS_GDAL")=="" && os.exists("target/atlas-libs/gdal_data") {
        for folder,i in ([]string{"gdal_data","proj_data"}) {
            abs,err:=filepath.abs(path("target/atlas-libs",folder))
            if err!=nil || os.set_env(i==0?"GDAL_DATA":"PROJ_DATA",abs)!=nil {return false}
        }
    }
    libpath:=library("ATLAS_GDAL","gdal")
    count,ok:=dynlib.initialize_symbols(&api,libpath)
    if !ok || count!=len(reflect.struct_fields_zipped(Gdal)) {
        fmt.eprintln("Missing GDAL 3",libpath)
        return false
    }
    api.CPLSetConfigOption("OSM_CONFIG_FILE","tools/atlas/osmconf.ini")
    api.CPLSetConfigOption("GDAL_DISABLE_READDIR_ON_OPEN","EMPTY_DIR")
    api.CPLSetConfigOption("GDAL_HTTP_TIMEOUT","90")
    api.CPLSetConfigOption("GDAL_HTTP_USERAGENT","Harrhy Atlas/1.0 (local World editor; harrhy.xyz)")
    api.GDALAllRegister()
    return true
}

valid_name :: proc(name:string) -> bool {
    if len(name)<1 || len(name)>31 {return false}
    for c in name {
        if !(c>='a' && c<='z' || c>='A' && c<='Z' || c>='0' && c<='9' || c=='-' || c=='_') {return false}
    }
    return true
}

prepare_project :: proc(project:string) -> bool {
    if env("ATLAS_PROJECT")=="" {
        for item in ([]string{"data/materials","data/defs","program","game.fproj"}) {
            dst,src:=path(project,item),path("../games/world",item)
            if os.exists(dst) {continue}
            if item=="game.fproj" {
                if os.copy_file(dst,src)!=nil {return false}
            } else if os.copy_directory_all(dst,src)!=nil {return false}
        }
    }
    return os.exists(path(project,"game.fproj"))
}

run :: proc(args:[]string) -> bool {
    local:=len(args)==3 && args[0]=="import"
    if (!local && !(len(args)==5 && args[0]=="survey")) || !valid_name(args[1]) {
        fmt.eprintln("atlas survey NAME LAT LON METRES | atlas import NAME DIRECTORY")
        return false
    }
    name:=args[1]
    dir:string
    if local {
        origin,err:=filepath.abs(args[2])
        if err!=nil {return false}
        dir=origin
    }
    root :: #config(ATLAS_ROOT,".")
    if os.change_directory(root)!=nil || !os.exists("tools/atlas/osmconf.ini") {return false}
    project:=env("ATLAS_PROJECT")
    if project=="" {project="target/atlas-world"}
    maps:=path(project,"data/maps")
    final:=path(maps,name)
    if os.exists(final) {
        fmt.eprintln("Map already exists. Choose a different ID to preserve edits.",final)
        return false
    }
    if !load_gdal() {return false}
    geos:=start(library("ATLAS_GEOS","geos_c"))
    if geos==nil {fmt.eprintln("GEOS with constrained triangulation required");return false}
    defer lib.GEOS_finish_r(geos)
    if env("ATLAS_PROJECT")!="" && !os.exists(path(project,"game.fproj")) {
        fmt.eprintln("Expected a World project at",project)
        return false
    }
    if !local {
        lat,a:=strconv.parse_f64(args[2])
        lon,b:=strconv.parse_f64(args[3])
        size,c:=strconv.parse_int(args[4])
        if !a || !b || !c || !valid_area(lat,lon,size) {return false}
        if os.make_directory_all("target/atlas-data")!=nil {return false}
        cache,err:=os.make_directory_temp("target/atlas-data",fmt.aprintf("%s-",name),context.allocator)
        if err!=nil {return false}
        fmt.println("Survey",cache)
        dir=cache
        if !download_survey(dir,lat,lon,size) {return false}
    }
    raw,err:=os.read_entire_file(path(dir,"survey.json"),context.allocator)
    meta:Area
    if err!=nil || json.unmarshal(raw,&meta)!=nil || meta.sources=="" {return false}
    for item in ([]string{"dtm.tif","map.osm","buildings.geojson"}) {
        if !os.exists(path(dir,item)) {return false}
    }
    if os.make_directory_all(maps)!=nil || !prepare_project(project) {return false}
    temp,fault:=os.make_directory_temp(maps,".atlas-",context.allocator)
    if fault!=nil {return false}
    defer if os.exists(temp) {os.remove_all(temp)}
    if !build_map(geos,dir,temp,name,project,meta.sources) {return false}
    if os.write_entire_file(path(temp,"survey.json"),raw)!=nil || os.rename(temp,final)!=nil {return false}
    fmt.println(path(final,"map.fmap"))
    return true
}

main :: proc() {
    if !run(os.args[1:]) {
        fmt.eprintln("Atlas import failed")
        os.exit(1)
    }
}
