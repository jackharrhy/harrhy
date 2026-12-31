package installed

import "../services"
import "core:dynlib"
import "core:encoding/hex"
import "core:fmt"
import "core:os"
import "core:strings"
import a "../../../../core/assets"
import kv "../../../../core/kv3"
import w "../../../../core/wasm"

Program :: struct {
    id: string,
    manifest: []byte,
    image: []byte,
    digest: a.Digest,
    executor: w.Linked,
    library: dynlib.Library,
    private_dir, private_image: string,
    events, approved: bool,
}

Link :: #type proc "c"(callback: type_of(services.direct_service), api: ^w.Linked, size: u32) -> i32

valid_id :: proc(id: string) -> bool {
    for c in id {
        if !(c>='a' && c<='z' || c>='0' && c<='9' || c=='_' || c=='-') { return false }
    }
    return len(id)>0
}

// Both the game session and installed cartridges resolve from this distribution.
resources :: proc() -> string {
    dir, err := os.get_executable_directory(context.temp_allocator)
    if err!=nil { return "" }
    when ODIN_OS == .Darwin {
        if strings.has_suffix(dir,"/Contents/MacOS") || strings.has_suffix(dir,"/Contents/Helpers") {
            dir,_ = os.join_path({dir,"..","Resources"},context.temp_allocator)
        }
    }
    return dir
}

select_program :: proc(name, path, mode: string) -> (program: Program, why: string) {
    path := path
    dir := resources()
    if dir=="" { return {},"cannot locate player" }
    if !strings.has_suffix(name,".wasm") {
        if !valid_id(name) { return {},"unknown program" }
        path,_ = os.join_path({dir,"programs",fmt.tprintf("%s.wasm",name)},context.temp_allocator)
    }
    raw, issue := os.read_entire_file(path,context.allocator)
    if issue!=nil { return {},"unknown program or unreadable cartridge" }
    program = {id=name,image=raw,digest=a.digest(raw)}
    // Runtime preferences travel with the portable image. Local authority
    // is still selected by the full digest below.
    m,reason := a.scan(raw,.Compile)
    if reason=="" && m.data_at>0 {
        entries,err := a.mount(raw[m.data_at:])
        if err=="" {
            defer delete(entries)
            for file in entries {
                if file.path=="src/cart.kv3" { program.manifest=file.data; break }
            }
        }
    }
    required:=""
    if !strings.has_suffix(name,".wasm") {required=name}
    if why:=authorize(&program,dir,mode,required);why!=""{delete(raw);return {},why}
    return program,""
}

// Native requirements are host policy. A loose Wasm file cannot declare trust.
builtin :: proc(id:string)->bool {
    if id=="stitch" {return true}
    for item in strings.fields(#load("../../../../carts/catalog.txt",string),context.temp_allocator) {
        if item==id {return true}
    }
    return false
}

authorize :: proc(program:^Program,dir,mode,required_id:string) -> string {
    required := mode!="wasm" && builtin(required_id)
    if dir=="" { return "cannot locate native resources" }
    key := string(hex.encode(program.digest[:],context.temp_allocator))
    receipt,_ := os.join_path({dir,"native",fmt.tprintf("%s.kv3",key)},context.temp_allocator)
    data, missing := os.read_entire_file(receipt,context.temp_allocator)
    if missing!=nil {
        if !required && missing==.Not_Exist {return ""}
        return fmt.aprintf("native cart %s: missing or unreadable receipt for %s",required_id,key)
    }
    doc, parse_err := kv.parse(string(data))
    if parse_err.line!=0 { return fmt.aprintf("native cart %s: invalid receipt",required_id) }
    defer delete(doc)
    id := kv.text(doc,0,"id")
    if !valid_id(id) || required_id!="" && id!=required_id {
        return fmt.aprintf("native cart %s: receipt identity mismatch",required_id)
    }
    program.approved=true
    program.events = kv.text(doc,0,"events")=="1"
    if mode=="wasm" { return "" }
    if !bind_library(program,dir,kv.text(doc,0,"library")) {
        return fmt.aprintf("native cart %s: library or ABI rejected",id)
    }
    program.id = strings.clone(id)
    return ""
}

