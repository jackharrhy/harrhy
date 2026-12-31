package main

import "core:dynlib"
import "core:encoding/json"
import "core:fmt"
import "core:os"
import "core:path/filepath"
import "core:reflect"
import "core:strings"

// Stable DuckDB C ABI. Survey queries return one column, always text.
Result :: struct {
    columns,rows,changed:u64,
    data,error,internal:rawptr,
}
Duck :: struct {
    duckdb_open:proc "c" (file:cstring,db:^rawptr)->i32,
    duckdb_close:proc "c" (db:^rawptr),
    duckdb_connect:proc "c" (db:rawptr,c:^rawptr)->i32,
    duckdb_disconnect:proc "c" (c:^rawptr),
    duckdb_query:proc "c" (c:rawptr,q:cstring,r:^Result)->i32,
    duckdb_destroy_result:proc "c" (r:^Result),
    duckdb_result_error:proc "c" (r:^Result)->cstring,
    duckdb_value_varchar:proc "c" (r:^Result,col,row:u64)->cstring,
    duckdb_row_count:proc "c" (r:^Result)->u64,
    duckdb_free:proc "c" (ptr:rawptr),
}

quote :: proc(s:string)->string {
    escaped,_:=strings.replace_all(s,"'","''")
    return fmt.aprintf("'%s'",escaped)
}

query :: proc(d:^Duck,c:rawptr,sql:string) -> (rows:[dynamic]string,ok:bool) {
    r:Result
    defer d.duckdb_destroy_result(&r)
    if d.duckdb_query(c,strings.clone_to_cstring(sql),&r)!=0 {
        fmt.eprintln(d.duckdb_result_error(&r))
        return
    }
    for i in 0..<d.duckdb_row_count(&r) {
        text:=d.duckdb_value_varchar(&r,0,i)
        if text==nil {return}
        append(&rows,strings.clone(string(text)))
        d.duckdb_free(rawptr(text))
    }
    ok=true
    return
}

valid_release :: proc(s:string)->bool {
    if len(s)<12 || s[4]!='-' || s[7]!='-' || s[10]!='.' {return false}
    for c,i in s {
        if i!=4 && i!=7 && i!=10 && (c<'0' || c>'9') {return false}
    }
    return true
}

infill :: proc(dir:string,a:^Area)->bool {
    d:Duck
    file:=library("ATLAS_DUCKDB","duckdb")
    count,loaded:=dynlib.initialize_symbols(&d,file)
    if !loaded || count!=len(reflect.struct_fields_zipped(Duck)) {
        fmt.eprintln("Missing DuckDB",file)
        return false
    }
    base :: "https://stac.overturemaps.org/"
    catalog:struct {latest:string}
    if json.unmarshal(fetch(base+"catalog.json"),&catalog)!=nil || !valid_release(catalog.latest) {return false}
    a.release=catalog.latest
    index:=path(dir,"collections.parquet")
    raw:=fetch(fmt.aprintf("%s%s/collections.parquet",base,a.release))
    if len(raw)==0 || os.write_entire_file(index,raw)!=nil {return false}
    db,c:rawptr
    if d.duckdb_open(nil,&db)!=0 {return false}
    defer d.duckdb_close(&db)
    if d.duckdb_connect(db,&c)!=0 {return false}
    defer d.duckdb_disconnect(&c)
    ext,err:=filepath.abs("target/atlas-extensions")
    if err!=nil {return false}
    b:=a.bbox
    filter:=fmt.aprintf("bbox.xmin < %.12f AND bbox.xmax > %.12f AND bbox.ymin < %.12f AND bbox.ymax > %.12f",b[2],b[0],b[3],b[1])
    shards,ok:=query(&d,c,fmt.aprintf(`SET threads=3; SET extension_directory=%s;
        SELECT assets.aws.href FROM read_parquet(%s) WHERE collection='building' AND %s`,quote(ext),quote(index),filter))
    if !ok || len(shards)==0 {return false}
    prefix:=fmt.aprintf("https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/%s/theme=buildings/type=building/",a.release)
    for &url in shards {
        if !strings.has_prefix(url,prefix) || !strings.has_suffix(url,".parquet") {return false}
        url=quote(url)
    }
    features,good:=query(&d,c,fmt.aprintf(`INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial;
        SELECT json_object('type','Feature','id',id,'geometry',ST_AsGeoJSON(geometry)::JSON,
            'properties',json_object('sources',sources,'height',height))::VARCHAR
        FROM read_parquet([%s]) WHERE %s`,strings.join(shards[:],","),filter))
    if !good {return false}
    data:=strings.concatenate({`{"type":"FeatureCollection","features":[`,strings.join(features[:],","),"]}"})
    return os.write_entire_file(path(dir,"buildings.geojson"),transmute([]byte)data)==nil
}
