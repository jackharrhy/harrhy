package player

import "core:compress/deflate"
import "core:os"
import "core:strings"

is_pattern_drop :: proc(path:string)->bool {
    ext:=strings.to_lower(os.ext(path),context.temp_allocator)
    return ext==".xm" || ext==".fur" || ext==".pat1" || ext==".fsng" || ext==".mid" || ext==".midi"
}

// Both native drop targets mount the same uncompressed module. The cart
// parses it locally and shares only its validated editable columns.
read_pattern_drop :: proc(path:string)->([]byte,string) {
    limit :: 16*1024*1024
    info,err:=os.stat(path,context.temp_allocator)
    if err!=nil || info.type!=.Regular || info.size<1 || info.size>limit {return nil,"Invalid pattern file size"}
    data,e:=os.read_entire_file(path,context.allocator)
    if e!=nil || len(data)==0 {delete(data);return nil,"Cannot read pattern file"}
    if !strings.has_suffix(strings.to_lower(path,context.temp_allocator),".fur") {return data,""}
    if data[0]!='-' {
        defer delete(data)
        raw:[dynamic]byte
        defer delete(raw)
        if deflate.decompress_zlib(&raw,data,65536,{max_output_size=limit})!=nil ||
           len(raw)<32 || string(raw[:16])!="-Furnace module-" {return nil,"Invalid compressed pattern file"}
        result:=make([]byte,len(raw))
        copy(result,raw[:])
        return result,""
    }
    if len(data)<32 || string(data[:16])!="-Furnace module-" {delete(data);return nil,"Invalid Furnace module"}
    return data,""
}