// Library globals belong to one running cart. On the desktop control
// thread, isolate additional loads of the same image from the first.
@(private)
active: map[dynlib.Library]bool

@(private)
discard_copy :: proc(p:^Program) {
    if p.private_image!="" { os.remove(p.private_image); delete(p.private_image) }
    if p.private_dir!="" { os.remove(p.private_dir); delete(p.private_dir) }
    p.private_image,p.private_dir="",""
}

release :: proc(p:^Program) {
    if p.library==nil { return }
    delete_key(&active,p.library)
    dynlib.unload_library(p.library)
    discard_copy(p)
    delete(p.id)
    p.library,p.executor,p.id=nil,{},""
}

// Only the installation can authorize code. Verify before running constructors.
bind_library :: proc(p: ^Program, dir, hash: string) -> bool {
    if len(hash)!=64 { return false }
    for c in hash {
        if !(c>='a' && c<='f' || c>='0' && c<='9') { return false }
    }
    file := fmt.tprintf("%s.%s",hash,dynlib.LIBRARY_FILE_EXTENSION)
    path,_ := os.join_path({dir,"native",file},context.temp_allocator)
    bytes, err := os.read_entire_file(path,context.allocator)
    if err!=nil { return false }
    defer delete(bytes)
    digest := a.digest(bytes)
    if string(hex.encode(digest[:],context.temp_allocator))!=hash { return false }
    lib, ok := dynlib.load_library(path)
    if !ok { return false }
    defer if p.library==nil { discard_copy(p) }
    if lib in active {
        dynlib.unload_library(lib)
        folder,issue:=os.make_directory_temp("","computer-cart-",context.allocator)
        if issue!=nil { return false }
        p.private_dir=folder
        p.private_image,_=os.join_path({folder,file},context.allocator)
        if os.write_entire_file(p.private_image,bytes)!=nil { return false }
        lib,ok=dynlib.load_library(p.private_image)
        if !ok { return false }
    }
    defer if p.library==nil { dynlib.unload_library(lib) }
    if lib in active { return false }
    addr, found := dynlib.symbol_address(lib,"fe_link_v1")
    if !found { return false }
    api: w.Linked
    link := Link(addr)
    if link(services.direct_service,&api,size_of(api))!=1 || api.init==nil || api.tick==nil || api.destroy==nil { return false }
    active[lib]=true
    p.library,p.executor = lib,api
    return true
}

// A pin grants no native services. Only accept the installed compiler output
// for this exact cart, including its archive. Ignore embedded AOT sections.
compiled_cart :: proc(program: ^Program) -> (code,image: []byte) {
    dir:=resources()
    if dir=="" { return }
    key := string(hex.encode(program.digest[:],context.temp_allocator))
    pin,_ := os.join_path({dir,"native",fmt.tprintf("%s.pin",key)},context.temp_allocator)
    hash,missing := os.read_entire_file(pin,context.temp_allocator)
    if missing!=nil || len(hash)!=64 { return }
    for c in hash {
        if !(c>='a' && c<='f' || c>='0' && c<='9') { return }
    }
    path,_ := os.join_path({dir,"native",fmt.tprintf("%s.aot",hash)},context.temp_allocator)
    bytes,issue := os.read_entire_file(path,context.allocator)
    if issue!=nil { return }
    digest := a.digest(bytes)
    m,why := a.scan(program.image,.Compile)
    if why!="" || string(hex.encode(digest[:],context.temp_allocator))!=string(hash) ||
       len(bytes)<=m.code_end || string(bytes[:m.code_end])!=string(program.image[:m.code_end]) {
        delete(bytes)
        return
    }
    return program.image[:m.code_end],bytes
}
